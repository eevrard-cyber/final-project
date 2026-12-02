// Single-meal reimbursement plans. These IDs are NOT group member identities.
const SettlementTracker = (() => {
  const calculator = typeof module !== 'undefined' ? require('./calculator.js') : { calculateSplit, calculateItemSplit, settlePayments, usdPerUnit };
  const fail = () => { throw new Error('Reimbursement records are inconsistent. Stored data has not been changed. Reopen the saved meal.'); };
  const timestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
  const numeric = value => value === '' || value == null ? null : Number(value);
  function signature(data) {
    return JSON.stringify({
      currency: data.currency, count: numeric(data.count), mode: data.mode,
      bill: data.mode === 'items' ? null : numeric(data.bill), tip: numeric(data.tip),
      trackPayments: Boolean(data.trackPayments),
      people: data.people.map(person => ({ paid: numeric(person.paid), percent: data.mode === 'custom' ? numeric(person.percent) : null })),
      items: data.mode === 'items' ? data.items.map(item => ({ amount: numeric(item.amount), people: item.peopleText.split(',').filter(value => value.trim()).map(Number).sort((a, b) => a - b) })) : []
    });
  }
  function preview(data) {
    if (!data.trackPayments) throw new Error('Enable “Work out who owes whom” and enter restaurant payments to track reimbursements.');
    const count = Number(data.count);
    if (!Array.isArray(data.people) || data.people.length !== count || !['equal', 'custom', 'items'].includes(data.mode)) fail();
    const amount = value => {
      const number = numeric(value);
      if (number === null || !Number.isFinite(number) || number < 0 || Math.abs(number * 100 - Math.round(number * 100)) > 0.000001) throw new Error('Enter valid restaurant payments and prices with at most two decimal places.');
      return number;
    };
    const options = {
      bill: data.mode === 'items' ? 0 : amount(data.bill), tipPercent: numeric(data.tip), people: count,
      source: data.currency, target: data.currency,
      percentages: data.mode === 'custom' ? data.people.map(person => numeric(person.percent) ?? NaN) : null
    };
    if (options.tipPercent === null) throw new Error('Complete the tip percentage.');
    const result = data.mode === 'items'
      ? calculator.calculateItemSplit(options, data.items.map(item => ({ amount: amount(item.amount), people: item.peopleText.split(',').filter(value => value.trim()).map(Number) })))
      : calculator.calculateSplit(options);
    return calculator.settlePayments(result.shares, data.people.map(person => Math.round(amount(person.paid) * 100)));
  }
  function validate(plan) {
    if (!plan || plan.version !== 1 || typeof plan.planId !== 'string' || !plan.planId || !timestamp(plan.createdAt) ||
        typeof plan.financialSignature !== 'string' || !Object.hasOwn(calculator.usdPerUnit, plan.currency) ||
        !Array.isArray(plan.participants) || plan.participants.length < 1 || plan.participants.length > 100 ||
        !Array.isArray(plan.transfers) || plan.transfers.length > 99) fail();
    const ids = plan.participants.map(person => person?.id);
    if (ids.some(id => typeof id !== 'string' || !id.startsWith('meal-participant-')) || new Set(ids).size !== ids.length) fail();
    const transferIds = new Set(), pairs = new Set();
    let total = 0;
    for (const transfer of plan.transfers) {
      if (!transfer || typeof transfer.id !== 'string' || !transfer.id || transferIds.has(transfer.id) ||
          !ids.includes(transfer.fromId) || !ids.includes(transfer.toId) || transfer.fromId === transfer.toId ||
          !Number.isSafeInteger(transfer.cents) || transfer.cents <= 0 ||
          ![transfer.completedAt, transfer.lastCompletedAt, transfer.lastUndoneAt].every(value => value === null || timestamp(value)) ||
          (transfer.completedAt !== null && transfer.lastCompletedAt !== transfer.completedAt)) fail();
      const pair = JSON.stringify([transfer.fromId, transfer.toId]);
      if (pairs.has(pair)) fail();
      pairs.add(pair); transferIds.add(transfer.id); total += transfer.cents;
    }
    if (!Number.isSafeInteger(total) || total > 1e12) fail();
    return plan;
  }
  function assertMatches(plan, data) {
    validate(plan);
    if (plan.currency !== data.currency || plan.participants.length !== data.people.length || plan.financialSignature !== signature(data)) fail();
    const expected = preview(data).map(t => JSON.stringify([plan.participants[t.from].id, plan.participants[t.to].id, t.cents])).sort();
    const actual = plan.transfers.map(t => JSON.stringify([t.fromId, t.toId, t.cents])).sort();
    if (JSON.stringify(expected) !== JSON.stringify(actual)) fail();
    return plan;
  }
  function create(data, makeId = () => crypto.randomUUID(), now = new Date().toISOString()) {
    const suggested = preview(data);
    const participants = data.people.map(() => ({ id: `meal-participant-${makeId()}` }));
    return validate({ version: 1, planId: makeId(), createdAt: now, financialSignature: signature(data), currency: data.currency, participants,
      transfers: suggested.map(t => ({ id: makeId(), fromId: participants[t.from].id, toId: participants[t.to].id, cents: t.cents,
        completedAt: null, lastCompletedAt: null, lastUndoneAt: null })) });
  }
  function hasCompleted(plan) { return Boolean(plan?.transfers.some(t => t.completedAt !== null)); }
  function update(plan, id, paid, now = new Date().toISOString()) {
    validate(plan);
    if (typeof paid !== 'boolean' || !timestamp(now)) fail();
    const next = structuredClone(plan), transfer = next.transfers.find(t => t.id === id);
    if (!transfer) fail();
    if ((transfer.completedAt !== null) === paid) return next;
    if (paid) { transfer.completedAt = now; transfer.lastCompletedAt = now; }
    else { transfer.completedAt = null; transfer.lastUndoneAt = now; }
    return next;
  }
  function progress(plan) {
    validate(plan);
    const total = plan.transfers.reduce((sum, t) => sum + t.cents, 0);
    const completed = plan.transfers.filter(t => t.completedAt !== null).reduce((sum, t) => sum + t.cents, 0);
    return { total, completed, remaining: total - completed,
      status: !plan.transfers.length ? 'No reimbursements needed' : completed === 0 ? 'Not started' : completed === total ? 'Settled' : 'In progress',
      participants: plan.participants.map(person => {
        const outgoing = plan.transfers.filter(t => t.fromId === person.id), incoming = plan.transfers.filter(t => t.toId === person.id);
        const remaining = outgoing.filter(t => t.completedAt === null).reduce((sum, t) => sum + t.cents, 0);
        const awaiting = incoming.filter(t => t.completedAt === null).reduce((sum, t) => sum + t.cents, 0);
        return { id: person.id, remaining, awaiting, paymentStatus: !outgoing.length ? 'Nothing to pay' : remaining ? 'Unpaid' : 'Paid',
          receivingStatus: !incoming.length ? 'Nothing to receive' : awaiting ? 'Awaiting' : 'Fully received' };
      }) };
  }
  return { signature, preview, validate, assertMatches, create, hasCompleted, update, progress };
})();
if (typeof module !== 'undefined') module.exports = SettlementTracker;
