import { test } from 'node:test';
import assert from 'node:assert/strict';
import { REACH, edgeClamps } from '../src/cnc/autoClamps.ts';

const stock = { x0: 0, y0: 0, w: 600, h: 900 };
const clamp = { id: 'toggle-clamp-horizontal', footprint: [103, 35] as [number, number], heightMm: 16.5 };

test('each clamp reaches exactly REACH mm onto the workpiece and no further', () => {
  for (const n of [2, 4, 6] as const) {
    const cs = edgeClamps(stock, clamp, n);
    assert.equal(cs.length, n);
    for (const c of cs) {
      const ix = Math.max(0, Math.min(c.x + c.w, 600) - Math.max(c.x, 0));
      const iy = Math.max(0, Math.min(c.y + c.h, 900) - Math.max(c.y, 0));
      const onWork = Math.min(ix, iy);
      assert.ok(Math.abs(onWork - REACH) < 1e-9, `${c.name} reaches ${onWork} mm onto the work`);
      assert.equal(c.height_mm, 16.5);
    }
  }
});

test('two clamps go on the LONG edges, centred', () => {
  const cs = edgeClamps(stock, clamp, 2);
  // 600 x 900: the long edges are left and right (x = 0 and x = 600).
  assert.ok(cs.some((c) => c.x < 0) && cs.some((c) => c.x + c.w > 600));
  for (const c of cs) assert.equal(c.y + c.h / 2, 450);
});

// Bug hunt 2026-12-01 P11: auto-clamps ignored the workpiece rotation.
import { stockOnMachine } from '../src/cnc/autoClamps.ts';

test('stockOnMachine: square, quarter-turned, and refused at a non-quarter angle', () => {
  assert.deepEqual(stockOnMachine([100, 50], [600, 300], 0), { x0: 100, y0: 50, w: 600, h: 300 });
  // A quarter anticlockwise about the datum: X spans [100 - 300, 100], Y spans [50, 50 + 600].
  assert.deepEqual(stockOnMachine([100, 50], [600, 300], 90), { x0: -200, y0: 50, w: 300, h: 600 });
  assert.deepEqual(stockOnMachine([100, 50], [600, 300], 180), { x0: -500, y0: -250, w: 600, h: 300 });
  assert.deepEqual(stockOnMachine([100, 50], [600, 300], -90), { x0: 100, y0: -550, w: 300, h: 600 });
  const r = stockOnMachine([100, 50], [600, 300], 30);
  assert.ok('refused' in r && /not a quarter turn/.test(r.refused));
});

test('P11: clamps around a quarter-turned workpiece touch it, not the empty table beside it', () => {
  const box = stockOnMachine([100, 50], [600, 300], 90) as { x0: number; y0: number; w: number; h: number };
  const cl = edgeClamps(box, { id: 'c', footprint: [80, 40], heightMm: 20 }, 4);
  for (const k of cl) {
    // Every clamp overlaps the turned workpiece's box on the machine (it reaches over an edge).
    const hit = k.x < box.x0 + box.w && k.x + k.w > box.x0 && k.y < box.y0 + box.h && k.y + k.h > box.y0;
    assert.ok(hit, `${k.name} at ${k.x},${k.y} misses the workpiece`);
  }
  // The old call: the unturned box. Its right clamp sits wholly beyond x = 100, off the turned workpiece.
  const old = edgeClamps({ x0: 100, y0: 50, w: 600, h: 300 }, { id: 'c', footprint: [80, 40], heightMm: 20 }, 4);
  assert.ok(old.some((k) => k.x >= box.x0 + box.w), 'the old placement put a clamp off the workpiece');
});
