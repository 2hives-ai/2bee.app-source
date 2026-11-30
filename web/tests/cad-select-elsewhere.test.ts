// A selection in another file (founder 2026-11-30: "remove [cube at line 268 of .../cnc_limit_switch_bracket_3d.scad ...]"
// came back unchanged, "why not remopved from the canvas what I requested???!!!"). The chat must say so before asking,
// and the prompt sent once that file is open must not carry the other file's name or the caller-frame coordinates.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { selectionElsewhere } from '../src/cad/CadChat.tsx';

const SEL = 'remove [cube at line 268 of 2bee_cnc_machine/cnc_limit_switch_bracket_3d.scad, size [10.01, 14, 38], spans x -28..-18 y -168..-130 z 0..14 mm] and';

test('a selection drawn in another file is detected, and the prompt for that file is rewritten', () => {
  const r = selectionElsewhere(SEL, '2bee_cnc_machine/cnc_limit_switch_y_mount_3d.scad');
  assert.ok(r);
  assert.equal(r.path, '2bee_cnc_machine/cnc_limit_switch_bracket_3d.scad');
  assert.equal(r.prompt, 'remove [cube at line 268, size [10.01, 14, 38]] and');
});

test('PLANT: a selection in the open file, or no selection, asks as before', () => {
  assert.equal(selectionElsewhere(SEL, '2bee_cnc_machine/cnc_limit_switch_bracket_3d.scad'), null);
  assert.equal(selectionElsewhere('remove [cube at line 2, size [1, 1, 1], spans x 0..1 y 0..1 z 0..1 mm]', 'a.scad'), null);
  assert.equal(selectionElsewhere('make it thicker', 'a.scad'), null);
});
