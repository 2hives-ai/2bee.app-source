// Support that is printed ONTO the part, read from the emitted G-code.
//
// Founder 2026-11-30, after a print: "the support is merged with the object, I cant take the support out from the
// object!!!!! it need a gate!". A removable support needs AIR between it and the part: a Z gap above (and below) the
// support (support_top_z_distance / support_bottom_z_distance) and an XY gap beside it (support_object_xy_distance).
// A slicer setting that asks for the gap is not evidence the gap is there, so this reads the PROGRAM: every support
// bead against every part bead near it.
//
// THE RULE. Two beads touch when (a) their layers are less than half the asked Z gap apart vertically (a bead spans
// z - layer_height .. z; a negative clearance means the two layers overlap in Z) AND (b) their centre lines are closer
// than one line width in XY (two beads of width w whose centre lines are closer than w overlap in plastic). With the
// slicer's own gaps (0.2 mm Z, 0.35 mm XY at 0.42 mm lines) a correct support has Z clearance 0.2 and XY centre
// distance >= 0.77, so neither condition is near its limit; a support laid straight onto the part has clearance 0.
//
// WHAT IT DOES NOT DO: it does not model squish, sag or bridging; a support with a correct gap can still stick if the
// gap is filled by a sagging bridge, and this check cannot see that. It samples beads every SAMPLE_MM along their centre
// line, so a contact shorter than that can be missed. Brim and skirt are not part beads (a brim touches tree-support
// bases on purpose). It reports contact AREA as points x sample length x line width, an estimate, not a measurement.

import type { PathBuffer, PathKind, Toolpath } from './gcodePath';
import { layerRange } from './gcodePath';

export const SAMPLE_MM = 0.2;
const PART_KINDS: PathKind[] = ['outer', 'inner', 'infill', 'solid', 'gap', 'other'];

export interface SupportGapOpts {
  /** Bead width, mm (support_line_width / line_width). */
  lineWidth: number;
  /** Asked top Z gap, mm (support_top_z_distance). 0 = soluble-style contact on purpose: the check is not run. */
  topGap: number;
}

export interface SupportContact {
  /** Support sample points that touch a part bead. */
  points: number;
  /** Support sample points checked. */
  checked: number;
  /** Estimated contact area, mm^2 (points x SAMPLE_MM x lineWidth). */
  areaMm2: number;
  /** Up to 5 example spots, for the message. */
  where: { x: number; y: number; z: number }[];
  /** Support layers that touch, first and last Z. */
  zRange: [number, number] | null;
}

/** Grid of part-bead sample points for one layer, cell = lineWidth. */
function layerGrid(bufs: PathBuffer[], i: number, cell: number): Map<number, number[]> {
  const g = new Map<number, number[]>();
  for (const b of bufs) {
    const [s, e] = layerRange(b, i);
    for (let k = s; k < e; k++) {
      const p = k * 6;
      const x0 = b.pos[p], y0 = b.pos[p + 1], x1 = b.pos[p + 3], y1 = b.pos[p + 4];
      const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / SAMPLE_MM));
      for (let t = 0; t <= n; t++) {
        const x = x0 + ((x1 - x0) * t) / n, y = y0 + ((y1 - y0) * t) / n;
        const key = Math.floor(x / cell) * 100003 + Math.floor(y / cell);
        const a = g.get(key);
        if (a) a.push(x, y); else g.set(key, [x, y]);
      }
    }
  }
  return g;
}

function near(g: Map<number, number[]>, x: number, y: number, cell: number, r: number): boolean {
  const cx = Math.floor(x / cell), cy = Math.floor(y / cell), r2 = r * r;
  for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
    const a = g.get((cx + dx) * 100003 + cy + dy);
    if (!a) continue;
    for (let k = 0; k < a.length; k += 2) { const ex = a[k] - x, ey = a[k + 1] - y; if (ex * ex + ey * ey < r2) return true; }
  }
  return false;
}

export function supportContact(tp: Toolpath, o: SupportGapOpts): SupportContact {
  const out: SupportContact = { points: 0, checked: 0, areaMm2: 0, where: [], zRange: null };
  const sup = tp.kinds.support;
  if (!sup || !sup.pos.length || !(o.topGap > 0) || !(o.lineWidth > 0)) return out;
  const parts = PART_KINDS.map((k) => tp.kinds[k]).filter(Boolean);
  const L = tp.layers;
  const bottom = (i: number) => (i > 0 ? L[i - 1].z : 0);
  const limit = o.topGap / 2, w = o.lineWidth;
  const grids = new Map<number, Map<number, number[]>>();
  const grid = (j: number) => { let g = grids.get(j); if (!g) { g = layerGrid(parts, j, w); grids.set(j, g); } return g; };
  for (let i = 0; i < L.length; i++) {
    const [s, e] = layerRange(sup, i);
    if (s === e) continue;
    const zt = L[i].z, zb = bottom(i);
    // part layers whose Z clearance to this support layer is under half the gap: overlapping or adjacent
    const js: number[] = [];
    for (let j = Math.max(0, i - 3); j < Math.min(L.length, i + 4); j++) {
      const clear = Math.max(bottom(j) - zt, zb - L[j].z);
      if (clear < limit) js.push(j);
    }
    for (let k = s; k < e; k++) {
      const p = k * 6;
      const x0 = sup.pos[p], y0 = sup.pos[p + 1], x1 = sup.pos[p + 3], y1 = sup.pos[p + 4];
      const n = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / SAMPLE_MM));
      for (let t = 0; t < n; t++) {
        const x = x0 + ((x1 - x0) * (t + 0.5)) / n, y = y0 + ((y1 - y0) * (t + 0.5)) / n;
        out.checked++;
        if (js.some((j) => near(grid(j), x, y, w, w))) {
          out.points++;
          if (out.where.length < 5) out.where.push({ x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, z: Math.round(zt * 100) / 100 });
          out.zRange = out.zRange ? [Math.min(out.zRange[0], zt), Math.max(out.zRange[1], zt)] : [zt, zt];
        }
      }
    }
    // keep memory bounded: grids more than 4 layers below are not needed again
    for (const j of grids.keys()) if (j < i - 4) grids.delete(j);
  }
  out.areaMm2 = Math.round(out.points * SAMPLE_MM * w * 10) / 10;
  return out;
}

export interface GcodeSupportCfg {
  enabled: boolean;
  topGap: number;
  lineWidth: number;
}

/** The support settings the G-code says it was sliced with (its `; key = value` header). Missing keys: enabled false,
 *  topGap NaN (the gate then FAILs on a slice with support), lineWidth 0.42 (the X2D 0.4 preset's). */
export function gcodeSupportCfg(text: string): GcodeSupportCfg {
  const g = (k: string) => { const m = text.match(new RegExp(`^; ${k} = (.+)$`, 'm')); return m ? m[1].split(',')[0].trim() : null; };
  const n = (v: string | null) => (v === null ? NaN : Number(v));
  const lw = n(g('support_line_width')), lw2 = n(g('line_width'));
  return {
    enabled: /^(1|true)$/i.test(g('enable_support') ?? ''),
    topGap: n(g('support_top_z_distance')),
    lineWidth: lw > 0 ? lw : lw2 > 0 ? lw2 : 0.42,
  };
}
