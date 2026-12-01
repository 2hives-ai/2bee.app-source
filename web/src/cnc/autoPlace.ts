// Where auto-placement puts each drawing on the workpiece, in ONE frame.
//
// 🔴 Bug hunt 2026-12-01 P10. The old effect in App.tsx mixed three frames:
//   · it measured each drawing by feeding `Report.drawing` (ALREADY placed and turned by the core,
//     workpiece frame) back into `layoutExtent` with the drawing's offset and rotation, so the core
//     moved and turned it a second time (at 90° / 270° width and height swapped);
//   · it searched for a free spot at `originX + x` (MACHINE frame: the workpiece datum added) and
//     wrote that into the drawing offset (WORKPIECE frame), so every part moved by the datum;
//   · it ignored the workpiece rotation, and drew a turned clamp's keepout on the wrong side of
//     its anchor (a clamp turns about its own `(x, y)`, ClampCfg in core/src/fixtures.rs).
//
// Here everything is in the WORKPIECE frame, the frame `Report.drawing` and the drawing offset
// live in: the stock spans [0, stockX] × [0, stockY]. Clamps live on the spoilboard (machine
// frame) and are brought in through the inverse of `Report.drawing_placement`, the core's own
// transform (never rebuilt from `stock`, see cam.ts). Nothing here decides that the result is
// safe: the core still plans it and refuses an overlap, a clamp in the path or a move outside
// travel, exactly as for a hand placement.

import type { Placement2D } from '../cam';

/** [min_x, min_y, max_x, max_y], workpiece frame. */
export type Rect = [number, number, number, number];

/** Machine point → workpiece point: the inverse of `x = cos·px + row_y[0]·py + dx` (cam.ts). */
export function toWorkpiece(p: Placement2D, mx: number, my: number): [number, number] {
  const [a0, a1] = [p.cos, p.sin];
  const [b0, b1] = p.row_y;
  const det = a0 * b1 - b0 * a1;
  const [u, v] = [mx - p.dx_mm, my - p.dy_mm];
  return [(u * b1 - b0 * v) / det, (a0 * v - u * a1) / det];
}

/**
 * A clamp's footprint as a workpiece-frame box, grown by `grow` on every side.
 * The clamp turns anticlockwise about its own anchor `(x, y)` by `rotation_deg`, the same pivot
 * and sign as the core. Its four corners are mapped and boxed, so a box is never smaller than
 * the clamp at any angle (it can be larger at a non-quarter angle, which is the safe side).
 */
export function clampKeepout(
  c: { x: number; y: number; w: number; h: number; rotation_deg?: number },
  placement: Placement2D,
  grow: number,
): Rect {
  const t = ((c.rotation_deg ?? 0) * Math.PI) / 180;
  const [cs, sn] = [Math.cos(t), Math.sin(t)];
  const corners = ([[0, 0], [c.w, 0], [c.w, c.h], [0, c.h]] as const).map(([u, v]) =>
    toWorkpiece(placement, c.x + u * cs - v * sn, c.y + u * sn + v * cs),
  );
  const xs = corners.map((q) => q[0]);
  const ys = corners.map((q) => q[1]);
  return [Math.min(...xs) - grow, Math.min(...ys) - grow, Math.max(...xs) + grow, Math.max(...ys) + grow];
}

const overlaps = (a: Rect, b: Rect) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

/**
 * The first free lower-left corner for a box `w` × `h` (a cut extent), scanning rows of Y then X
 * from the margin, inside the stock less `margin`, touching no keepout. `null` = nowhere.
 */
export function findSpot(
  w: number,
  h: number,
  stock: { x: number; y: number },
  keepouts: readonly Rect[],
  margin: number,
  step: number,
): [number, number] | null {
  for (let y = margin; y + h <= stock.y - margin + 1e-6; y += step) {
    for (let x = margin; x + w <= stock.x - margin + 1e-6; x += step) {
      if (!keepouts.some((k) => overlaps([x, y, x + w, y + h], k))) return [x, y];
    }
  }
  return null;
}

/**
 * The new drawing offset that moves a drawing whose CURRENT cut extent (workpiece frame, as the
 * core placed it) has lower-left `current` so that lower-left lands on `spot`. The import path
 * places a drawing at `drawn.min + offset` and turns it about that corner, so a pure translation
 * of the placed geometry is a change of the offset by the same amount, whatever the rotation.
 */
export function movedOffset(offset: readonly [number, number], current: readonly [number, number], spot: readonly [number, number]): [number, number] {
  return [offset[0] + (spot[0] - current[0]), offset[1] + (spot[1] - current[1])];
}
