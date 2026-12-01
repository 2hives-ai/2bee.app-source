// Founder 2026-12-01: "CNC limit switch y mount fixed" reopened from Mine drew NOTHING — its
// `use <cnc_limit_switch_bracket_3d.scad>` was refused because the record carried only its own text.
// Records now carry the open file's path and the files it uses; Mine reopens with them.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { toMineItem, mineDesign } = await import('../src/shop/mine.ts');
const { CAD_RECORD_KIND, CAD_RECORD_VERSION } = await import('../src/cad/record.ts');

const MOUNT = 'use <cnc_limit_switch_bracket_3d.scad>\ny_part("y1");\n';
const BRACKET = 'module y_part(h) cube(5);\n';
const rec = (extra: object) => ({ name: 'y mount', bytes: new Uint8Array(), format: 'stl', cad: { kind: CAD_RECORD_KIND, version: CAD_RECORD_VERSION, source: MOUNT, ...extra } });

test('a record with its used files reopens under its own path beside them', () => {
  const m = toMineItem({ name: 'y mount', saved_at: 1, data: rec({ path: '2bee_cnc_machine/cnc_limit_switch_y_mount_3d.scad', files: { '2bee_cnc_machine/cnc_limit_switch_bracket_3d.scad': BRACKET } }) });
  assert.equal(m.hasImports, false, 'it imports, but carries what it imports');
  assert.equal(m.carried, 1);
  const d = mineDesign(m)!;
  assert.equal(d.path, '2bee_cnc_machine/cnc_limit_switch_y_mount_3d.scad');
  assert.deepEqual(d.files, { '2bee_cnc_machine/cnc_limit_switch_bracket_3d.scad': BRACKET, '2bee_cnc_machine/cnc_limit_switch_y_mount_3d.scad': MOUNT });
});

test('an older record without files keeps the old behaviour, and says it may draw nothing', () => {
  const m = toMineItem({ name: 'y mount', saved_at: 1, data: rec({}) });
  assert.equal(m.hasImports, true);
  assert.equal(m.carried, 0);
  const d = mineDesign(m)!;
  assert.equal(d.path, 'y mount.scad');
  assert.deepEqual(d.files, { 'y mount.scad': MOUNT });
});
