/**
 * supportContact (src/print3d/supportGap.ts): support beads that touch part beads, read from G-code.
 * Founder 2026-11-30: "the support is merged with the object ... it need a gate!".
 * Each case is a tiny hand-written G-code: a support bead on layer 1 and a part bead placed at a known Z and XY.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseGcode } from '../src/print3d/gcodePath.ts';
import { gcodeSupportCfg, supportContact } from '../src/print3d/supportGap.ts';

const H = '; enable_support = 1\n; support_top_z_distance = 0.2\n; support_line_width = 0.42\nG90\nM83\n';
/** Layers of 0.2 mm; `beads[i]` = list of [feature, x0, y0, x1, y1] on layer i+1. */
function gcode(beads: [string, number, number, number, number][][]): string {
  let s = H;
  beads.forEach((layer, i) => {
    const z = ((i + 1) * 0.2).toFixed(2);
    s += `; CHANGE_LAYER\n; Z_HEIGHT: ${z}\n; LAYER_HEIGHT: 0.2\nG1 Z${z}\n`;
    for (const [f, x0, y0, x1, y1] of layer) s += `; FEATURE: ${f}\nG1 X${x0} Y${y0}\nG1 X${x1} Y${y1} E1\n`;
  });
  return s;
}
const run = (g: string) => supportContact(parseGcode(g), gcodeSupportCfg(g));
const sup: [string, number, number, number, number] = ['Support', 10, 10, 20, 10];

test('the header is read: enabled, top gap, line width', () => {
  assert.deepEqual(gcodeSupportCfg(H), { enabled: true, topGap: 0.2, lineWidth: 0.42 });
});

test('PLANT: a part bead on the layer straight above the support (no Z gap) is contact', () => {
  const r = run(gcode([[sup], [['Outer wall', 10, 10, 20, 10]]]));
  assert.ok(r.points > 40, `points ${r.points}`);
  assert.deepEqual(r.zRange, [0.2, 0.2]);
});

test('one empty layer (0.2 mm gap) between support and part is NOT contact', () => {
  const r = run(gcode([[sup], [], [['Outer wall', 10, 10, 20, 10]]]));
  assert.equal(r.points, 0);
  assert.ok(r.checked > 40);
});

test('PLANT: a part bead beside the support on the same layer, centre lines 0.3 mm apart, is contact', () => {
  assert.ok(run(gcode([[sup, ['Inner wall', 10, 10.3, 20, 10.3]]])).points > 40);
});

test('beside the support with the XY gap (centre lines 0.77 mm apart) is NOT contact', () => {
  assert.equal(run(gcode([[sup, ['Inner wall', 10, 10.77, 20, 10.77]]])).points, 0);
});

test('a brim touching the support is not part contact', () => {
  assert.equal(run(gcode([[sup, ['Brim', 10, 10.1, 20, 10.1]]])).points, 0);
});

test('a top gap of 0 (or none stated) is not measured as clean: the gate fails on the gap itself', () => {
  const g = gcode([[sup], [['Outer wall', 10, 10, 20, 10]]]).replace('support_top_z_distance = 0.2', 'support_top_z_distance = 0');
  assert.equal(gcodeSupportCfg(g).topGap, 0);
  assert.equal(run(g).points, 0); // nothing measured; printGates FAILs on topGap 0 (print3d-gates.test.ts)
});
