const { test } = require('node:test');
const assert = require('node:assert/strict');
const groups = require('../src/groups.js');

const A = 'group-member-alice', B = 'group-member-bob', C = 'group-member-cara', D = 'group-member-dan';
const completedAt = '2026-12-02T12:00:00.000Z', undoneAt = '2026-12-02T12:01:00.000Z';
function group() {
  return { id: 'group-trip', name: 'Trip', currency: 'USD', members: [
    { id: A, name: 'Alice', active: true }, { id: B, name: 'Bob', active: true },
    { id: C, name: 'Cara', active: true }, { id: D, name: 'Dan', active: true }
  ], expenses: [], reimbursements: [] };
}
function input(overrides = {}) {
  return { id: 'expense-one', title: 'Dinner', billCents: 6000, tipPercent: 0, mode: 'equal',
    participantIds: [A, B], payments: [{ memberId: A, cents: 6000 }], ...overrides };
}
function reimbursement(id, fromId, toId, cents, overrides = {}) {
  return { id, fromId, toId, cents, currency: 'USD', completedAt, undoneAt: null, ...overrides };
}
function balances(value) { return groups.summarize(value).members.map(member => member.balanceCents); }
function paidForBob() {
  const value = group();
  value.expenses.push(groups.calculateExpense(value, input({ billCents: 5000, participantIds: [B], payments: [{ memberId: A, cents: 5000 }] })));
  value.reimbursements.push(reimbursement('payment-one', B, A, 5000));
  return value;
}
function freeze(value) { Object.freeze(value); Object.values(value).forEach(child => { if (child && typeof child === 'object') freeze(child); }); return value; }
function assertClears(value) {
  const initial = new Map(groups.summarize(value).members.map(member => [member.memberId, member.balanceCents]));
  for (const transfer of groups.simplify(value)) {
    assert.ok(Number.isSafeInteger(transfer.cents) && transfer.cents > 0);
    assert.notEqual(transfer.fromId, transfer.toId);
    initial.set(transfer.fromId, initial.get(transfer.fromId) + transfer.cents);
    initial.set(transfer.toId, initial.get(transfer.toId) - transfer.cents);
  }
  assert.ok([...initial.values()].every(balance => balance === 0));
}

test('empty groups and groups with no expenses have no outstanding transfers', () => {
  const value = group(); value.members = [];
  assert.equal(groups.summarize(value).totalExpenseCents, 0);
  assert.deepEqual(groups.simplify(value), []);
  assert.deepEqual(balances(group()), [0, 0, 0, 0]);
});

test('expenses with different participant subsets and payers aggregate by stable member ID', () => {
  const value = group();
  value.expenses.push(groups.calculateExpense(value, input()));
  value.expenses.push(groups.calculateExpense(value, input({ id: 'expense-two', billCents: 4000, participantIds: [B, C], payments: [{ memberId: B, cents: 4000 }] })));
  assert.deepEqual(balances(value), [3000, -1000, -2000, 0]);
  assert.equal(groups.summarize(value).totalExpenseCents, 10000);
  assert.deepEqual(groups.simplify(value), [{ fromId: B, toId: A, cents: 1000 }, { fromId: C, toId: A, cents: 2000 }]);
  value.members[0].name = 'Same name'; value.members[1].name = 'Same name';
  value.members.reverse();
  const rows = new Map(groups.summarize(value).members.map(member => [member.memberId, member.balanceCents]));
  assert.equal(rows.get(A), 3000); assert.equal(rows.get(B), -1000);
  assertClears(value);
});

test('multiple payers may be completely separate from expense beneficiaries', () => {
  const value = group();
  value.expenses.push(groups.calculateExpense(value, input({ payments: [{ memberId: C, cents: 2000 }, { memberId: D, cents: 4000 }] })));
  assert.deepEqual(balances(value), [-3000, -3000, 2000, 4000]);
  assertClears(value);
});

test('equal and custom splits reuse cent rounding, tip allocation and zero shares', () => {
  const value = group();
  const equal = groups.calculateExpense(value, input({ billCents: 1, participantIds: [A, B, C], payments: [{ memberId: D, cents: 1 }] }));
  assert.deepEqual(equal.allocations.map(row => row.cents), [1, 0, 0]);
  const custom = groups.calculateExpense(value, input({ billCents: 1001, tipPercent: 15, mode: 'custom', participantIds: [A, B, C], percentages: [0, 33.33, 66.67], payments: [{ memberId: D, cents: 1151 }] }));
  assert.equal(custom.totalCents, 1151);
  assert.deepEqual(custom.allocations.map(row => row.cents), [0, 384, 767]);
});

test('item splits preserve the existing sample amounts and proportional tip', () => {
  const value = group();
  const expense = groups.calculateExpense(value, input({ mode: 'items', billCents: undefined, tipPercent: 15,
    participantIds: [A, B, C], items: [
      { cents: 2000, participantIds: [A] }, { cents: 2400, participantIds: [B, C] }, { cents: 600, participantIds: [A, B, C] }
    ], payments: [{ memberId: A, cents: 5750 }] }));
  assert.equal(expense.totalCents, 5750);
  assert.deepEqual(expense.allocations.map(row => row.cents), [2530, 1610, 1610]);
});

test('new expenses leave earlier reimbursements settled and recorded exactly once', () => {
  const value = paidForBob(), original = structuredClone(value.reimbursements);
  assert.deepEqual(balances(value), [0, 0, 0, 0]);
  value.expenses.push(groups.calculateExpense(value, input({ id: 'expense-two', billCents: 4000, participantIds: [B, C], payments: [{ memberId: B, cents: 4000 }] })));
  assert.deepEqual(balances(value), [0, 2000, -2000, 0]);
  assert.deepEqual(groups.simplify(value), [{ fromId: C, toId: B, cents: 2000 }]);
  assert.deepEqual(value.reimbursements, original);
});

test('correcting $50 to $40 preserves the completed $50 and previews a reversed $10 obligation', () => {
  const value = freeze(paidForBob()), before = structuredClone(value);
  const corrected = groups.calculateExpense(value, input({ billCents: 4000, participantIds: [B], payments: [{ memberId: A, cents: 4000 }] }), 'expense-one');
  const preview = groups.previewExpenseChange(value, 'expense-one', corrected);
  assert.deepEqual(preview.before.members.map(row => row.balanceCents), [0, 0, 0, 0]);
  assert.deepEqual(preview.after.members.map(row => row.balanceCents), [-1000, 1000, 0, 0]);
  assert.deepEqual(preview.suggestedTransfers, [{ fromId: A, toId: B, cents: 1000 }]);
  assert.deepEqual(preview.memberChanges.slice(0, 2), [
    { memberId: A, beforeCents: 0, afterCents: -1000, deltaCents: -1000 },
    { memberId: B, beforeCents: 0, afterCents: 1000, deltaCents: 1000 }
  ]);
  assert.deepEqual(preview.group.reimbursements, before.reimbursements);
  assert.deepEqual(value, before);
  assert.equal(preview.group.reimbursements[0].cents, 5000);
  assert.equal(preview.group.reimbursements[0].fromId, B);
});

test('removal preview voids the expense without deleting it or changing completed reimbursements', () => {
  const value = freeze(paidForBob());
  const preview = groups.previewExpenseChange(value, 'expense-one', null, undoneAt);
  assert.equal(preview.group.expenses.length, 1);
  assert.equal(preview.group.expenses[0].voidedAt, undoneAt);
  assert.equal(preview.after.totalExpenseCents, 0);
  assert.deepEqual(preview.suggestedTransfers, [{ fromId: A, toId: B, cents: 5000 }]);
  assert.deepEqual(preview.group.reimbursements, value.reimbursements);
  assert.equal(value.expenses[0].voidedAt, null);
  assert.throws(() => groups.previewExpenseChange(preview.group, 'expense-one'), /active expense/);
});

test('a correcting reimbursement is separate history, not an edited original payment', () => {
  const value = paidForBob();
  const expense = groups.calculateExpense(value, input({ billCents: 4000, participantIds: [B], payments: [{ memberId: A, cents: 4000 }] }), 'expense-one');
  const corrected = groups.previewExpenseChange(value, 'expense-one', expense).group;
  corrected.reimbursements.push(reimbursement('payment-two', A, B, 1000));
  const summary = groups.summarize(corrected);
  assert.equal(summary.totalExpenseCents, 4000);
  assert.equal(summary.completedReimbursementCents, 6000);
  assert.equal(summary.outstandingCents, 0);
  assert.deepEqual(groups.simplify(corrected), []);
  assert.equal(corrected.reimbursements[0].cents, 5000);
});

test('undo excludes only its reimbursement and leaves historical amounts and later expenses intact', () => {
  const value = paidForBob(); value.reimbursements[0].undoneAt = undoneAt;
  value.expenses.push(groups.calculateExpense(value, input({ id: 'expense-two', billCents: 4000, participantIds: [B, C], payments: [{ memberId: B, cents: 4000 }] })));
  freeze(value);
  assert.deepEqual(balances(value), [5000, -3000, -2000, 0]);
  assert.equal(groups.summarize(value).completedReimbursementCents, 0);
  assert.equal(value.reimbursements[0].completedAt, completedAt);
  assert.equal(value.reimbursements[0].cents, 5000);
  assertClears(value);
});

test('inactive members retain debts and receivables but cannot join new expenses in either role', () => {
  const value = group(); value.expenses.push(groups.calculateExpense(value, input()));
  value.members[0].active = false; value.members[1].active = false;
  assert.deepEqual(balances(value), [3000, -3000, 0, 0]);
  assert.deepEqual(groups.simplify(value), [{ fromId: B, toId: A, cents: 3000 }]);
  assert.throws(() => groups.calculateExpense(value, input({ id: 'new', participantIds: [B], payments: [{ memberId: C, cents: 6000 }] })), /active group members/);
  assert.throws(() => groups.calculateExpense(value, input({ id: 'new', participantIds: [C], payments: [{ memberId: A, cents: 6000 }] })), /active group members/);
  const corrected = groups.calculateExpense(value, input({ billCents: 4000, payments: [{ memberId: A, cents: 4000 }] }), 'expense-one');
  assert.deepEqual(groups.previewExpenseChange(value, 'expense-one', corrected).after.members.map(row => row.balanceCents), [2000, -2000, 0, 0]);
  value.members.splice(0, 1);
  assert.throws(() => groups.validate(value), /existing group members/);
});

test('correction previews cannot add inactive members to new financial roles', () => {
  const value = group(); value.expenses.push(groups.calculateExpense(value, input())); value.members[2].active = false;
  const replacement = structuredClone(value.expenses[0]); replacement.allocations[0].memberId = C;
  assert.throws(() => groups.previewExpenseChange(value, 'expense-one', replacement), /active group members/);
  replacement.allocations[0].memberId = A; replacement.payments[0].memberId = C;
  assert.throws(() => groups.previewExpenseChange(value, 'expense-one', replacement), /active group members/);
});

test('one accounting currency per group, including TWD, never applies a conversion', () => {
  for (const currency of ['USD', 'EUR', 'CAD', 'GBP', 'TWD']) {
    const value = group(); value.currency = currency;
    value.expenses.push(groups.calculateExpense(value, input({ billCents: 101, payments: [{ memberId: A, cents: 101 }] })));
    assert.deepEqual(balances(value), [50, -50, 0, 0]);
    assert.equal(groups.summarize(value).totalExpenseCents, 101);
    value.expenses[0].currency = 'XYZ'; assert.throws(() => groups.validate(value), /group currency/);
  }
  assert.throws(() => groups.calculateExpense(group(), input({ currency: 'EUR' })), /group currency/);
});

test('zero-value expenses and zero shares do not produce transfers', () => {
  const value = group();
  value.expenses.push(groups.calculateExpense(value, input({ billCents: 0, tipPercent: 15, payments: [{ memberId: C, cents: 0 }] })));
  assert.deepEqual(balances(value), [0, 0, 0, 0]);
  assert.deepEqual(groups.simplify(value), []);
});

test('invalid cents, unbalanced payments, percentages and item selections are rejected', () => {
  for (const amount of [-1, 0.1, NaN, Infinity, Number.MAX_SAFE_INTEGER, '100']) {
    assert.throws(() => groups.calculateExpense(group(), input({ billCents: amount })));
    assert.throws(() => groups.calculateExpense(group(), input({ payments: [{ memberId: A, cents: amount }] })));
  }
  for (const change of [
    { participantIds: [] }, { participantIds: [A, A] }, { participantIds: ['unknown'] },
    { payments: [] }, { payments: [{ memberId: A, cents: 5999 }] },
    { payments: [{ memberId: A, cents: 3000 }, { memberId: A, cents: 3000 }] },
    { mode: 'custom', percentages: [30, 60] }, { mode: 'custom', percentages: [100] },
    { mode: 'items', items: [] }, { mode: 'items', items: [{ cents: 6000, participantIds: [C] }] },
    { mode: 'items', items: [{ cents: 6000, participantIds: [A, A] }] },
    { tipPercent: NaN }, { tipPercent: -1 }, { mode: 'unsupported' }
  ]) assert.throws(() => groups.calculateExpense(group(), input(change)));
});

test('duplicate IDs and malformed historical references or payment states are rejected', () => {
  const changes = [
    g => { g.members[0].id = 'meal-participant-alice'; }, g => { g.members[1].id = A; },
    g => { g.members[0].active = undefined; }, g => { g.expenses.push(structuredClone(g.expenses[0])); },
    g => { g.expenses[0].allocations.push(structuredClone(g.expenses[0].allocations[0])); }, g => { g.expenses[0].payments[0].cents--; },
    g => { g.expenses[0].voidedAt = 'invalid'; },
    g => { g.reimbursements.push(structuredClone(g.reimbursements[0])); },
    g => { g.reimbursements[0].fromId = C + '-missing'; }, g => { g.reimbursements[0].toId = B; },
    g => { g.reimbursements[0].cents = 0; }, g => { g.reimbursements[0].cents = 1.5; },
    g => { g.reimbursements[0].currency = 'EUR'; }, g => { g.reimbursements[0].completedAt = null; },
    g => { g.reimbursements[0].undoneAt = 'invalid'; }
  ];
  for (const change of changes) { const value = paidForBob(); change(value); assert.throws(() => groups.validate(value)); }
});

test('group totals, reimbursement totals and residual balances respect amount limits', () => {
  const value = group();
  value.expenses.push(groups.calculateExpense(value, input({ billCents: groups.MAX_CENTS, participantIds: [B], payments: [{ memberId: A, cents: groups.MAX_CENTS }] })));
  assert.equal(groups.summarize(value).outstandingCents, groups.MAX_CENTS);
  assertClears(value);
  assert.throws(() => groups.calculateExpense(value, input({ id: 'too-much', billCents: 1, payments: [{ memberId: A, cents: 1 }] })), /limit/);
  value.reimbursements.push(reimbursement('too-large-balance', A, B, 1));
  assert.throws(() => groups.summarize(value), /limit/);
  const refunded = paidForBob();
  refunded.reimbursements.push(reimbursement('large', A, B, groups.MAX_CENTS));
  assert.throws(() => groups.validate(refunded), /limit/);
});

test('calculations and previews never mutate supplied objects or share mutable expense inputs', () => {
  const value = freeze(group()), data = freeze(input());
  const expense = groups.calculateExpense(value, data);
  expense.payments[0].cents = 1; expense.calculation.payments[0].cents = 2;
  assert.equal(data.payments[0].cents, 6000);
  assert.equal(value.expenses.length, 0);
  const paid = freeze(paidForBob());
  assertClears(paid);
  const preview = groups.previewExpenseChange(paid, 'expense-one', null, undoneAt);
  preview.group.reimbursements[0].cents = 1;
  assert.equal(paid.reimbursements[0].cents, 5000);
  assert.throws(() => groups.previewExpenseChange(paid, 'missing'), /active expense/);
  assert.throws(() => groups.previewExpenseChange(paid, 'expense-one', { ...paid.expenses[0], id: 'other' }), /retain/);
});

test('greedy consolidation clears debts without claiming the minimum transaction count', () => {
  const value = group();
  value.expenses.push(groups.calculateExpense(value, input({ billCents: 1000, mode: 'custom', participantIds: [A, B], percentages: [60, 40], payments: [{ memberId: C, cents: 400 }, { memberId: D, cents: 600 }] })));
  assert.equal(groups.simplify(value).length, 3);
  assertClears(value);
});

test('deterministic varied groups conserve cents after expenses, reimbursements and deactivation', () => {
  for (let run = 0; run < 60; run++) {
    const value = group(); value.currency = ['USD', 'EUR', 'CAD', 'GBP', 'TWD'][run % 5];
    for (let index = 0; index < 5; index++) {
      const ids = value.members.map(member => member.id), total = (run * 137 + index * 31) % 10001;
      const participantIds = index % 2 ? [ids[0], ids[2], ids[3]] : [ids[1], ids[2]];
      const part = Math.floor(total / 3);
      value.expenses.push(groups.calculateExpense(value, input({ id: `expense-${index}`, billCents: total, participantIds,
        payments: [{ memberId: ids[index % 4], cents: part }, { memberId: ids[(index + 1) % 4], cents: total - part }] })));
      const suggested = groups.simplify(value)[0];
      if (suggested && index % 2 === 0) value.reimbursements.push(reimbursement(`payment-${index}`, suggested.fromId, suggested.toId, suggested.cents, { currency: value.currency }));
      assertClears(value);
    }
    value.members[run % 4].active = false;
    assertClears(freeze(value));
    const summary = groups.summarize(value);
    assert.equal(summary.members.reduce((sum, member) => sum + member.balanceCents, 0), 0);
    assert.equal(summary.members.reduce((sum, member) => sum + member.paidCents, 0), summary.totalExpenseCents);
    assert.equal(summary.members.reduce((sum, member) => sum + member.shareCents, 0), summary.totalExpenseCents);
  }
});

test('group calculations also load as ordered classic scripts without Node or DOM globals', () => {
  const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
  const context = vm.createContext({ structuredClone });
  for (const name of ['calculator', 'groups']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', `${name}.js`), 'utf8'), context);
  context.exampleGroup = group(); context.exampleExpense = input();
  const result = vm.runInContext(`
    exampleGroup.expenses.push(GroupCalculations.calculateExpense(exampleGroup, exampleExpense));
    JSON.stringify(GroupCalculations.simplify(exampleGroup));
  `, context);
  assert.deepEqual(JSON.parse(result), [{ fromId: B, toId: A, cents: 3000 }]);
});
