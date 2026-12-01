/**
 * The floor grid of every 3D view in this app: squares of exactly 10 × 10 mm.
 *
 * Founder 2026-12-01: *"In all 3d canvas show 10mm to able to reference how big
 * is the object, make the grid 10mmx10mm"*. Units everywhere in this app are
 * millimetres, so one scene unit is one millimetre and a cell is 10 units.
 *
 * One helper, used by every canvas, so "10 mm" is one number in one file. The
 * matching on-screen words are `Grid10Note.tsx`, which takes its text from here.
 *
 * WHAT IT DRAWS
 * - Lines at every WHOLE multiple of 10 mm inside the rect it is given, in the
 *   rect's own coordinates. Lines sit on 0, 10, 20 … of the frame the caller
 *   places the grid in, so where that frame is the model's or the machine's own
 *   (grid left at position 0,0), a line runs through the origin and a reader can
 *   count squares from it.
 * - Every 10th line (each multiple of 100 mm) is a second, stronger line, so a
 *   2400 mm bed does not read as a uniform mesh. Founder 2026-12-01, asked: "stronger 100mm".
 * - In the XY plane at z = 0 (Z-up, like the CNC, CAD, printer, PnP, run and
 *   materials views). A Y-up scene (`tool3d/Scene3D.tsx`) turns it itself.
 *
 * WHAT IT DOES NOT DO
 * - It never changes the cell size to fit. A rect wider than {@link GRID_MAX_CELLS}
 *   cells is cut down around its centre, so the squares are still 10 mm and the
 *   grid stops short of the edges instead. A grid whose cells grew with the
 *   model would make the "10 mm" label false.
 * - It is not a ruler and nothing reads a measurement out of it. In a
 *   perspective view a square further away looks smaller; the grid is a
 *   reference on the floor, not a scale bar on the screen.
 */
import * as THREE from 'three';

/** The edge of one grid square, mm. */
export const GRID_CELL_MM = 10;
/** Every line on a multiple of this (mm) is drawn in the stronger colour. */
export const GRID_MAJOR_MM = 100;
/** Most cells drawn along one side (20 m). A larger rect is cut down around its centre. */
export const GRID_MAX_CELLS = 2000;

/** The words the views show beside the grid (see `Grid10Note.tsx`). */
export const GRID10_TEXT = '10 mm grid';
export const GRID10_TITLE = 'Each grid square is 10 × 10 mm. Every 10th line (100 mm) is stronger.';

export interface GridRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Tolerance for "is on a multiple of 10": float noise from a computed bound, not a real offset. */
const EPS = 1e-6;

/**
 * Grow `r` by `margin` on every side, then out to whole 10 mm cells. For a view
 * whose grid is a floor under the object (CAD, materials, run). A bed or travel
 * area is passed as it is instead, so the grid stops at the machine's edge.
 */
export function snapOut(r: GridRect, margin = 0): GridRect {
  const c = GRID_CELL_MM;
  /* `+ 0` turns the -0 that Math.ceil(-1e-6) gives into 0. */
  return {
    x0: Math.floor((Math.min(r.x0, r.x1) - margin) / c + EPS) * c + 0,
    y0: Math.floor((Math.min(r.y0, r.y1) - margin) / c + EPS) * c + 0,
    x1: Math.ceil((Math.max(r.x0, r.x1) + margin) / c - EPS) * c + 0,
    y1: Math.ceil((Math.max(r.y0, r.y1) + margin) / c - EPS) * c + 0,
  };
}

/** Cut [a, b] to at most GRID_MAX_CELLS cells, around its centre. */
function capped(a: number, b: number): [number, number] {
  const lo = Math.min(a, b), hi = Math.max(a, b);
  const max = GRID_MAX_CELLS * GRID_CELL_MM;
  if (hi - lo <= max) return [lo, hi];
  const mid = Math.round((lo + hi) / 2 / GRID_CELL_MM) * GRID_CELL_MM;
  return [mid - max / 2, mid + max / 2];
}

/** Every multiple of 10 mm in [a, b], and whether it is a 100 mm line. */
export function gridStops(a: number, b: number): { at: number; major: boolean }[] {
  if (!Number.isFinite(a) || !Number.isFinite(b)) return [];
  const [lo, hi] = capped(a, b);
  const k0 = Math.ceil(lo / GRID_CELL_MM - EPS);
  const k1 = Math.floor(hi / GRID_CELL_MM + EPS);
  const per = Math.round(GRID_MAJOR_MM / GRID_CELL_MM);
  const out: { at: number; major: boolean }[] = [];
  for (let k = k0; k <= k1; k++) out.push({ at: k * GRID_CELL_MM + 0, major: ((k % per) + per) % per === 0 });
  return out;
}

/**
 * The grid as a group of two line sets, `grid10-minor` (10 mm) and
 * `grid10-major` (100 mm), in the XY plane at z = 0. Each line spans the rect
 * (cut to {@link GRID_MAX_CELLS}). Colours are materials, so a theme change is
 * {@link paintGrid10}, not a rebuild.
 */
export function makeGrid10(rect: GridRect, major: THREE.ColorRepresentation, minor: THREE.ColorRepresentation): THREE.Group {
  const [x0, x1] = capped(rect.x0, rect.x1);
  const [y0, y1] = capped(rect.y0, rect.y1);
  const minorPts: number[] = [];
  const majorPts: number[] = [];
  for (const s of gridStops(x0, x1)) (s.major ? majorPts : minorPts).push(s.at, y0, 0, s.at, y1, 0);
  for (const s of gridStops(y0, y1)) (s.major ? majorPts : minorPts).push(x0, s.at, 0, x1, s.at, 0);
  const g = new THREE.Group();
  g.name = 'grid10';
  g.userData.grid10 = { cellMm: GRID_CELL_MM, majorMm: GRID_MAJOR_MM, rect: { x0, y0, x1, y1 } };
  const add = (pts: number[], colour: THREE.ColorRepresentation, name: string) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    const lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: colour }));
    lines.name = name;
    /* Not pickable. Every raycast in these views today targets named parts, so
     * nothing picks the grid now; this keeps a later scene-wide cast from
     * stopping on a floor line (three's line threshold is 1 unit, and a 10 mm
     * grid is dense). */
    lines.raycast = () => {};
    g.add(lines);
  };
  add(minorPts, minor, 'grid10-minor');
  add(majorPts, major, 'grid10-major');
  return g;
}

/** Recolour a grid made by {@link makeGrid10} (theme change). */
export function paintGrid10(g: THREE.Object3D, major: THREE.ColorRepresentation, minor: THREE.ColorRepresentation): void {
  for (const c of g.children) {
    const m = (c as THREE.LineSegments).material as THREE.LineBasicMaterial | undefined;
    if (!m?.color) continue;
    if (c.name === 'grid10-major') m.color.set(major);
    else if (c.name === 'grid10-minor') m.color.set(minor);
  }
}

/** Free a grid's geometry and materials. Safe on null. */
export function disposeGrid10(g: THREE.Object3D | null | undefined): void {
  if (!g) return;
  for (const c of g.children) {
    const l = c as THREE.LineSegments;
    l.geometry?.dispose();
    (l.material as THREE.Material | undefined)?.dispose();
  }
}
