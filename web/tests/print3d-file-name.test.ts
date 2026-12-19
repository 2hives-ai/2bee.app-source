// The plate's file name on the printer (founder 2026-12-19: "make a meaningful name of the file as on the printer
// I can see the file names"). The bridge adds the G-code hash and keeps [A-Za-z0-9_-]; this is the readable part.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plateFileName, partLabel, NAME_MAX } from '../src/print3d/fileName.ts';
import { remoteName } from '../../tools/printer-bridge/bridge.mjs';

test('partLabel: drops the extension, the _3d suffix and the 2bee_ prefix', () => {
  assert.equal(partLabel('gutter_clip_3d.stl'), 'gutter_clip');
  assert.equal(partLabel('2bee_hive_lid_3d_part2.stl'), 'hive_lid_part2');
  assert.equal(partLabel('My part (v2).STL'), 'My_part_v2');
  assert.equal(partLabel('.stl'), 'part');
});

test('one part, copies counted, filament named, no plate number on a one-plate job', () => {
  const four = Array(4).fill('gutter_clip_3d.stl');
  assert.equal(plateFileName({ parts: four, types: ['ASA'], plate: 1, plates: 1 }), 'gutter_clip_x4_ASA');
  assert.equal(plateFileName({ parts: ['star_plate_3d.stl'], types: ['PLA', 'PLA'], plate: 1, plates: 1 }), 'star_plate_PLA');
});

test('mixed plate, two filaments, plate n of m', () => {
  const name = plateFileName({ parts: ['gutter_clip_3d.stl', 'gutter_clip_3d.stl', 'star_plate_3d.stl'], types: ['PLA', 'PETG'], plate: 2, plates: 3 });
  assert.equal(name, 'gutter_clip_x2-star_plate_PLA-PETG_plate2of3');
});

test('many parts: as many as fit, then and_N_more, never past NAME_MAX', () => {
  const parts = ['ceiling_hook_3d.stl', 'mouse_bait_box_3d.stl', 'pot_saucer_18cm_3d.stl', 'star_plate_3d.stl', 'gutter_clip_3d.stl'];
  const name = plateFileName({ parts, types: ['PLA'], plate: 1, plates: 2 });
  assert.ok(name.length <= NAME_MAX, name);
  assert.equal(name, 'ceiling_hook-and_4_more_PLA_plate1of2');
  assert.equal(plateFileName({ parts, types: ['PLA'], plate: 1, plates: 1 }), 'ceiling_hook-mouse_bait_box-and_3_more_PLA');
  const long = plateFileName({ parts: ['x'.repeat(200) + '.stl'], types: ['PLA'], plate: 1, plates: 1 });
  assert.ok(long.length <= NAME_MAX && long.endsWith('_PLA'), long);
});

test('the bridge keeps the readable name and adds only its hash', () => {
  const name = plateFileName({ parts: Array(4).fill('gutter_clip_3d.stl'), types: ['ASA'], plate: 1, plates: 1 });
  assert.equal(remoteName(name, 'abcdef0123456789abcdef0123456789'), 'gutter_clip_x4_ASA_abcdef01.gcode.3mf');
});
