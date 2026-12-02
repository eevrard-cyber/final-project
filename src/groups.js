// Pure group accounting. No DOM, storage, ownership transfer, or single-meal locks.
// Expenses use allocations/payments of { memberId, cents }. Reimbursements are
// actual completed payments with completedAt and nullable undoneAt; pending
// suggestions never enter that collection. IDs belong to group members only.
const GroupCalculations = (() => {
  const calculator = typeof module !== 'undefined'
    ? require('./calculator.js') : { calculateSplit, calculateItemSplit, settlePayments, usdPerUnit };
  const MAX_CENTS = 1e12;
  const fail = message => { throw new Error(message); };
  const validId = id => typeof id === 'string' && id.trim().length > 0;
  const timestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
  function cents(value) {
    if (!Number.isSafeInteger(value) || value < 0 || value > MAX_CENTS) fail('Amounts must be non-negative integer cents within the group limit.');
    return value;
  }
  function sum(values) {
    const total = values.reduce((total, value) => total + cents(value), 0);
    if (!Number.isSafeInteger(total) || total > MAX_CENTS) fail('Group totals exceed the supported amount limit.');
    return total;
  }
  function uniqueRecords(records, label) {
    if (!Array.isArray(records) || records.some(record => !record || !validId(record.id)) || new Set(records.map(record => record.id)).size !== records.length) {
      fail(`${label} must have unique, non-empty IDs.`);
    }
  }
  function validateExpense(expense, group) {
    if (expense.currency !== group.currency) fail('Every expense must use the group currency.');
    if (typeof expense.title !== 'string' || expense.title.length > 100 ||
        !(expense.voidedAt === null || timestamp(expense.voidedAt))) fail('Invalid expense details.');
    cents(expense.totalCents);
    const memberIds = new Set(group.members.map(member => member.id));
    for (const rows of [expense.allocations, expense.payments]) {
      if (!Array.isArray(rows) || !rows.length || rows.length > group.members.length ||
          rows.some(row => !row || !memberIds.has(row.memberId)) || new Set(rows.map(row => row.memberId)).size !== rows.length) {
        fail('Expense allocations and payments must reference unique existing group members.');
      }
      if (sum(rows.map(row => row.cents)) !== expense.totalCents) fail('Expense shares and payer contributions must each equal its total.');
    }
  }
  function validate(group) {
    if (!group || !validId(group.id) || typeof group.name !== 'string' || !group.name.trim() || group.name.length > 100 ||
        !Object.hasOwn(calculator.usdPerUnit, group.currency)) fail('Enter valid group details and a supported accounting currency.');
    uniqueRecords(group.members, 'Members');
    if (group.members.length > 100 || group.members.some(member => !member.id.startsWith('group-member-') ||
        typeof member.name !== 'string' || !member.name.trim() || member.name.length > 60 || typeof member.active !== 'boolean')) {
      fail('Use at most 100 group members with separate group-member IDs, names, and active states.');
    }
    uniqueRecords(group.expenses, 'Expenses');
    group.expenses.forEach(expense => validateExpense(expense, group));
    uniqueRecords(group.reimbursements, 'Reimbursements');
    const memberIds = new Set(group.members.map(member => member.id));
    for (const payment of group.reimbursements) {
      if (payment.currency !== group.currency || !memberIds.has(payment.fromId) || !memberIds.has(payment.toId) ||
          payment.fromId === payment.toId || !timestamp(payment.completedAt) ||
          !(payment.undoneAt === null || timestamp(payment.undoneAt)) || cents(payment.cents) === 0) {
        fail('Completed reimbursements require distinct existing members, positive cents, the group currency, and valid timestamps.');
      }
    }
    sum(group.expenses.filter(expense => expense.voidedAt === null).map(expense => expense.totalCents));
    sum(group.reimbursements.filter(payment => payment.undoneAt === null).map(payment => payment.cents));
    return group;
  }
  function checkParticipants(ids, group, allowedInactive = new Set()) {
    if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length || ids.some(id => {
      const member = group.members.find(member => member.id === id);
      return !member || (!member.active && !allowedInactive.has(id));
    })) fail('Choose unique active group members; inactive members can only remain in their existing expense roles.');
  }
  // Existing inactive participants/payers may remain when correcting their expense.
  function checkExpenseMembers(expense, group, existing = null) {
    checkParticipants(expense.allocations.map(row => row.memberId), group, new Set(existing?.allocations.map(row => row.memberId)));
    checkParticipants(expense.payments.map(row => row.memberId), group, new Set(existing?.payments.map(row => row.memberId)));
  }
  function calculateExpense(group, input, existingExpenseId = null) {
    validate(group);
    if (!input || !validId(input.id) || typeof input.title !== 'string' || !['equal', 'custom', 'items'].includes(input.mode)) fail('Enter valid expense details and a split method.');
    if (input.currency !== undefined && input.currency !== group.currency) fail('Every expense must use the group currency.');
    const existing = existingExpenseId === null ? null : group.expenses.find(expense => expense.id === existingExpenseId && expense.voidedAt === null);
    if ((existingExpenseId !== null && (!existing || input.id !== existing.id)) ||
        (existingExpenseId === null && group.expenses.some(expense => expense.id === input.id))) fail('The expense ID is already used or its original expense is unavailable.');
    checkParticipants(input.participantIds, group, new Set(existing?.allocations.map(row => row.memberId)));
    if (!Array.isArray(input.payments)) fail('Enter payer contributions.');
    checkParticipants(input.payments.map(row => row?.memberId), group, new Set(existing?.payments.map(row => row.memberId)));
    input.payments.forEach(row => cents(row.cents));
    if ((input.mode === 'custom' && !Array.isArray(input.percentages)) ||
        !Number.isFinite(input.tipPercent) || input.tipPercent < 0) fail('Enter valid split percentages and tip.');
    const options = {
      bill: input.mode === 'items' ? 0 : cents(input.billCents) / 100,
      tipPercent: input.tipPercent, people: input.participantIds.length,
      source: group.currency, target: group.currency,
      percentages: input.mode === 'custom' ? input.percentages : null
    };
    let result;
    if (input.mode === 'items') {
      if (!Array.isArray(input.items) || !input.items.length) fail('Add at least one expense item.');
      // Validate the integer-cent subtotal before handing allocation to the calculator.
      sum(input.items.map(item => cents(item?.cents)));
      const items = input.items.map(item => {
        if (!Array.isArray(item.participantIds) || !item.participantIds.length || new Set(item.participantIds).size !== item.participantIds.length ||
            item.participantIds.some(id => !input.participantIds.includes(id))) fail('Each item must reference unique selected expense participants.');
        return { amount: item.cents / 100, people: item.participantIds.map(id => input.participantIds.indexOf(id) + 1) };
      });
      result = calculator.calculateItemSplit(options, items);
    } else result = calculator.calculateSplit(options);
    const expense = {
      id: input.id, title: input.title, currency: group.currency, totalCents: result.totalCents, voidedAt: null,
      allocations: input.participantIds.map((memberId, index) => ({ memberId, cents: result.shares[index] })),
      payments: structuredClone(input.payments),
      // Retain inputs for later editing; accounting reads the validated allocations.
      calculation: structuredClone(input)
    };
    validateExpense(expense, group);
    summarize({ ...group, expenses: existing ? group.expenses.map(row => row.id === existing.id ? expense : row) : [...group.expenses, expense] });
    return expense;
  }
  function summarize(group) {
    validate(group);
    const rows = group.members.map(member => ({ memberId: member.id, name: member.name, active: member.active,
      paidCents: 0, shareCents: 0, sentCents: 0, receivedCents: 0, balanceCents: 0 }));
    const byId = new Map(rows.map(row => [row.memberId, row]));
    const expenses = group.expenses.filter(expense => expense.voidedAt === null);
    const payments = group.reimbursements.filter(payment => payment.undoneAt === null);
    for (const expense of expenses) {
      for (const row of expense.allocations) byId.get(row.memberId).shareCents += row.cents;
      for (const row of expense.payments) byId.get(row.memberId).paidCents += row.cents;
    }
    for (const payment of payments) {
      byId.get(payment.fromId).sentCents += payment.cents;
      byId.get(payment.toId).receivedCents += payment.cents;
    }
    for (const row of rows) {
      row.balanceCents = row.paidCents - row.shareCents + row.sentCents - row.receivedCents;
      if (!Number.isSafeInteger(row.balanceCents) || Math.abs(row.balanceCents) > MAX_CENTS) fail('Member balances exceed the supported amount limit.');
    }
    if (rows.reduce((total, row) => total + row.balanceCents, 0) !== 0) fail('Group balances do not conserve cents.');
    const outstandingCents = sum(rows.map(row => Math.max(0, -row.balanceCents)));
    if (outstandingCents !== sum(rows.map(row => Math.max(0, row.balanceCents)))) fail('Group balances do not conserve cents.');
    return { totalExpenseCents: sum(expenses.map(expense => expense.totalCents)),
      completedReimbursementCents: sum(payments.map(payment => payment.cents)), outstandingCents, members: rows };
  }
  function simplify(group) {
    const { members } = summarize(group);
    // Reuse the existing greedy algorithm on residual net balances, including
    // inactive members. Suggestions are not historical payment records.
    return calculator.settlePayments(members.map(row => Math.max(-row.balanceCents, 0)), members.map(row => Math.max(row.balanceCents, 0)))
      .map(transfer => ({ fromId: members[transfer.from].memberId, toId: members[transfer.to].memberId, cents: transfer.cents }));
  }
  function previewExpenseChange(group, expenseId, replacement = null, now = new Date().toISOString()) {
    const before = summarize(group);
    const index = group.expenses.findIndex(expense => expense.id === expenseId && expense.voidedAt === null);
    if (index < 0) fail('Choose an existing active expense.');
    const next = structuredClone(group);
    if (replacement === null) {
      if (!timestamp(now)) fail('Enter a valid expense removal timestamp.');
      next.expenses[index].voidedAt = now;
    } else {
      if (replacement.id !== expenseId || replacement.voidedAt !== null) fail('A correction must retain the expense ID and active state.');
      validateExpense(replacement, group);
      checkExpenseMembers(replacement, group, group.expenses[index]);
      next.expenses[index] = structuredClone(replacement);
    }
    const after = summarize(next);
    return { group: next, before, after, suggestedTransfers: simplify(next),
      memberChanges: after.members.map((row, index) => ({ memberId: row.memberId,
        beforeCents: before.members[index].balanceCents, afterCents: row.balanceCents,
        deltaCents: row.balanceCents - before.members[index].balanceCents })) };
  }
  return { MAX_CENTS, validate, calculateExpense, summarize, simplify, previewExpenseChange };
})();
if (typeof module !== 'undefined') module.exports = GroupCalculations;
