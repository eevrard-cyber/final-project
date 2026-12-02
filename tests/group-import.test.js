const { test } = require('node:test');
const assert = require('node:assert/strict');
const imports = require('../src/group-import.js');
const store = require('../src/group-storage.js');
const meals = require('../src/storage.js');
const tracker = require('../src/settlement.js');
const groups = require('../src/groups.js');
const { usdPerUnit } = require('../src/calculator.js');
const date = '2026-12-02T12:00:00.000Z';
function fixture(completed = true) {
  const values = new Map(), writes = [], memory = { getItem: key => values.get(key) ?? null, setItem: (key, raw) => { writes.push(key); values.set(key, raw); } };
  const data = { title: 'Friday dinner', bill: '50', currency: 'USD', tip: '15', count: '3', mode: 'custom', trackPayments: true,
    people: [{ name: 'Hank', paid: '57.50', percent: '44' }, { name: 'Emelie', paid: '0', percent: '28' }, { name: 'Alyssa', paid: '0', percent: '28' }],
    items: [], selectedCurrency: 'USD', rateState: { rates: { ...usdPerUnit }, label: 'Fixed demo rates' } };
  let plan = tracker.create(data); if (completed) plan = tracker.update(plan, plan.transfers[0].id, true, date);
  const meal = meals.save({ id: 'meal-one', updatedAt: date, data, total: 5750, currency: 'USD', settlement: plan }, memory);
  const group = store.save({ id: 'trip', name: 'Trip', currency: 'USD', members: [1, 2, 3].map(i => ({ id: `group-member-${i}`, name: `Member ${i}`, active: true })), expenses: [], reimbursements: [] }, memory, null);
  const mapping = imports.inspect(meal).participants.map((person, i) => ({ participantId: person.id, memberId: group.data.members[i].id }));
  const preview = imports.preview(group, meal, mapping);
  return { values, writes, memory, meal, group, mapping, preview };
}
const code = expected => error => { assert.equal(error.code, expected, error.message); return true; };
function commit(f) { return store.importMeal(f.group, f.meal, f.mapping, f.preview, f.memory); }

test('valid import writes expense, explicit mappings, completed payments and ownership together without writing meals', () => {
  const f = fixture(), beforeMeal = f.values.get(meals.key), count = f.writes.length;
  assert.equal(store.mealOwner(f.meal.id, f.memory), null);
  const saved = commit(f), expense = saved.data.expenses[0];
  assert.deepEqual(f.writes.slice(count), [store.key]); assert.equal(f.values.get(meals.key), beforeMeal);
  assert.deepEqual(expense.allocations.map(row => row.cents), [2530, 1610, 1610]);
  assert.deepEqual(expense.payments.map(row => row.cents), [5750, 0, 0]);
  assert.deepEqual(expense.source.mapping, f.mapping); assert.deepEqual(expense.source.snapshot, f.meal);
  assert.equal(expense.source.mealId, f.meal.id); assert.equal(expense.source.mealPlanId, f.meal.settlement.planId);
  assert.equal(saved.data.reimbursements.length, 1); assert.equal(saved.data.reimbursements[0].completedAt, date);
  assert.equal(groups.summarize(saved.data).outstandingCents, 1610);
  assert.equal(store.mealOwner(f.meal.id, f.memory).groupId, saved.id);
  assert.equal(meals.read(f.memory).length, 1);
});
test('preview is read-only and never auto-maps matching participant names', () => {
  const f = fixture(), before = [...f.values];
  assert.equal(f.preview.completedCount, 1); assert.equal(f.preview.unpaidCount, 1);
  assert.deepEqual([...f.values], before); assert.equal(store.mealOwner(f.meal.id, f.memory), null);
  f.group.data.members.forEach((member, i) => { member.name = f.meal.data.people[i].name; });
  assert.throws(() => imports.preview(f.group, f.meal, []), /Explicitly map/);
});
test('missing, duplicate, unknown and inactive mappings are rejected', () => {
  const f = fixture();
  for (const mapping of [null, [], f.mapping.slice(1), [...f.mapping, f.mapping[0]],
    f.mapping.map(row => ({ ...row, memberId: f.mapping[0].memberId })), f.mapping.map(row => ({ ...row, memberId: 'missing' }))]) {
    assert.throws(() => imports.preview(f.group, f.meal, mapping), /Explicitly map/);
  }
  f.group.data.members[0].active = false;
  assert.throws(() => imports.preview(f.group, f.meal, f.mapping), /Explicitly map/);
});
test('currency mismatch, drafts, invalid totals and incomplete source payment data are rejected', () => {
  const f = fixture(); f.group.data.currency = 'EUR';
  assert.throws(() => imports.preview(f.group, f.meal, f.mapping), /currency/);
  for (const change of [m => { m.draft = true; }, m => { m.total++; }, m => { m.data.people[0].paid = ''; },
    m => { m.data.people[0].paid = '50'; }, m => { m.data.people[0].percent = '0'; },
    m => { m.data.count = ''; }, m => { m.data.bill = ''; }, m => { m.settlement.transfers[0].cents++; }]) {
    const meal = structuredClone(f.meal); change(meal); assert.throws(() => imports.inspect(meal));
  }
});
test('legacy calculated meals use stable source identities and never infer reimbursement completion', () => {
  const f = fixture(false); delete f.meal.settlement; f.meal.data.trackPayments = false;
  const first = imports.inspect(f.meal), second = imports.inspect(structuredClone(f.meal));
  assert.deepEqual(first.participants, second.participants);
  f.mapping = first.participants.map((person, i) => ({ participantId: person.id, memberId: f.group.data.members[i].id }));
  const preview = imports.preview(f.group, f.meal, f.mapping);
  assert.equal(preview.reimbursements.length, 0); assert.equal(preview.expense.source.mealPlanId, null);
});
test('unpaid and previously undone suggestions never become completed group payments', () => {
  const f = fixture(false); assert.equal(f.preview.reimbursements.length, 0);
  f.meal.settlement = tracker.update(tracker.update(f.meal.settlement, f.meal.settlement.transfers[0].id, true, date), f.meal.settlement.transfers[0].id, false);
  assert.ok(f.meal.settlement.transfers[0].lastCompletedAt);
  assert.equal(imports.preview(f.group, f.meal, f.mapping).reimbursements.length, 0);
});
test('same-meal imports are rejected in the same group and another group, even after voiding', () => {
  const f = fixture(), saved = commit(f);
  assert.throws(() => store.importMeal(saved, f.meal, f.mapping, f.preview, f.memory), code('MEAL_ALREADY_IMPORTED'));
  const other = store.save({ ...f.group.data, id: 'other' }, f.memory, null);
  const preview = imports.preview(other, f.meal, f.mapping);
  assert.throws(() => store.importMeal(other, f.meal, f.mapping, preview, f.memory), code('MEAL_ALREADY_IMPORTED'));
  const voided = groups.previewExpenseChange(saved.data, saved.data.expenses[0].id).group;
  const updated = store.save(voided, f.memory, saved);
  assert.equal(updated.data.expenses[0].voidedAt !== null, true);
  assert.equal(store.mealOwner(f.meal.id, f.memory).groupId, saved.id);
  assert.throws(() => meals.updateTransfer(f.meal, f.meal.settlement.transfers[1].id, true, f.memory), code('MEAL_GROUP_OWNED'));
});
test('source remains readable but both reimbursement write paths are read-only after success', () => {
  const f = fixture(), source = f.values.get(meals.key); commit(f);
  assert.throws(() => meals.updateTransfer(f.meal, f.meal.settlement.transfers[0].id, false, f.memory), code('MEAL_GROUP_OWNED'));
  const next = structuredClone(f.meal); next.settlement = tracker.update(next.settlement, next.settlement.transfers[1].id, true);
  assert.throws(() => meals.save(next, f.memory, f.meal), code('MEAL_GROUP_OWNED'));
  assert.equal(f.values.get(meals.key), source); assert.deepEqual(meals.read(f.memory)[0], f.meal);
});
test('ordinary source edits never change the imported snapshot or release tracking ownership', () => {
  const f = fixture(false), imported = commit(f), raw = f.values.get(store.key);
  const next = structuredClone(f.meal); next.data.title = 'Changed original'; next.data.bill = '100'; next.total = 11500;
  next.data.people[0].paid = '115'; next.settlement = tracker.create(next.data);
  meals.save(next, f.memory, f.meal);
  assert.equal(f.values.get(store.key), raw);
  assert.equal(imported.data.expenses[0].totalCents, 5750); assert.equal(imported.data.expenses[0].source.snapshot.data.title, 'Friday dinner');
  assert.equal(store.mealOwner(f.meal.id, f.memory).groupId, imported.id);
});
test('group undo affects only the imported reimbursement while retaining original source records', () => {
  const f = fixture(), saved = commit(f), source = f.values.get(meals.key);
  const updated = store.undoReimbursement(saved, saved.data.reimbursements[0].id, f.memory);
  assert.ok(updated.data.reimbursements[0].undoneAt); assert.equal(updated.data.reimbursements[0].completedAt, date);
  assert.equal(groups.summarize(updated.data).outstandingCents, 3220);
  assert.equal(f.values.get(meals.key), source); assert.ok(meals.owner(f.meal.id, f.memory));
});
test('expense corrections preserve immutable provenance and the actual imported payment', () => {
  const f = fixture(), saved = commit(f), original = saved.data.expenses[0];
  const replacement = structuredClone(original); replacement.totalCents = 6000;
  replacement.allocations[0].cents += 250; replacement.payments[0].cents += 250;
  const preview = groups.previewExpenseChange(saved.data, original.id, replacement);
  const updated = store.save(preview.group, f.memory, saved);
  assert.deepEqual(updated.data.expenses[0].source, original.source);
  assert.deepEqual(updated.data.reimbursements, saved.data.reimbursements);
});
test('quota failures leave both stores and source ownership unchanged, and source tracking still works', () => {
  const f = fixture(), before = [...f.values];
  const quota = { getItem: f.memory.getItem, setItem: () => { throw new Error('Quota exceeded'); } };
  assert.throws(() => store.importMeal(f.group, f.meal, f.mapping, f.preview, quota), code('GROUP_STORAGE_WRITE_FAILED'));
  assert.deepEqual([...f.values], before); assert.equal(meals.owner(f.meal.id, f.memory), null);
  const updated = meals.updateTransfer(f.meal, f.meal.settlement.transfers[1].id, true, f.memory);
  assert.ok(updated.settlement.transfers[1].completedAt);
});
test('stale source or target records and altered preview amounts cannot be imported', () => {
  for (const target of ['source', 'group', 'preview', 'mapping']) {
    const f = fixture();
    if (target === 'source') meals.save({ ...f.meal, data: { ...f.meal.data, title: 'Changed' } }, f.memory, f.meal);
    if (target === 'group') store.save({ ...f.group.data, name: 'Changed' }, f.memory, f.group);
    if (target === 'preview') f.preview.expense.allocations[0].cents++;
    if (target === 'mapping') f.mapping.reverse();
    const before = [...f.values]; assert.throws(() => commit(f)); assert.deepEqual([...f.values], before);
    assert.equal(meals.owner(f.meal.id, f.memory), null);
  }
});
test('a source change during the save is caught before any group write or ownership transfer', () => {
  const f = fixture(), groupRaw = f.values.get(store.key); let reads = 0;
  const racing = { getItem: key => {
    if (key === meals.key && ++reads === 2) f.values.set(meals.key, JSON.stringify([{ ...f.meal, data: { ...f.meal.data, title: 'Changed elsewhere' } }]));
    return f.memory.getItem(key);
  }, setItem: f.memory.setItem };
  assert.throws(() => store.importMeal(f.group, f.meal, f.mapping, f.preview, racing), code('STALE_MEAL'));
  assert.equal(f.values.get(store.key), groupRaw); assert.equal(meals.owner(f.meal.id, f.memory), null);
});
test('provenance removal, snapshot rewriting and duplicate imported payment identities are rejected', () => {
  const f = fixture(), saved = commit(f);
  for (const change of [g => { delete g.expenses[0].source; }, g => { g.expenses[0].source.snapshot.data.title = 'Rewritten'; },
    g => { g.reimbursements[0].source.transferId = 'fake'; }, g => { g.reimbursements.push({ ...g.reimbursements[0], id: 'copy' }); }]) {
    const next = structuredClone(saved.data); change(next); const before = [...f.values];
    assert.throws(() => store.save(next, f.memory, saved)); assert.deepEqual([...f.values], before);
  }
});
