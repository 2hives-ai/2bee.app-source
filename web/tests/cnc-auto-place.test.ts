// Bug hunt 2026-12-01 P10: auto-placement mixed the machine and workpiece frames, re-turned parts
// the core had already turned, and boxed a turned clamp on the wrong side of its anchor.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clampKeepout, findSpot, movedOffset, toWorkpiece, type Rect } from '../src/cnc/autoPlace.ts';
import type { Placement2D } from '../src/cam.ts';

const place = (p: Placement2D, x: number, y: number): [number, number] => [
  p.cos * x + p.row_y[0] * y + p.dx_mm,
  p.sin * x + p.row_y[1] * y + p.dy_mm,
];
// Workpiece datum at machine (100, 50), turned a quarter anticlockwise.
const TURNED: Placement2D = { cos: 0, sin: 1, row_y: [-1, 0], dx_mm: 100, dy_mm: 50, drawing_offset_mm: [0, 0] };
const SQUARE: Placement2D = { cos: 1, sin: 0, row_y: [0, 1], dx_mm: 100, dy_mm: 50, drawing_offset_mm: [0, 0] };

test('toWorkpiece is the inverse of the core transform, turned or not', () => {
  for (const p of [TURNED, SQUARE]) {
    for (const [x, y] of [[0, 0], [37.5, 12], [-5, 400]] as const) {
      const [mx, my] = place(p, x, y);
      const [bx, by] = toWorkpiece(p, mx, my);
      assert.ok(Math.abs(bx - x) < 1e-9 && Math.abs(by - y) < 1e-9, `${x},${y} -> ${bx},${by}`);
    }
  }
});

test('a clamp turned 90° about its anchor is boxed on the -x side of the anchor', () => {
  const id: Placement2D = { ...SQUARE, dx_mm: 0, dy_mm: 0 };
  const k = clampKeepout({ x: 200, y: 100, w: 60, h: 20, rotation_deg: 90 }, id, 0);
  assert.deepEqual(k.map((v) => Math.round(v * 1e9) / 1e9), [180, 100, 200, 160]);
});

test('a clamp on the machine lands in the workpiece frame through the placement', () => {
  // A 10 x 10 clamp at machine (100, 50) sits on the turned workpiece's datum corner.
  const k = clampKeepout({ x: 100, y: 50, w: 10, h: 10 }, TURNED, 0);
  // Machine (100..110, 50..60) -> workpiece x = my - 50 in [0, 10], y = -(mx - 100) in [-10, 0].
  assert.deepEqual(k.map((v) => Math.round(v * 1e9) / 1e9), [0, -10, 10, 0]);
});

test('findSpot keeps the margin, the stock edge and every keepout', () => {
  const keep: Rect[] = [[15, 15, 60, 60]];
  const s = findSpot(30, 30, { x: 200, y: 100 }, keep, 20, 5)!;
  assert.ok(s, 'there is room');
  const r: Rect = [s[0], s[1], s[0] + 30, s[1] + 30];
  assert.ok(r[0] >= 20 && r[1] >= 20 && r[2] <= 180 && r[3] <= 80, `inside margin: ${r}`);
  assert.ok(!(r[0] < 60 && r[2] > 15 && r[1] < 60 && r[3] > 15), `clear of the clamp: ${r}`);
  assert.equal(findSpot(300, 30, { x: 200, y: 100 }, [], 20, 5), null, 'too big = nowhere, not a squeeze');
});

test('movedOffset moves the placed geometry exactly onto the spot', () => {
  // The core placed this drawing's cut extent at lower-left (140, 60) with offset (40, 10).
  assert.deepEqual(movedOffset([40, 10], [140, 60], [20, 20]), [-80, -30]);
  // The old effect wrote originX + x - min into the offset: with the datum at x = 100 the part
  // landed 100 mm right of the spot it had found, past the edge of a 200 mm sheet.
  const old = [40 + (100 + 20 - 140), 10 + (50 + 20 - 60)];
  assert.notDeepEqual(old, movedOffset([40, 10], [140, 60], [20, 20]));
});
