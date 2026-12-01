// Founder 2026-12-01: an AI reply replaced `use <cnc_limit_switch_bracket_3d.scad>` with invented geometry and the
// founder got "a different object". CadChat refuses such a reply unless the request asked for it.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { droppedImports, asksToDropImports } = await import('../src/cad/CadChat.tsx');

const MOUNT = '// mount\nuse <cnc_limit_switch_bracket_3d.scad>\nHAND = "y1";\ny_part(HAND);\n';
const INLINED = '// Self-contained: geometry inlined. No `use`, so nothing is missing.\nHAND = "y1";\ncube([8, 6, 70]);\n';

test('a reply that drops a use is caught; one that keeps it is not', () => {
  assert.deepEqual(droppedImports(MOUNT, INLINED), ['cnc_limit_switch_bracket_3d.scad']);
  assert.deepEqual(droppedImports(MOUNT, MOUNT.replace('"y1"', '"y2"')), []);
  assert.deepEqual(droppedImports('include <a.scad>\nuse <b.scad>\n', 'use <b.scad>\n'), ['a.scad']);
});

test('an import only mentioned in a comment does not count, before or after', () => {
  assert.deepEqual(droppedImports('// was: use <old.scad>\ncube(1);\n', 'cube(2);\n'), []);
  assert.deepEqual(droppedImports(MOUNT, '// use <cnc_limit_switch_bracket_3d.scad>\ncube(1);\n'), ['cnc_limit_switch_bracket_3d.scad']);
});

test('the request may ask for it: inline / self-contained / naming the file', () => {
  const d = ['cnc_limit_switch_bracket_3d.scad'];
  assert.equal(asksToDropImports('make the clamp 2 mm thicker', d), false);
  assert.equal(asksToDropImports('why is it missing? fix it', d), false);
  assert.equal(asksToDropImports('inline the bracket geometry here', d), true);
  assert.equal(asksToDropImports('make this file self-contained', d), true);
  assert.equal(asksToDropImports('stop using cnc_limit_switch_bracket_3d.scad', d), true);
});
