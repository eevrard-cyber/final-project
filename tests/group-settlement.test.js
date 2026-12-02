const { test } = require('node:test');
const assert = require('node:assert/strict');
const groups = require('../src/groups.js');
const settlement = require('../src/group-settlement.js');
const storage = require('../src/group-storage.js');
const A = 'group-member-alice', B = 'group-member-bob', C = 'group-member-cara';
const completedAt = '2026-12-02T12:00:00.000Z', undoneAt = '2026-12-02T12:01:00.000Z';
function input(id = 'dinner', cents = 6000, participantIds = [A, B], payer = A) {
  return { id, title: id, billCents: cents, mode: 'equal', tipPercent: 0, participantIds, payments: [{ memberId: payer, cents }] };
}
function fixture() {
  const data = { id: 'trip', name: 'Trip', currency: 'USD', members: [A, B, C].map((id, i) => ({ id, name: ['Alice', 'Bob', 'Cara'][i], active: true })), expenses: [], reimbursements: [] };
  data.expenses.push(groups.calculateExpense(data, input()));
  const values = new Map(), memory = { getItem: key => values.get(key) ?? null, setItem: (key, raw) => values.set(key, raw) };
  return { data, values, memory, record: storage.save(data, memory, null) };
}
function pay(record, memory) { const plan = settlement.create(record); return storage.confirmTransfer(record, plan, plan.transfers[0].id, memory); }
const code = expected => error => { assert.equal(error.code, expected, error.message); return true; };

test('revision-bound suggestions are deterministic, use member IDs and do not affect balances or storage', () => {
  const { memory, values, record } = fixture(), before = values.get(storage.key), plan = settlement.create(record);
  assert.deepEqual(settlement.create(structuredClone(record)), plan);
  assert.equal(plan.revision, record.revision); assert.equal(plan.groupId, record.id);
  assert.deepEqual(plan.transfers.map(({ fromId, toId, cents }) => ({ fromId, toId, cents })), [{ fromId: B, toId: A, cents: 3000 }]);
  assert.equal(groups.summarize(record.data).outstandingCents, 3000);
  assert.equal(storage.get(record.id, memory).data.reimbursements.length, 0);
  assert.equal(values.get(storage.key), before);
});
test('confirmation records actual cents and plan provenance, then clears balances', () => {
  const { record } = fixture(), plan = settlement.create(record), original = structuredClone(record);
  const next = settlement.complete(record, plan, plan.transfers[0].id, () => 'payment-one', completedAt);
  assert.deepEqual(record, original);
  assert.deepEqual(next.reimbursements[0], { id: 'payment-one', fromId: B, toId: A, cents: 3000, currency: 'USD',
    completedAt, undoneAt: null, planId: plan.id, planRevision: record.revision, transferId: plan.transfers[0].id });
  assert.equal(groups.summarize(next).outstandingCents, 0);
  assert.equal(groups.summarize(next).members.reduce((sum, row) => sum + row.balanceCents, 0), 0);
});
test('Paid persists before returning success and reopening preserves the historical record', () => {
  const { record, memory } = fixture(), saved = pay(record, memory), loaded = storage.get(record.id, memory);
  assert.equal(saved.revision, record.revision + 1);
  assert.deepEqual(loaded, saved); assert.equal(loaded.data.reimbursements.length, 1);
  assert.ok(loaded.data.reimbursements[0].completedAt);
  assert.deepEqual(settlement.create(loaded).transfers, []);
});
test('duplicate confirmations from the latest or stale snapshot never append another reimbursement', () => {
  const { record, memory, values } = fixture(), plan = settlement.create(record), id = plan.transfers[0].id;
  const paid = storage.confirmTransfer(record, plan, id, memory), before = values.get(storage.key);
  assert.throws(() => storage.confirmTransfer(paid, plan, id, memory), code('GROUP_ALREADY_PAID'));
  assert.throws(() => storage.confirmTransfer(record, plan, id, memory), code('STALE_GROUP'));
  assert.equal(values.get(storage.key), before);
});
test('Undo retains the original payment fields and records its own timestamp immutably', () => {
  const { record, memory } = fixture(), paid = pay(record, memory), original = structuredClone(paid.data.reimbursements[0]);
  const next = settlement.undo(paid, original.id, undoneAt);
  assert.deepEqual(next.reimbursements[0], { ...original, undoneAt });
  assert.deepEqual(paid.data.reimbursements[0], original);
  const saved = storage.save(next, memory, paid);
  assert.equal(groups.summarize(saved.data).outstandingCents, 3000);
  assert.throws(() => storage.undoReimbursement(saved, original.id, memory), code('GROUP_ALREADY_UNDONE'));
  const plan = settlement.create(saved), repaid = storage.confirmTransfer(saved, plan, plan.transfers[0].id, memory);
  assert.equal(repaid.data.reimbursements.length, 2); assert.equal(repaid.data.reimbursements[0].undoneAt, undoneAt);
  assert.notEqual(repaid.data.reimbursements[0].id, repaid.data.reimbursements[1].id);
});
test('superseded revisions, changed financial data, foreign plans and modified transfers are rejected', () => {
  const { record, memory } = fixture(), plan = settlement.create(record);
  const updated = storage.save({ ...record.data, name: 'Renamed' }, memory, record);
  assert.equal(settlement.isCurrent(updated, plan), false);
  assert.throws(() => storage.confirmTransfer(updated, plan, plan.transfers[0].id, memory), code('STALE_GROUP_PLAN'));
  for (const change of [p => { p.groupId = 'other'; }, p => { p.transfers[0].cents++; }, p => { p.transfers[0].fromId = C; }, p => { p.id = 'fake'; }]) {
    const altered = structuredClone(plan); change(altered);
    assert.throws(() => settlement.complete(record, altered, altered.transfers[0].id), code('STALE_GROUP_PLAN'));
  }
  const changed = structuredClone(record); changed.data.expenses[0].totalCents = 0; changed.data.expenses = [];
  assert.equal(settlement.isCurrent(changed, plan), false);
  assert.throws(() => settlement.complete(record, plan, 'unknown'), code('STALE_GROUP_PLAN'));
});
test('new expenses stay allowed after payment and only remaining net debts are suggested', () => {
  const { record, memory } = fixture(), paid = pay(record, memory), next = structuredClone(paid.data), history = structuredClone(next.reimbursements);
  next.expenses.push(groups.calculateExpense(next, input('train', 4000, [B, C], B)));
  const updated = storage.save(next, memory, paid);
  assert.deepEqual(updated.data.reimbursements, history);
  assert.deepEqual(groups.summarize(updated.data).members.map(row => row.balanceCents), [0, 2000, -2000]);
  assert.deepEqual(settlement.create(updated).transfers.map(({ fromId, toId, cents }) => ({ fromId, toId, cents })), [{ fromId: C, toId: B, cents: 2000 }]);
});
test('Undo after later expenses restores the net debt without deleting any expense', () => {
  const { record, memory } = fixture(), paid = pay(record, memory), data = structuredClone(paid.data);
  data.expenses.push(groups.calculateExpense(data, input('train', 4000, [B, C], B)));
  const updated = storage.save(data, memory, paid), undone = storage.undoReimbursement(updated, updated.data.reimbursements[0].id, memory);
  assert.equal(undone.data.expenses.length, 2);
  assert.deepEqual(groups.summarize(undone.data).members.map(row => row.balanceCents), [3000, -1000, -2000]);
});
test('expense correction from $50 to $40 retains a completed $50 and suggests the reversed $10', () => {
  const { data, memory, record } = fixture();
  const original = groups.calculateExpense(data, input('dinner', 5000, [B], A), 'dinner');
  const expenseSaved = storage.save(groups.previewExpenseChange(data, 'dinner', original).group, memory, record);
  const paid = pay(expenseSaved, memory), history = structuredClone(paid.data.reimbursements);
  const replacement = groups.calculateExpense(paid.data, input('dinner', 4000, [B], A), 'dinner');
  const preview = groups.previewExpenseChange(paid.data, 'dinner', replacement);
  assert.deepEqual(preview.after.members.map(row => row.balanceCents), [-1000, 1000, 0]);
  const saved = storage.save(preview.group, memory, paid);
  assert.deepEqual(saved.data.reimbursements, history); assert.equal(history[0].cents, 5000);
  assert.deepEqual(settlement.create(saved).transfers.map(({ fromId, toId, cents }) => ({ fromId, toId, cents })), [{ fromId: A, toId: B, cents: 1000 }]);
});
test('voided expenses stay excluded while actual reimbursements remain and may reverse the obligation', () => {
  const { record, memory } = fixture(), paid = pay(record, memory);
  const preview = groups.previewExpenseChange(paid.data, 'dinner', null, undoneAt);
  assert.equal(preview.after.totalExpenseCents, 0);
  const saved = storage.save(preview.group, memory, paid);
  assert.equal(saved.data.reimbursements[0].cents, 3000);
  assert.deepEqual(settlement.create(saved).transfers.map(({ fromId, toId, cents }) => ({ fromId, toId, cents })), [{ fromId: A, toId: B, cents: 3000 }]);
});
test('inactive debtors and creditors remain eligible for both confirmation and undo', () => {
  const { record, memory } = fixture(), data = structuredClone(record.data);
  data.members[0].active = false; data.members[1].active = false;
  const saved = storage.save(data, memory, record), paid = pay(saved, memory);
  assert.equal(groups.summarize(paid.data).outstandingCents, 0);
  const undone = storage.undoReimbursement(paid, paid.data.reimbursements[0].id, memory);
  assert.equal(groups.summarize(undone.data).outstandingCents, 3000);
  assert.equal(undone.data.members[0].active, false); assert.equal(undone.data.members[1].active, false);
});
test('quota failures preserve pending suggestions or completed payment state for safe retry', () => {
  const { record, memory, values } = fixture(), plan = settlement.create(record), before = values.get(storage.key);
  const quota = { getItem: memory.getItem, setItem: () => { throw new Error('Quota exceeded'); } };
  assert.throws(() => storage.confirmTransfer(record, plan, plan.transfers[0].id, quota), code('GROUP_STORAGE_WRITE_FAILED'));
  assert.equal(values.get(storage.key), before); assert.equal(settlement.isCurrent(record, plan), true);
  const paid = pay(record, memory), paidRaw = values.get(storage.key);
  assert.throws(() => storage.undoReimbursement(paid, paid.data.reimbursements[0].id, quota), code('GROUP_STORAGE_WRITE_FAILED'));
  assert.equal(values.get(storage.key), paidRaw);
});
test('stale Undo and Paid writes cannot replace newer records', () => {
  const { record, memory, values } = fixture(), paid = pay(record, memory);
  const updated = storage.save({ ...paid.data, name: 'Changed elsewhere' }, memory, paid), before = values.get(storage.key);
  assert.throws(() => storage.undoReimbursement(paid, paid.data.reimbursements[0].id, memory), code('STALE_GROUP'));
  const oldPlan = settlement.create(record);
  assert.throws(() => storage.confirmTransfer(record, oldPlan, oldPlan.transfers[0].id, memory), code('STALE_GROUP'));
  assert.equal(values.get(storage.key), before); assert.equal(updated.data.name, 'Changed elsewhere');
});
test('duplicate provenance, invalid source revisions and changed historical fields cannot be saved', () => {
  const { record, memory, values } = fixture(), paid = pay(record, memory), before = values.get(storage.key);
  for (const change of [
    g => { g.reimbursements.push({ ...g.reimbursements[0], id: 'duplicate' }); },
    g => { g.reimbursements[0].planRevision = 999; }, g => { g.reimbursements[0].transferId = 'forged'; }
  ]) {
    const data = structuredClone(paid.data); change(data);
    assert.throws(() => storage.save(data, memory, paid), code('GROUP_INVALID_DATA'));
    assert.equal(values.get(storage.key), before);
  }
  const changed = structuredClone(paid.data); changed.reimbursements[0].completedAt = undoneAt;
  assert.throws(() => storage.save(changed, memory, paid), code('GROUP_HISTORY_CONFLICT'));
});
test('multiple payers and expenses preserve zero-sum balances through every confirmation', () => {
  const { data, memory, record } = fixture();
  data.expenses.push(groups.calculateExpense(data, { ...input('hotel', 10000, [A, B, C], C), payments: [{ memberId: A, cents: 4000 }, { memberId: C, cents: 6000 }] }));
  let saved = storage.save(data, memory, record), steps = 0;
  while (settlement.create(saved).transfers.length) {
    assert.ok(steps++ < 10);
    const summary = groups.summarize(saved.data);
    assert.equal(summary.members.reduce((sum, row) => sum + row.balanceCents, 0), 0);
    saved = pay(saved, memory);
  }
  assert.equal(groups.summarize(saved.data).outstandingCents, 0);
  assert.equal(saved.data.expenses.length, 2);
});
