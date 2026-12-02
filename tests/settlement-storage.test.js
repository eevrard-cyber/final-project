const { test } = require('node:test');
const assert = require('node:assert/strict');
const storage = require('../src/storage.js');
const tracker = require('../src/settlement.js');
function fixture() {
  let raw = null;
  const memory = { getItem: key => key === storage.key ? raw : null, setItem: (_, value) => { raw = value; } };
  const data = { title: 'Dinner', bill: '10', tip: '0', count: '2', currency: 'USD', mode: 'equal', trackPayments: true,
    people: [{ name: 'Sam', paid: '10' }, { name: 'Sam', paid: '0' }], items: [] };
  const record = storage.save({ id: 'one', updatedAt: 'original', data, settlement: tracker.create(data) }, memory);
  return { memory, record };
}
test('status writes preserve meal data and reject stale completion, undo and deletion', () => {
  const { memory, record } = fixture(), id = record.settlement.transfers[0].id;
  const paid = storage.updateTransfer(record, id, true, memory);
  assert.deepEqual(paid.data, record.data);
  assert.equal(tracker.progress(storage.read(memory)[0].settlement).completed, 500);
  assert.throws(() => storage.updateTransfer(record, id, false, memory), /another tab/);
  assert.throws(() => storage.remove(record.id, memory, record), /another tab/);
  const undone = storage.updateTransfer(paid, id, false, memory);
  assert.ok(undone.settlement.transfers[0].lastCompletedAt);
  assert.ok(undone.settlement.transfers[0].lastUndoneAt);
});
test('ordinary record replacement preserves completion and stable IDs', () => {
  const { memory, record } = fixture();
  const paid = storage.updateTransfer(record, record.settlement.transfers[0].id, true, memory);
  const { settlement, ...replacement } = paid;
  replacement.data = { ...paid.data, title: 'Renamed' };
  const saved = storage.save(replacement, memory, paid);
  assert.deepEqual(saved.settlement, settlement);
});
test('completed reimbursements block financial changes, drafts and plan removal', () => {
  const { memory, record } = fixture();
  const paid = storage.updateTransfer(record, record.settlement.transfers[0].id, true, memory);
  const before = memory.getItem();
  for (const change of [r => { r.data.bill = '12'; }, r => { r.draft = true; }, r => { r.settlement = null; },
    r => { r.settlement = tracker.create(r.data); }]) {
    const next = structuredClone(paid); change(next);
    assert.throws(() => storage.save(next, memory, paid), /completed reimbursements/);
    assert.equal(memory.getItem(), before);
  }
});
test('unpaid plans can be replaced explicitly and legacy meals remain supported', () => {
  const { memory, record } = fixture();
  const next = structuredClone(record); next.data.people.reverse(); next.settlement = tracker.create(next.data);
  storage.save(next, memory, record);
  storage.save({ id: 'legacy', data: { title: 'Legacy' } }, memory, null);
  assert.equal(storage.read(memory).length, 2);
});
test('quota errors and inconsistent saved plans leave storage untouched', () => {
  const { memory, record } = fixture(), before = memory.getItem();
  assert.throws(() => storage.updateTransfer(record, record.settlement.transfers[0].id, true,
    { getItem: memory.getItem, setItem: () => { throw new Error('Quota exceeded'); } }), /Quota/);
  assert.equal(memory.getItem(), before);
  const next = structuredClone(record); next.settlement.transfers[0].cents++;
  assert.throws(() => storage.save(next, memory, record));
  assert.equal(memory.getItem(), before);
});
