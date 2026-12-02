const { test } = require('node:test');
const assert = require('node:assert/strict');
const groups = require('../src/groups.js');
const storage = require('../src/group-storage.js');
const meals = require('../src/storage.js');

const A = 'group-member-alice', B = 'group-member-bob', C = 'group-member-cara';
const completedAt = '2026-12-02T12:00:00.000Z', undoneAt = '2026-12-02T12:01:00.000Z';
function expenseInput(cents = 5000, overrides = {}) {
  return { id: 'expense-one', title: 'Dinner', mode: 'equal', billCents: cents, tipPercent: 0,
    participantIds: [B], payments: [{ memberId: A, cents }], ...overrides };
}
function group(id = 'trip', paid = false) {
  const data = { id, name: 'Trip', currency: 'USD', members: [
    { id: A, name: 'Alice', active: true }, { id: B, name: 'Bob', active: true }, { id: C, name: 'Cara', active: true }
  ], expenses: [], reimbursements: [] };
  data.expenses.push(groups.calculateExpense(data, expenseInput()));
  if (paid) data.reimbursements.push({ id: 'payment-one', fromId: B, toId: A, cents: 5000, currency: 'USD', completedAt, undoneAt: null });
  return data;
}
function memory(initial = {}) {
  const values = new Map(Object.entries(initial)), writes = [];
  return { values, writes, getItem: key => values.get(key) ?? null, setItem: (key, value) => { writes.push({ key, value }); values.set(key, value); } };
}
function fixture(paid = false) {
  const mem = memory(), record = storage.save(group('trip', paid), mem, null);
  return { mem, record };
}
function code(expected) { return error => { assert.equal(error.code, expected, error.message); return true; }; }
function unchanged(mem, action, expectedCode) {
  const before = [...mem.values], count = mem.writes.length;
  assert.throws(action, code(expectedCode));
  assert.deepEqual([...mem.values], before); assert.equal(mem.writes.length, count);
}
function freeze(value) { Object.freeze(value); Object.values(value).forEach(child => { if (child && typeof child === 'object') freeze(child); }); return value; }

test('empty group reads and lookups do not create storage or inspect saved meals', () => {
  const mem = memory({ [meals.key]: '{broken meal JSON' });
  assert.notEqual(storage.key, meals.key);
  assert.deepEqual(storage.read(mem), []);
  assert.equal(storage.get('missing', mem), null);
  assert.equal(mem.writes.length, 0);
  assert.equal(mem.values.size, 1);
});

test('create writes one versioned document and load returns the complete group snapshot', () => {
  const data = freeze(group()), mem = memory(), record = storage.save(data, mem, null);
  assert.equal(record.id, data.id); assert.equal(record.revision, 1);
  assert.equal(new Date(record.createdAt).toISOString(), record.createdAt);
  assert.equal(new Date(record.updatedAt).toISOString(), record.updatedAt);
  const document = JSON.parse(mem.values.get(storage.key));
  assert.equal(document.version, storage.version); assert.equal(document.groups.length, 1);
  assert.deepEqual(record.data, data); assert.deepEqual(storage.get(data.id, mem), record);
  assert.deepEqual(storage.read(mem), [record]);
  assert.equal(mem.writes.length, 1); assert.equal(mem.writes[0].key, storage.key);
});

test('saved inputs and returned snapshots do not alias persistent data or caller objects', () => {
  const data = group(), mem = memory(), saved = storage.save(data, mem, null);
  data.members[0].name = 'Changed input'; saved.data.members[1].name = 'Changed result';
  const loaded = storage.get('trip', mem);
  assert.equal(loaded.data.members[0].name, 'Alice'); assert.equal(loaded.data.members[1].name, 'Bob');
  loaded.data.expenses[0].payments[0].cents = 1;
  assert.equal(storage.get('trip', mem).data.expenses[0].payments[0].cents, 5000);
});

test('updates increment revisions, preserve created time and do not duplicate records', () => {
  const { mem, record } = fixture(true), data = structuredClone(record.data);
  data.name = 'Renamed'; data.members[0].name = 'Renamed Alice';
  const updated = storage.save(data, mem, record);
  assert.equal(updated.revision, 2); assert.equal(updated.createdAt, record.createdAt);
  assert.deepEqual(updated.data.reimbursements, record.data.reimbursements);
  assert.equal(storage.read(mem).length, 1);
  assert.equal(storage.get('trip', mem).data.name, 'Renamed');
  const sameAgain = storage.save(updated.data, mem, updated);
  assert.equal(sameAgain.revision, 3);
  unchanged(mem, () => storage.save(record.data, mem, record), 'STALE_GROUP');
});

test('independent groups and saved meals survive interleaved saves without cross-contamination', () => {
  const mem = memory();
  meals.save({ id: 'meal-one', data: { title: 'Original meal' } }, mem);
  const originalMeal = mem.values.get(meals.key);
  const first = storage.save(group('first'), mem, null), second = storage.save(group('second', true), mem, null);
  const secondData = structuredClone(second.data); secondData.name = 'Updated second';
  storage.save(secondData, mem, second);
  const firstData = structuredClone(first.data); firstData.name = 'Updated first';
  storage.save(firstData, mem, first);
  assert.equal(storage.read(mem).length, 2);
  assert.equal(storage.get('second', mem).data.name, 'Updated second');
  assert.equal(groups.summarize(storage.get('first', mem).data).outstandingCents, 5000);
  assert.equal(groups.summarize(storage.get('second', mem).data).outstandingCents, 0);
  assert.equal(mem.values.get(meals.key), originalMeal);
  const groupJSON = mem.values.get(storage.key);
  meals.save({ id: 'meal-two', data: { title: 'Another meal' } }, mem);
  assert.equal(mem.values.get(storage.key), groupJSON);
});

test('writes require an expected snapshot; duplicate creation and stale updates cannot overwrite data', () => {
  const { mem, record } = fixture();
  unchanged(mem, () => storage.save(group(), mem), 'GROUP_EXPECTED_REQUIRED');
  unchanged(mem, () => storage.save(group(), mem, null), 'STALE_GROUP');
  const data = structuredClone(record.data); data.name = 'First tab';
  storage.save(data, mem, record);
  unchanged(mem, () => storage.save(record.data, mem, record), 'STALE_GROUP');
  const wrongID = structuredClone(record.data); wrongID.id = 'other';
  unchanged(mem, () => storage.save(wrongID, mem, record), 'STALE_GROUP');
});

test('a stale snapshot cannot resurrect an externally removed group or cleared store', () => {
  const { mem, record } = fixture();
  mem.values.set(storage.key, JSON.stringify({ version: 1, groups: [] }));
  unchanged(mem, () => storage.save(record.data, mem, record), 'STALE_GROUP');
  mem.values.delete(storage.key);
  unchanged(mem, () => storage.save(record.data, mem, record), 'STALE_GROUP');
});

test('equivalent expected snapshots ignore object property order but retain revision checks', () => {
  const { mem, record } = fixture();
  const reorder = value => Array.isArray(value) ? value.map(reorder) : value && typeof value === 'object'
    ? Object.fromEntries(Object.keys(value).reverse().map(key => [key, reorder(value[key])])) : value;
  const expected = reorder(record), updated = storage.save(record.data, mem, expected);
  assert.equal(updated.revision, 2);
  unchanged(mem, () => storage.save(updated.data, mem, expected), 'STALE_GROUP');
});

test('a change to another group during validation is detected immediately before writing', () => {
  const { mem, record } = fixture();
  const external = JSON.parse(mem.values.get(storage.key));
  const other = { ...structuredClone(record), id: 'other', data: { ...structuredClone(record.data), id: 'other' } };
  external.groups.push(other);
  const externalRaw = JSON.stringify(external);
  let reads = 0;
  const racing = { getItem: key => { if (++reads === 2) mem.values.set(key, externalRaw); return mem.getItem(key); }, setItem: mem.setItem };
  assert.throws(() => storage.save(record.data, racing, record), code('STALE_GROUP'));
  assert.equal(mem.values.get(storage.key), externalRaw);
  assert.equal(mem.writes.length, 1);
});

test('malformed JSON and invalid envelopes are preserved and block both reading and writing', () => {
  for (const raw of ['', '{broken', 'null', '[]', 'true', JSON.stringify({ version: 1, groups: {} })]) {
    const mem = memory({ [storage.key]: raw });
    unchanged(mem, () => storage.read(mem), 'GROUP_INVALID_DATA');
    unchanged(mem, () => storage.save(group(), mem, null), 'GROUP_INVALID_DATA');
  }
});

test('unversioned, old and future group formats are never guessed or implicitly migrated', () => {
  for (const document of [{ groups: [] }, { version: 0, groups: [] }, { version: 2, groups: [] }, { version: '1', groups: [] }, { version: null, groups: [] }]) {
    const mem = memory({ [storage.key]: JSON.stringify(document) });
    unchanged(mem, () => storage.read(mem), 'GROUP_UNSUPPORTED_VERSION');
    unchanged(mem, () => storage.save(group(), mem, null), 'GROUP_UNSUPPORTED_VERSION');
  }
  const mem = memory({ [storage.key]: JSON.stringify({ version: 1, groups: [] }) });
  storage.read(mem); assert.equal(mem.writes.length, 0);
  storage.save(group(), mem, null); assert.equal(JSON.parse(mem.values.get(storage.key)).version, 1);
});

test('invalid metadata, duplicate group records and invalid nested records block the entire document', () => {
  const { mem } = fixture(true), valid = JSON.parse(mem.values.get(storage.key));
  for (const change of [
    d => { d.groups[0].id = 'wrong'; }, d => { d.groups[0].revision = 0; }, d => { d.groups[0].revision = 1.1; },
    d => { d.groups[0].revision = Number.MAX_SAFE_INTEGER + 1; }, d => { d.groups[0].createdAt = 'yesterday'; },
    d => { d.groups[0].updatedAt = null; }, d => { d.groups.push(structuredClone(d.groups[0])); },
    d => { d.groups[0].data.members[0].id = 'meal-participant-alice'; }, d => { d.groups[0].data.expenses[0].allocations[0].memberId = 'unknown'; },
    d => { d.groups[0].data.reimbursements[0].cents = -1; }
  ]) {
    const bad = structuredClone(valid); change(bad); const corrupted = memory({ [storage.key]: JSON.stringify(bad) });
    unchanged(corrupted, () => storage.read(corrupted), 'GROUP_INVALID_DATA');
    unchanged(corrupted, () => storage.save(group('new'), corrupted, null), 'GROUP_INVALID_DATA');
  }
});

test('invalid member, expense, allocation, payer and reimbursement updates never alter storage', () => {
  const { mem, record } = fixture(true);
  const changes = [
    g => { g.members[0].name = ''; }, g => { g.members[1].id = A; }, g => { g.members[0].active = 'false'; },
    g => { g.expenses.push(structuredClone(g.expenses[0])); }, g => { g.expenses[0].currency = 'EUR'; },
    g => { g.expenses[0].allocations[0].cents--; }, g => { g.expenses[0].allocations.push(structuredClone(g.expenses[0].allocations[0])); },
    g => { g.expenses[0].payments[0].cents--; }, g => { g.expenses[0].payments[0].memberId = 'missing'; },
    g => { g.reimbursements.push(structuredClone(g.reimbursements[0])); }, g => { g.reimbursements[0].fromId = 'missing'; },
    g => { g.reimbursements[0].toId = B; }, g => { g.reimbursements[0].completedAt = null; }, g => { g.reimbursements[0].undoneAt = 'invalid'; }
  ];
  for (const change of changes) { const data = structuredClone(record.data); change(data); unchanged(mem, () => storage.save(data, mem, record), 'GROUP_INVALID_DATA'); }
});

test('integer-cent and safe total limits are enforced before serialization can coerce invalid amounts', () => {
  const { mem, record } = fixture();
  for (const cents of [-1, 0.1, NaN, Infinity, -Infinity, '5000', null, Number.MAX_SAFE_INTEGER, groups.MAX_CENTS + 1]) {
    const data = structuredClone(record.data); data.expenses[0].payments[0].cents = cents;
    unchanged(mem, () => storage.save(data, mem, record), 'GROUP_INVALID_DATA');
  }
  const large = group(); large.expenses = [];
  large.expenses.push(groups.calculateExpense(large, expenseInput(groups.MAX_CENTS)));
  const valid = storage.save(large, memory(), null);
  assert.equal(groups.summarize(valid.data).outstandingCents, groups.MAX_CENTS);
  const overflow = structuredClone(large); overflow.expenses.push({ ...structuredClone(overflow.expenses[0]), id: 'second' });
  delete overflow.expenses[1].calculation;
  unchanged(mem, () => storage.save(overflow, mem, record), 'GROUP_INVALID_DATA');
  const badBalance = structuredClone(large);
  badBalance.reimbursements.push({ id: 'extra', fromId: A, toId: B, cents: 1, currency: 'USD', completedAt, undoneAt: null });
  unchanged(mem, () => storage.save(badBalance, mem, record), 'GROUP_INVALID_DATA');
});

test('expense corrections persist reversed obligations while retaining completed payment amount and direction', () => {
  const { mem, record } = fixture(true), before = structuredClone(record.data.reimbursements);
  const correction = groups.calculateExpense(record.data, expenseInput(4000), 'expense-one');
  const preview = groups.previewExpenseChange(record.data, 'expense-one', correction);
  const updated = storage.save(preview.group, mem, record);
  assert.deepEqual(updated.data.reimbursements, before);
  const loaded = storage.get('trip', mem);
  assert.deepEqual(groups.simplify(loaded.data), [{ fromId: A, toId: B, cents: 1000 }]);
  assert.equal(loaded.data.reimbursements[0].cents, 5000);
  assert.equal(loaded.data.reimbursements[0].fromId, B);
  assert.equal(loaded.data.reimbursements[0].toId, A);
});

test('voiding persists expense details and payments; dropping or rewriting voided history is rejected', () => {
  const { mem, record } = fixture(true);
  const data = groups.previewExpenseChange(record.data, 'expense-one', null, undoneAt).group;
  const updated = storage.save(data, mem, record);
  assert.deepEqual(updated.data.reimbursements, record.data.reimbursements);
  assert.deepEqual(groups.simplify(storage.get('trip', mem).data), [{ fromId: A, toId: B, cents: 5000 }]);
  for (const change of [g => { g.expenses = []; }, g => { g.expenses[0].voidedAt = null; }, g => { g.expenses[0].title = 'Rewritten'; delete g.expenses[0].calculation; }]) {
    const next = structuredClone(updated.data); change(next);
    unchanged(mem, () => storage.save(next, mem, updated), 'GROUP_HISTORY_CONFLICT');
  }
});

test('financial edits cannot delete, replace or rewrite completed reimbursement history', () => {
  const { mem, record } = fixture(true);
  for (const change of [
    g => { g.reimbursements = []; }, g => { g.reimbursements[0].id = 'replacement'; },
    g => { g.reimbursements[0].cents = 4000; }, g => { const p = g.reimbursements[0]; [p.fromId, p.toId] = [p.toId, p.fromId]; },
    g => { g.reimbursements[0].completedAt = undoneAt; }
  ]) {
    const data = structuredClone(record.data); change(data);
    unchanged(mem, () => storage.save(data, mem, record), 'GROUP_HISTORY_CONFLICT');
  }
});

test('undo preserves the original reimbursement; subsequent writes cannot erase or rewrite undo timestamps', () => {
  const { mem, record } = fixture(true), data = structuredClone(record.data);
  data.reimbursements[0].undoneAt = undoneAt;
  const updated = storage.save(data, mem, record);
  assert.equal(groups.summarize(storage.get('trip', mem).data).outstandingCents, 5000);
  assert.equal(updated.data.reimbursements[0].completedAt, completedAt);
  for (const value of [null, completedAt]) {
    const next = structuredClone(updated.data); next.reimbursements[0].undoneAt = value;
    unchanged(mem, () => storage.save(next, mem, updated), 'GROUP_HISTORY_CONFLICT');
  }
});

test('inactive members retain outstanding balances, historical roles and reimbursement eligibility', () => {
  const { mem, record } = fixture(), data = structuredClone(record.data);
  data.members[1].active = false;
  const updated = storage.save(data, mem, record), loaded = storage.get('trip', mem);
  assert.equal(loaded.data.members[1].active, false);
  assert.deepEqual(groups.simplify(loaded.data), [{ fromId: B, toId: A, cents: 5000 }]);
  const next = structuredClone(updated.data);
  next.reimbursements = group('trip', true).reimbursements;
  const paid = storage.save(next, mem, updated);
  assert.equal(groups.summarize(paid.data).outstandingCents, 0);
  const removed = structuredClone(paid.data); removed.members.splice(1, 1);
  unchanged(mem, () => storage.save(removed, mem, paid), 'GROUP_INVALID_DATA');
  removed.expenses = []; removed.reimbursements = [];
  unchanged(mem, () => storage.save(removed, mem, paid), 'GROUP_HISTORY_CONFLICT');
});

test('inactive members cannot acquire new expense roles through a direct persistence call', () => {
  const { mem, record } = fixture(), data = structuredClone(record.data); data.members[2].active = false;
  const updated = storage.save(data, mem, record);
  for (const role of ['participant', 'payer']) {
    const next = structuredClone(updated.data), context = { ...next, members: next.members.map(m => ({ ...m, active: true })) };
    next.expenses.push(groups.calculateExpense(context, expenseInput(100, { id: 'new', participantIds: [role === 'participant' ? C : B], payments: [{ memberId: role === 'payer' ? C : A, cents: 100 }] })));
    unchanged(mem, () => storage.save(next, mem, updated), 'GROUP_HISTORY_CONFLICT');
  }
});

test('historical inactive snapshots load without migration and keep their existing editing inputs', () => {
  const { mem, record } = fixture();
  const document = JSON.parse(mem.values.get(storage.key)); document.groups[0].data.members[1].active = false;
  const raw = JSON.stringify(document); mem.values.set(storage.key, raw);
  const loaded = storage.get('trip', mem);
  assert.equal(loaded.data.members[1].active, false);
  assert.deepEqual(loaded.data.expenses[0].calculation, record.data.expenses[0].calculation);
  assert.equal(mem.values.get(storage.key), raw);
  const correction = groups.calculateExpense(loaded.data, expenseInput(4000), 'expense-one');
  storage.save(groups.previewExpenseChange(loaded.data, 'expense-one', correction).group, mem, loaded);
  assert.equal(groups.summarize(storage.get('trip', mem).data).outstandingCents, 4000);
});

test('a group accounting currency cannot be rewritten after financial history exists', () => {
  const { mem, record } = fixture(true), next = structuredClone(record.data);
  next.currency = 'EUR'; next.expenses[0].currency = 'EUR'; next.reimbursements[0].currency = 'EUR';
  // Source calculation has no explicit currency and would otherwise validate.
  unchanged(mem, () => storage.save(next, mem, record), 'GROUP_HISTORY_CONFLICT');
});

test('editing snapshots must reproduce stored shares, payers and totals without changing calculator behavior', () => {
  const { mem, record } = fixture();
  for (const change of [
    g => { g.expenses[0].calculation = null; }, g => { g.expenses[0].calculation.billCents = 4000; },
    g => { g.expenses[0].calculation.participantIds = [A]; }, g => { g.expenses[0].calculation.payments[0].memberId = C; }
  ]) {
    const data = structuredClone(record.data); change(data);
    unchanged(mem, () => storage.save(data, mem, record), 'GROUP_INVALID_DATA');
  }
  const data = group('normalized'); delete data.expenses[0].calculation;
  assert.deepEqual(storage.save(data, mem, null).data, data);
});

test('optional undefined snapshot fields are omitted while non-JSON and circular data are rejected', () => {
  const data = group(); data.expenses = [];
  data.expenses.push(groups.calculateExpense(data, expenseInput(0, { mode: 'items', billCents: undefined,
    items: [{ cents: 5000, participantIds: [B] }], payments: [{ memberId: A, cents: 5000 }] })));
  const mem = memory(), record = storage.save(data, mem, null);
  assert.equal(Object.hasOwn(record.data.expenses[0].calculation, 'billCents'), false);
  for (const value of [new Date(), 1n, () => {}, Symbol('unsupported'), [undefined], Array(1), NaN, Infinity]) {
    const next = structuredClone(record.data); next.extra = value;
    unchanged(mem, () => storage.save(next, mem, record), 'GROUP_INVALID_DATA');
  }
  const next = structuredClone(record.data); next.circular = next;
  unchanged(mem, () => storage.save(next, mem, record), 'GROUP_INVALID_DATA');
});

test('quota and read failures are surfaced without false success or changed saved records', () => {
  const { mem, record } = fixture(), before = mem.values.get(storage.key);
  const quota = { getItem: mem.getItem, setItem: () => { throw new Error('Quota exceeded'); } };
  assert.throws(() => storage.save({ ...record.data, name: 'Not saved' }, quota, record), code('GROUP_STORAGE_WRITE_FAILED'));
  assert.equal(mem.values.get(storage.key), before);
  const blocked = { getItem: () => { throw new Error('Access denied'); }, setItem: () => assert.fail('must not write') };
  assert.throws(() => storage.read(blocked), code('GROUP_STORAGE_READ_FAILED'));
  assert.throws(() => storage.save(record.data, blocked, record), code('GROUP_STORAGE_READ_FAILED'));
  assert.equal(storage.get('trip', mem).revision, 1);
});

test('failure during the final conflict check does not issue a write', () => {
  const { mem, record } = fixture(); let reads = 0;
  const blocked = { getItem: key => { if (++reads === 2) throw new Error('Storage unavailable'); return mem.getItem(key); }, setItem: () => assert.fail('must not write') };
  assert.throws(() => storage.save(record.data, blocked, record), code('GROUP_STORAGE_READ_FAILED'));
  assert.equal(mem.writes.length, 1);
});

test('revision exhaustion is rejected and existing data is retained', () => {
  const { mem } = fixture(), document = JSON.parse(mem.values.get(storage.key));
  document.groups[0].revision = Number.MAX_SAFE_INTEGER;
  mem.values.set(storage.key, JSON.stringify(document));
  const record = storage.get('trip', mem);
  unchanged(mem, () => storage.save(record.data, mem, record), 'GROUP_INVALID_DATA');
});

test('the storage module loads as ordered classic scripts and reopens data in a fresh context', () => {
  const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm'), mem = memory();
  function context() {
    const result = vm.createContext({ structuredClone, localStorage: mem, inputJSON: JSON.stringify(group()) });
    for (const name of ['calculator', 'settlement', 'groups', 'group-settlement', 'group-import', 'group-storage']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', `${name}.js`), 'utf8'), result);
    return result;
  }
  vm.runInContext('GroupStorage.save(JSON.parse(inputJSON), undefined, null)', context());
  const fresh = context();
  assert.equal(vm.runInContext('GroupStorage.get("trip").revision', fresh), 1);
  assert.equal(vm.runInContext('GroupCalculations.summarize(GroupStorage.get("trip").data).outstandingCents', fresh), 5000);
  assert.equal(mem.writes.length, 1);
});

test('optional expense dates validate real calendar dates and preserve legacy records without dates', () => {
  const { mem, record } = fixture();
  assert.equal(storage.get('trip', mem).data.expenses[0].date, undefined);
  for (const date of ['2026-02-30', '2026-13-01', '2026-02-29', '0000-01-01', '', null, '12/02/2026', '2026-12-02T00:00:00.000Z']) {
    const data = structuredClone(record.data); data.expenses[0].date = date;
    unchanged(mem, () => storage.save(data, mem, record), 'GROUP_INVALID_DATA');
  }
  const data = structuredClone(record.data); data.expenses[0].date = '2028-02-29';
  storage.save(data, mem, record);
  assert.equal(storage.get('trip', mem).data.expenses[0].date, '2028-02-29');
});
