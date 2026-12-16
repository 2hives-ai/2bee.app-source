// A mark drawn on the cad 3D view goes into the AI prompt (founder 2026-12-16:
// "able to draw on cad 2bee_app to reference for the ai specific element (using
// mouse, right click and draw)"). This file covers the RULE that decides what the
// model receives: which samples count, which parts are named, the extent in mm.
// The stroke itself (right-click toggle, drag, raycast) is driven through the real
// canvas in e2e/cad-draw.spec.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { drawReference, summariseMark } from '../src/cad/preview';

const cube = { id: 's1@1', label: 'cube', line: 1 };
const cyl = { id: 's2@2', label: 'cylinder', line: 2 };

test('a stroke over no part sends nothing (no fake location)', () => {
  assert.equal(summariseMark([null, null, null]), null);
  assert.equal(summariseMark([]), null);
});

test('parts are named once each, in stroke order, by source line', () => {
  const m = summariseMark([
    { ...cube, point: [1, 2, 10] },
    null,
    { ...cyl, point: [40, 0, 10] },
    { ...cube, point: [5, 2, 10] },
  ])!;
  assert.deepEqual(m.parts, [cube, cyl]);
  assert.equal(m.onPart, 3);
  assert.equal(m.samples, 4);
});

test('the extent counts only points ON a part; empty-space samples do not widen it', () => {
  const m = summariseMark([{ ...cube, point: [1, 2, 10] }, null, { ...cube, point: [19.04, 7.96, 10] }])!;
  assert.deepEqual(m.min, [1, 2, 10]);
  assert.deepEqual(m.max, [19.04, 7.96, 10]);
  assert.equal(drawReference(m), '[drawn mark on cube at line 1; spans x 1 to 19, y 2 to 8, z 10 mm]');
});

test('two parts are both named in the reference', () => {
  const m = summariseMark([{ ...cube, point: [10, 10, 10] }, { ...cyl, point: [40, 0, 10] }])!;
  assert.equal(drawReference(m), '[drawn mark on cube at line 1, cylinder at line 2; spans x 10 to 40, y 0 to 10, z 10 mm]');
});
