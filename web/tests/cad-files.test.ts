// The cad tab's Files line (src/cad/files.tsx). Founder 2026-11-30: the y-mount file draws nothing itself and the AI
// could not change its walls; nothing said which file held them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { designFiles, drawsItself, stripComments } from '../src/cad/files.tsx';

const WRAPPER = `// cube(10) in a comment does not count\nuse <cnc_limit_switch_bracket_3d.scad>\nHAND = "y1";\nlimit_switch_bracket(HAND);\n`;
const BRACKET = `module limit_switch_bracket(h) {\n  difference() { cube([48, 163, 39.5]); translate([5,5,-1]) cylinder(d=5, h=50); }\n}\n`;

test('a wrapper that only calls a module draws nothing itself; the file with the primitives does', () => {
  assert.equal(drawsItself(WRAPPER), false);
  assert.equal(drawsItself(BRACKET), true);
  assert.equal(drawsItself('/* sphere(1) */ x = "cube(2)";'), false, 'comments and strings never count');
  assert.equal(stripComments('a // cube(1)\nb').includes('cube'), false);
});

test('designFiles lists the used files, marks the one that draws, and keeps a missing file visible', () => {
  const files = new Map([['m/y.scad', WRAPPER], ['m/cnc_limit_switch_bracket_3d.scad', BRACKET]]);
  const d = designFiles('m/y.scad', WRAPPER, ['m/cnc_limit_switch_bracket_3d.scad', 'm/y.scad', 'lib/gone.scad', 'm/cnc_limit_switch_bracket_3d.scad'], files);
  assert.deepEqual(d.open, { path: 'm/y.scad', draws: false });
  assert.deepEqual(d.used, [
    { path: 'm/cnc_limit_switch_bracket_3d.scad', draws: true, present: true },
    { path: 'lib/gone.scad', draws: false, present: false },
  ]);
});

test('PLANT: a design that draws its own part is marked as drawing (no false "draws nothing" hint)', () => {
  const d = designFiles('m/b.scad', BRACKET, [], new Map());
  assert.equal(d.open.draws, true);
  assert.deepEqual(d.used, []);
});
