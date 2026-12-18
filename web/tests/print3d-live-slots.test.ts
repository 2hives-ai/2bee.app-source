// Printer-reported filament slots: when the page may change them, and which ones Save writes to the printer
// (founder 2026-12-18, "add it"). The bridge refuses the same cases on its own; this is the page's half.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveSlotPolicy, slotsToWrite } from '../src/print3d/PrinterCard.tsx';

const TYPES = ['PLA', 'PETG', 'ASA', 'PEEK'];

test('liveSlotPolicy: read-only on an older bridge and during a print; between prints only types both sides know', () => {
  assert.equal(liveSlotPolicy(null, 'IDLE', TYPES).editable, false);
  assert.match(liveSlotPolicy(null, 'IDLE', TYPES).why, /cannot change it/);
  for (const st of ['RUNNING', 'PAUSE', 'PREPARE', 'SLICING']) assert.equal(liveSlotPolicy(['PLA'], st, TYPES).editable, false, st);
  assert.equal(liveSlotPolicy(['PLA'], null, TYPES).editable, false, 'state not read yet');
  for (const st of ['IDLE', 'FINISH', 'FAILED']) assert.equal(liveSlotPolicy(['PLA'], st, TYPES).editable, true, st);
  assert.deepEqual(liveSlotPolicy(['PLA', 'ASA', 'PC'], 'IDLE', TYPES).types, ['PLA', 'ASA']);
});

test('slotsToWrite: only printer-reported slots the person changed, never an emptied one', () => {
  const saved = [
    { id: 'ams1-1', label: 'AMS slot 1', type: 'ASA', color: '#7C4B00' },
    { id: 'ams1-2', label: 'AMS slot 2', type: 'ASA', color: '#fff144' },
    { id: 'ams1-3', label: 'AMS slot 3', type: 'PETG', color: '#2e9e5b' },
    { id: 'decl', label: 'Declared', type: 'PLA', color: '#000000' },
  ];
  const live = new Set(['ams1-1', 'ams1-2', 'ams1-3']);
  assert.deepEqual(slotsToWrite(saved, saved, live), []);
  assert.deepEqual(slotsToWrite(saved.map((s) => (s.id === 'ams1-1' ? { ...s, color: '#7c4b00' } : s)), saved, live), [], 'case of the hex is not a change');
  const draft = saved.map((s) =>
    s.id === 'ams1-1' ? { ...s, type: 'PLA' } : s.id === 'ams1-2' ? { ...s, color: '#ff0000' } : s.id === 'ams1-3' ? { ...s, type: '' } : { ...s, type: 'ASA' });
  assert.deepEqual(slotsToWrite(draft, saved, live).map((s) => s.id), ['ams1-1', 'ams1-2']);
});
