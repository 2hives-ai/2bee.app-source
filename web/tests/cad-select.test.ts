// Click-to-select in the cad 3D view (founder 2026-11-30: "When I click on the object it puts the coordinates into ai,
// how about it highlights the whole cylinder, rectangle ... etc even I should able to add/remove selection with ctrl?").
// The browser part (overlay, Ctrl+click) has no node test here; this covers what decides the answer: which solid a
// clicked point belongs to, the file and line it names, and the prompt text that a selection change rewrites.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseScad } from '../src/cad/scad.ts';
import { leafReference, meshScene, pickLeaf } from '../src/cad/mesh.ts';
import { withSelection } from '../src/cad/ask.tsx';
import { makeLibraryHost, type ScadLibrary } from '../src/cad/library.ts';

// a 40 x 20 x 10 block with a d=6 hole through it at x 30 (cylinder written on line 4)
const BLOCK = `difference() {\n  cube([40, 20, 10]);\n  translate([30, 10, -1])\n    cylinder(d=6, h=12, $fn=48);\n}\n`;

test('a click on the block top selects the cube; a click on the hole wall selects the cylinder that cut it', () => {
  const m = meshScene(parseScad(BLOCK).scene);
  const L = m.leaves ?? [];
  assert.equal(L.length, 2, 'population: one cube and one cylinder recorded before the boolean');
  const top = pickLeaf(L, [10, 10, 10]);
  assert.equal(L[top].label, 'cube');
  assert.match(leafReference(L[top]), /^\[cube at line 2, size \[40, 20, 10\], spans x 0\.\.40 y 0\.\.20 z 0\.\.10 mm\]$/);
  const wall = pickLeaf(L, [33, 10, 5]); // on the hole wall: 3 mm from the hole axis at x 30
  assert.equal(L[wall].label, 'cylinder');
  assert.match(leafReference(L[wall]), /cylinder at line 4, d=6 h=12/);
});

test('PLANT: a point in the air, far from every solid, selects nothing (never a nearest guess)', () => {
  const L = meshScene(parseScad(BLOCK).scene).leaves ?? [];
  assert.equal(pickLeaf(L, [20, 10, 25]), -1);
  assert.equal(pickLeaf(L, [20, 10, 10.4]), 0, 'control: 0.4 mm off the top is still the cube (tolerance 0.5)');
});

test('a solid drawn in a used file names that file and ITS line', () => {
  const lib: ScadLibrary = { files: new Map([['m/br.scad', 'module plate() {\n  cube([10, 4, 30]);\n}\n'], ['m/y.scad', 'use <br.scad>\nplate();\n']]), rootName: 'cad', pickedAt: 0, skipped: [] };
  const m = meshScene(parseScad('use <br.scad>\nplate();\n', { path: 'm/y.scad', host: makeLibraryHost(lib) }).scene);
  const L = m.leaves ?? [];
  assert.equal(L.length, 1);
  assert.match(leafReference(L[0]), /^\[cube at line 2 of m\/br\.scad, size \[10, 4, 30\]/);
});

test('a selection change replaces its own text in the prompt, and an empty selection removes it', () => {
  const a = '[cube at line 2, size [40, 20, 10], spans x 0..40 y 0..20 z 0..10 mm]';
  const b = '[cylinder at line 4, d=6 h=12, spans x 27..33 y 7..13 z -1..11 mm]';
  let p = withSelection('make this thicker', '', a);
  assert.equal(p, `make this thicker ${a} `);
  p = withSelection(p, a, `${a} ${b}`);
  assert.equal(p, `make this thicker ${a} ${b} `);
  p = withSelection(p, `${a} ${b}`, b);
  assert.equal(p, `make this thicker ${b} `);
  p = withSelection(p, b, '');
  assert.equal(p.trim(), 'make this thicker');
});
