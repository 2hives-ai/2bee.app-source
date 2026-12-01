// Bug hunt 2026-12-01 P12: the touch plate went 15 -> 10 mm and the program sent still said
// `G10 L20 P1 Z15`, so Z zero sat 5 mm low and every cut ran 5 mm deep. 2bee.cnc re-planned on
// material only; the Make step re-planned on the design only (not even on material).
// Both now re-plan on `planStoreKey`, which must move with every store field planning reads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planStoreKey } from '../src/cncjob/machines.ts';

const base = { material: 'Plywood', materialStated: true, probeEnabled: true, touchPlateMm: '15' };

test('planStoreKey changes with every store field a router plan reads', () => {
  const k = planStoreKey(base);
  for (const change of [{ material: 'MDF' }, { materialStated: false }, { probeEnabled: false }, { touchPlateMm: '10' }]) {
    assert.notEqual(planStoreKey({ ...base, ...change }), k, `no re-plan on ${JSON.stringify(change)}`);
  }
  assert.equal(planStoreKey({ ...base }), k, 'same inputs, same key (no re-plan loop)');
});

export function wiringErrors(make: string, cnc: string): string[] {
  const errs: string[] = [];
  if (!/useCncStore\(planStoreKey\)/.test(make)) errs.push('MakeFlow does not subscribe to planStoreKey');
  if (!/\}, \[design, enabled, storeKey\]\);/.test(make)) errs.push('MakeFlow router plan effect does not depend on storeKey');
  if (!/useCncStore\(planStoreKey\)/.test(cnc)) errs.push('CncPage does not subscribe to planStoreKey');
  return errs;
}

test('the Make step and 2bee.cnc both re-plan on planStoreKey', () => {
  const make = readFileSync(new URL('../src/make/MakeFlow.tsx', import.meta.url), 'utf8');
  const cnc = readFileSync(new URL('../src/cncjob/CncPage.tsx', import.meta.url), 'utf8');
  assert.deepEqual(wiringErrors(make, cnc), []);
});
