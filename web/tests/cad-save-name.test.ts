// Founder 2026-11-12: "when I click save in the cad automatically add a name for the design (prefill)".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findCopyGroups, nameFromPath, nameFromSource, prefillName, suggestSaveName, uniqueName } from '../src/cad/saveName';
import { CAD_RECORD_KIND } from '../src/cad/record';

test('an already-saved model keeps its name', () => {
  assert.equal(suggestSaveName({ savedName: 'My lid', title: 'Hive lid', path: 'a/b.scad' }), 'My lid');
});

test('order: card title, then file name, then first comment, then a dated name', () => {
  assert.equal(suggestSaveName({ savedName: null, title: 'Pot saucer 18cm', path: '2bee_household/pot_saucer_18cm_3d.scad' }), 'Pot saucer 18cm');
  assert.equal(suggestSaveName({ savedName: null, path: '2bee_household/pot_saucer_18cm_3d.scad' }), 'Pot saucer 18cm 3d');
  assert.equal(suggestSaveName({ savedName: null, source: '// pot_saucer_18cm_3d.scad — plain saucer for the pot.\ncube(1);' }), 'plain saucer for the pot');
  assert.equal(suggestSaveName({ savedName: null, source: 'cube(1);', now: new Date(2026, 10, 12, 9, 5) }), 'Design 2026-11-12 09.05');
});

test('helpers', () => {
  assert.equal(nameFromPath(''), '');
  assert.equal(nameFromSource('cube(1); // late comment'), '', 'code before any comment: no name from the source');
});

test('the prefill never silently replaces a saved record', () => {
  assert.equal(uniqueName('Pot saucer 18cm', []), 'Pot saucer 18cm');
  assert.equal(uniqueName('Pot saucer 18cm', ['Pot saucer 18cm']), 'Pot saucer 18cm 2');
  assert.equal(uniqueName('Pot saucer 18cm', ['Pot saucer 18cm', 'Pot saucer 18cm 2']), 'Pot saucer 18cm 3');
  assert.ok(uniqueName('x'.repeat(120), ['x'.repeat(120)]).length <= 120);
});

// Founder 2026-12-01: a save of the same design is a new VERSION under one name, not "<name> 6".
const cad = (path?: string) => ({ bytes: new Uint8Array(), format: 'stl', name: 'x', cad: { kind: CAD_RECORD_KIND, path } });
const row = (name: string, data: unknown, saved_at = 1) => ({ name, saved_at, data });

test('prefill keeps the name of the same design, so Save makes a new version', () => {
  assert.equal(prefillName('Bracket', [], 'a/b.scad'), 'Bracket', 'free name');
  assert.equal(prefillName('Bracket', [row('Bracket', cad())], 'a/b.scad'), 'Bracket', 'record saved without a path');
  assert.equal(prefillName('Bracket', [row('Bracket', cad('a/b.scad'))], 'a/b.scad'), 'Bracket', 'same path');
});

test('prefill still moves off a name that holds something else', () => {
  assert.equal(prefillName('Bracket', [row('Bracket', cad('other/c.scad'))], 'a/b.scad'), 'Bracket 2', 'another design');
  assert.equal(prefillName('Bracket', [row('Bracket', { format: 'dxf', bytes: new Uint8Array() })], 'a/b.scad'), 'Bracket 2', 'a drawing file');
});

test('copy groups: base and numbered copies, base first then by number', () => {
  const rows = [row('B 10', cad()), row('B', cad()), row('B 2', cad()), row('B 3', cad()), row('Lone 2', cad()), row('Other', cad())];
  assert.deepEqual(findCopyGroups(rows), [{ base: 'B', names: ['B', 'B 2', 'B 3', 'B 10'] }]);
});

test('copy groups: no base still groups two copies; drawings and mixed paths are never offered', () => {
  assert.deepEqual(findCopyGroups([row('C 2', cad()), row('C 3', cad())]), [{ base: 'C', names: ['C 2', 'C 3'] }]);
  assert.deepEqual(findCopyGroups([row('D', { format: 'dxf' }), row('D 2', cad())]), [], 'base is a drawing file');
  assert.deepEqual(findCopyGroups([row('E', cad()), row('E 2', { format: 'dxf' })]), [], 'the copy is a drawing file');
  assert.deepEqual(findCopyGroups([row('F', cad('x/1.scad')), row('F 2', cad('x/2.scad'))]), [], 'different designs');
  assert.deepEqual(findCopyGroups([row('G', cad('x/1.scad')), row('G 2', cad())]), [{ base: 'G', names: ['G', 'G 2'] }]);
  assert.deepEqual(findCopyGroups([row('Design 2026-12-01 14.30', cad()), row('H 1', cad()), row('H', cad())]), [], '"14.30" and " 1" are not copy numbers');
});
