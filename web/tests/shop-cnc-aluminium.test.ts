// Bug hunt 2026-12-01 P2: "Open in cnc" was offered on every Designs card and in the design
// viewer, and nothing on that path asked `machineFor`. An `_acnc` part is ALUMINIUM
// (hardware/cad/NAMING.md: flat bar on a drill press), so it went to the 2.2 kW wood router,
// where it is planned with a wood material and wood feeds: a broken cutter, not a bad render.
//
// The refusal lives in `designToCnc`, the one function the card, the viewer, Mine and
// 2bee.cad all send through, and it is decided BEFORE the design is built or saved.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routerRefusal } from '../src/make/setup.ts';
import { designToCnc } from '../src/shop/toCnc.ts';

test('an _acnc (aluminium) path is refused for the router, by name', () => {
  const why = routerRefusal('2bee_hive/nuc_tie_plate_acnc.scad');
  assert.ok(why, 'aluminium must be refused');
  assert.match(why!, /aluminium/i);
  assert.match(why!, /nuc_tie_plate_acnc\.scad/);
});

test('wood, 3d and plain models are not refused by this check', () => {
  assert.equal(routerRefusal('a/b_wcnc.scad'), null);
  assert.equal(routerRefusal('a/b_3d.scad'), null);
  assert.equal(routerRefusal('a/model.scad'), null);
  // The suffix is the rule, not a substring: "acnc" inside a name is not aluminium.
  assert.equal(routerRefusal('a/acnc_notes_wcnc.scad'), null);
});

test('designToCnc refuses an _acnc design before building or saving it', async () => {
  const r = await designToCnc({
    id: 'x',
    title: 'tie plate',
    path: '2bee_hive/nuc_tie_plate_acnc.scad',
    source: 'cube(10);',
    files: { '2bee_hive/nuc_tie_plate_acnc.scad': 'cube(10);' },
  });
  assert.equal(r.ok, false);
  assert.match((r as { why: string }).why, /aluminium/i);
});
