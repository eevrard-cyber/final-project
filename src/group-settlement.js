// Revision-bound suggestions and immutable actual payments; no DOM or storage.
const GroupSettlement = (() => {
  const calculations = typeof module !== 'undefined' ? require('./groups.js') : GroupCalculations;
  const timestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
  const planId = (id, revision) => JSON.stringify([id, revision]);
  const transferId = (id, revision, fromId, toId, cents) => JSON.stringify([id, revision, fromId, toId, cents]);
  function fail(code, message) { const error = new Error(message); error.code = code; throw error; }
  function validateReferences(group, savedRevision = null) {
    const seen = new Set();
    for (const payment of group.reimbursements) {
      if (!['planId', 'planRevision', 'transferId'].some(key => Object.hasOwn(payment, key))) continue;
      if (!Number.isSafeInteger(payment.planRevision) || payment.planRevision < 1 ||
          (savedRevision !== null && payment.planRevision >= savedRevision) ||
          payment.planId !== planId(group.id, payment.planRevision) ||
          payment.transferId !== transferId(group.id, payment.planRevision, payment.fromId, payment.toId, payment.cents)) {
        fail('GROUP_INVALID_PAYMENT_REFERENCE', 'A reimbursement has an invalid source settlement plan.');
      }
      if (seen.has(payment.transferId)) fail('GROUP_ALREADY_PAID', 'This suggested transfer has already been recorded.');
      seen.add(payment.transferId);
    }
  }
  function create(record) {
    if (!record || record.id !== record.data?.id || !Number.isSafeInteger(record.revision) || record.revision < 1) {
      fail('STALE_GROUP_PLAN', 'Reload the saved group before using its settlement plan.');
    }
    calculations.summarize(record.data); validateReferences(record.data, record.revision);
    return { id: planId(record.id, record.revision), groupId: record.id, revision: record.revision,
      currency: record.data.currency, basis: JSON.stringify(record.data),
      transfers: calculations.simplify(record.data).map(transfer => ({ ...transfer,
        id: transferId(record.id, record.revision, transfer.fromId, transfer.toId, transfer.cents) })) };
  }
  function isCurrent(record, plan) {
    if (!plan || !record) return false;
    const expected = create(record);
    return plan.id === expected.id && plan.groupId === expected.groupId && plan.revision === expected.revision &&
      plan.currency === expected.currency && plan.basis === expected.basis && JSON.stringify(plan.transfers) === JSON.stringify(expected.transfers);
  }
  function complete(record, plan, id, makeId = () => `group-reimbursement-${crypto.randomUUID()}`, now = new Date().toISOString()) {
    if (record?.data.reimbursements.some(payment => payment.transferId === id)) {
      fail('GROUP_ALREADY_PAID', 'This suggested transfer has already been recorded.');
    }
    if (!isCurrent(record, plan)) fail('STALE_GROUP_PLAN', 'This settlement plan is superseded. Reload the group before recording payment.');
    const transfer = plan.transfers.find(transfer => transfer.id === id);
    if (!transfer) fail('STALE_GROUP_PLAN', 'This transfer does not belong to the current settlement plan.');
    if (!timestamp(now)) fail('GROUP_INVALID_PAYMENT', 'Enter a valid completion timestamp.');
    const next = structuredClone(record.data);
    next.reimbursements.push({ id: makeId(), fromId: transfer.fromId, toId: transfer.toId, cents: transfer.cents,
      currency: record.data.currency, completedAt: now, undoneAt: null, planId: plan.id, planRevision: plan.revision, transferId: id });
    calculations.summarize(next); validateReferences(next);
    return next;
  }
  function undo(record, id, now = new Date().toISOString()) {
    create(record);
    const next = structuredClone(record.data), payment = next.reimbursements.find(payment => payment.id === id);
    if (!payment) fail('GROUP_INVALID_PAYMENT', 'Choose a recorded reimbursement.');
    if (payment.undoneAt !== null) fail('GROUP_ALREADY_UNDONE', 'This reimbursement has already been undone.');
    if (!timestamp(now)) fail('GROUP_INVALID_PAYMENT', 'Enter a valid undo timestamp.');
    payment.undoneAt = now;
    calculations.summarize(next);
    return next;
  }
  return { create, isCurrent, complete, undo, validateReferences };
})();
if (typeof module !== 'undefined') module.exports = GroupSettlement;
