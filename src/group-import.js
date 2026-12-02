// Pure adapter: source validation/calculation delegates to the existing engines.
const GroupMealImport = (() => {
  const calc = typeof module !== 'undefined' ? require('./calculator.js') : { calculateSplit, calculateItemSplit };
  const tracker = typeof module !== 'undefined' ? require('./settlement.js') : SettlementTracker;
  const groups = typeof module !== 'undefined' ? require('./groups.js') : GroupCalculations;
  const fail = message => { const error = new Error(message); error.code = 'MEAL_IMPORT_INVALID'; throw error; };
  const timestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
  function inspect(meal) {
    try {
      if (!meal || typeof meal.id !== 'string' || !meal.id || meal.draft || !timestamp(meal.updatedAt) ||
          typeof meal.data?.title !== 'string' || meal.currency !== meal.data.currency || !Array.isArray(meal.data.people) ||
          meal.data.people.some(person => !person || typeof person.name !== 'string') || !Array.isArray(meal.data.items)) fail('Select a saved, calculated meal with complete payment details.');
      const data = meal.data;
      // The checkbox controls the source UI, not whether the stored numbers balance.
      tracker.preview({ ...data, trackPayments: true });
      if (meal.settlement) tracker.assertMatches(meal.settlement, data);
      const options = { bill: Number(data.bill), tipPercent: Number(data.tip), people: Number(data.count), source: data.currency, target: data.currency,
        percentages: data.mode === 'custom' ? data.people.map(person => Number(person.percent)) : null };
      const result = data.mode === 'items' ? calc.calculateItemSplit(options, data.items.map(item => ({ amount: Number(item.amount), people: item.peopleText.split(',').filter(value => value.trim()).map(Number) }))) : calc.calculateSplit(options);
      if (!Number.isSafeInteger(meal.total) || meal.total !== result.totalCents) fail('The saved meal total does not match its calculated allocations.');
      return { result, participants: data.people.map((person, index) => ({
        id: meal.settlement?.participants[index].id ?? `meal-participant-${JSON.stringify([meal.id, index])}`,
        name: `${person.name.trim() || `Person ${index + 1}`} (Person ${index + 1})`,
        shareCents: result.shares[index], paidCents: Math.round(Number(person.paid) * 100)
      })), completed: meal.settlement?.transfers.filter(transfer => transfer.completedAt !== null) ?? [] };
    } catch (error) { fail(`Cannot import this meal: ${error.message}`); }
  }
  function mapped(meal, group, mapping, activeOnly) {
    const info = inspect(meal);
    if (meal.currency !== group.currency) fail('The meal currency must match the group accounting currency.');
    if (!Array.isArray(mapping) || mapping.length !== info.participants.length ||
        new Set(mapping.map(row => row?.participantId)).size !== mapping.length || new Set(mapping.map(row => row?.memberId)).size !== mapping.length ||
        mapping.some(row => !row || !info.participants.some(person => person.id === row.participantId) ||
          !group.members.some(member => member.id === row.memberId && (!activeOnly || member.active)))) {
      fail('Explicitly map every meal participant to a different existing active group member.');
    }
    const byId = new Map(mapping.map(row => [row.participantId, row.memberId]));
    return { info, byId, allocations: info.participants.map(person => ({ memberId: byId.get(person.id), cents: person.shareCents })),
      payments: info.participants.map(person => ({ memberId: byId.get(person.id), cents: person.paidCents })) };
  }
  function preview(record, meal, mapping, makeId = () => crypto.randomUUID(), now = new Date().toISOString()) {
    groups.summarize(record.data);
    if (!timestamp(now)) fail('Invalid import timestamp.');
    const { info, byId, allocations, payments } = mapped(meal, record.data, mapping, true);
    const expenseId = `group-expense-${makeId()}`;
    const source = { kind: 'single-meal', mealId: meal.id, mealPlanId: meal.settlement?.planId ?? null,
      importedAt: now, mapping: structuredClone(mapping), snapshot: structuredClone(meal) };
    const expense = { id: expenseId, title: meal.data.title.trim() || 'Shared meal', currency: meal.currency,
      totalCents: info.result.totalCents, voidedAt: null, source };
    expense.allocations = allocations; expense.payments = payments;
    const reimbursements = info.completed.map(transfer => ({ id: `group-reimbursement-${makeId()}`, fromId: byId.get(transfer.fromId),
      toId: byId.get(transfer.toId), cents: transfer.cents, currency: meal.currency, completedAt: transfer.completedAt, undoneAt: null,
      source: { kind: 'single-meal', mealId: meal.id, mealPlanId: source.mealPlanId, transferId: transfer.id, expenseId } }));
    const next = { ...record.data, expenses: [...record.data.expenses, expense], reimbursements: [...record.data.reimbursements, ...reimbursements] };
    groups.summarize(next);
    return { groupId: record.id, groupRevision: record.revision, expense, reimbursements,
      sourceFingerprint: JSON.stringify(meal), mapping: structuredClone(mapping), participants: info.participants,
      completedCount: info.completed.length, unpaidCount: (meal.settlement?.transfers.length ?? 0) - info.completed.length };
  }
  function validateSources(group) {
    const claimed = new Set(), paymentSources = new Set();
    for (const expense of group.expenses) {
      if (!Object.hasOwn(expense, 'source')) continue;
      const source = expense.source;
      if (!source || source.kind !== 'single-meal' || source.mealId !== source.snapshot?.id || !timestamp(source.importedAt) ||
          source.mealPlanId !== (source.snapshot.settlement?.planId ?? null) || claimed.has(source.mealId)) fail('Invalid or duplicate imported meal provenance.');
      claimed.add(source.mealId);
      const { info, byId } = mapped(source.snapshot, group, source.mapping, false);
      const actual = group.reimbursements.filter(payment => payment.source?.expenseId === expense.id);
      if (actual.length !== info.completed.length) fail('Imported reimbursement history is incomplete or duplicated.');
      for (const payment of actual) {
        const origin = payment.source, original = info.completed.find(transfer => transfer.id === origin.transferId);
        const key = JSON.stringify([source.mealId, source.mealPlanId, origin.transferId]);
        if (origin.kind !== 'single-meal' || origin.mealId !== source.mealId || origin.mealPlanId !== source.mealPlanId || !original ||
            payment.fromId !== byId.get(original.fromId) || payment.toId !== byId.get(original.toId) || payment.cents !== original.cents ||
            payment.currency !== source.snapshot.currency || payment.completedAt !== original.completedAt || paymentSources.has(key)) fail('Invalid or duplicate imported reimbursement.');
        paymentSources.add(key);
      }
    }
    if (group.reimbursements.some(payment => Object.hasOwn(payment, 'source') &&
        !group.expenses.some(expense => expense.source && expense.id === payment.source?.expenseId))) fail('Imported reimbursement has no source expense.');
  }
  function validateNewSources(existing, next) {
    for (const expense of next.expenses.filter(expense => expense.source)) {
      const previous = existing?.expenses.find(item => item.id === expense.id);
      if (previous?.source) {
        if (JSON.stringify(previous.source) !== JSON.stringify(expense.source)) fail('Imported source identity and snapshot must remain unchanged.');
      } else {
        const expected = mapped(expense.source.snapshot, next, expense.source.mapping, true);
        if (expense.totalCents !== expected.info.result.totalCents || JSON.stringify(expense.allocations) !== JSON.stringify(expected.allocations) ||
            JSON.stringify(expense.payments) !== JSON.stringify(expected.payments) || expense.voidedAt !== null) fail('A new imported expense must match its source snapshot.');
      }
    }
    if (existing?.expenses.some(expense => expense.source && !next.expenses.find(item => item.id === expense.id)?.source)) fail('Imported meal ownership cannot be removed.');
  }
  return { inspect, preview, validateSources, validateNewSources };
})();
if (typeof module !== 'undefined') module.exports = GroupMealImport;
