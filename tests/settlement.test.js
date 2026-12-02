const { test } = require('node:test');
const assert = require('node:assert/strict');
const tracker = require('../src/settlement.js');
const meal = () => ({ title: 'Dinner', bill: '50', currency: 'USD', tip: '15', count: '3', mode: 'custom', trackPayments: true,
  people: [{ name: 'Hank', paid: '57.50', percent: '44' }, { name: 'Emelie', paid: '0', percent: '28' }, { name: 'Alyssa', paid: '0', percent: '28' }], items: [] });
const t1 = '2026-12-02T12:00:00.000Z', t2 = '2026-12-02T12:01:00.000Z';

test('plan reuses net settlement amounts and separates meal participant identity', () => {
  const plan = tracker.create(meal());
  assert.deepEqual(plan.transfers.map(t => t.cents), [1610, 1610]);
  assert.equal(new Set(plan.transfers.map(t => t.id)).size, 2);
  assert.ok(plan.participants.every(p => p.id.startsWith('meal-participant-')));
  assert.equal(tracker.progress(plan).total, 3220);
  assert.equal(tracker.progress(plan).status, 'Not started');
  tracker.assertMatches(plan, meal());
});
test('completion and undo are immutable, idempotent and retain latest timestamps', () => {
  const plan = tracker.create(meal()), id = plan.transfers[0].id;
  const paid = tracker.update(plan, id, true, t1);
  assert.equal(plan.transfers[0].completedAt, null);
  assert.deepEqual(tracker.update(paid, id, true, t2), paid);
  assert.equal(tracker.progress(paid).completed, 1610);
  assert.equal(tracker.progress(paid).remaining, 1610);
  assert.equal(tracker.progress(paid).status, 'In progress');
  const undone = tracker.update(paid, id, false, t2);
  assert.equal(undone.transfers[0].completedAt, null);
  assert.equal(undone.transfers[0].lastCompletedAt, t1);
  assert.equal(undone.transfers[0].lastUndoneAt, t2);
  assert.deepEqual(tracker.update(undone, id, false, t1), undone);
  assert.throws(() => tracker.update(plan, 'missing', true));
});
test('participant statuses distinguish paying from receiving and full completion', () => {
  let plan = tracker.create(meal());
  plan = tracker.update(plan, plan.transfers[0].id, true);
  const [hank, emelie, alyssa] = tracker.progress(plan).participants;
  assert.equal(hank.paymentStatus, 'Nothing to pay'); assert.equal(hank.awaiting, 1610);
  assert.equal(emelie.paymentStatus, 'Paid'); assert.equal(emelie.receivingStatus, 'Nothing to receive');
  assert.equal(alyssa.paymentStatus, 'Unpaid');
  plan = tracker.update(plan, plan.transfers[1].id, true);
  assert.equal(tracker.progress(plan).status, 'Settled');
  assert.equal(tracker.progress(plan).participants[0].receivingStatus, 'Fully received');
});
test('nonfinancial changes and equivalent numeric strings preserve a plan', () => {
  const data = meal(), plan = tracker.create(data);
  data.title = 'New name'; data.people[1].name = 'Hank'; data.bill = '50.00';
  data.selectedCurrency = 'TWD'; data.rateState = { rates: { USD: 1, TWD: 0.1 } };
  assert.equal(tracker.assertMatches(plan, data), plan);
  data.people[1].percent = '27';
  assert.throws(() => tracker.assertMatches(plan, data));
});
test('invalid restaurant payments are unavailable rather than falsely settled', () => {
  for (const value of ['', '-1', '1.001', '57', 'Infinity']) {
    const data = meal(); data.people[0].paid = value;
    assert.throws(() => tracker.create(data));
  }
  const data = meal(); data.trackPayments = false;
  assert.throws(() => tracker.create(data));
});
test('valid zero transfers differ from incomplete settlement', () => {
  const data = meal(); data.people.forEach(p => { p.paid = '0'; }); data.bill = '0';
  const plan = tracker.create(data);
  assert.equal(tracker.progress(plan).status, 'No reimbursements needed');
  assert.ok(tracker.progress(plan).participants.every(p => p.paymentStatus === 'Nothing to pay'));
});
test('one-cent and multi-payer plans conserve balances in every currency', () => {
  for (const currency of ['USD', 'EUR', 'CAD', 'GBP', 'TWD']) {
    const data = meal(); Object.assign(data, { currency, bill: '0.02', tip: '0', mode: 'equal' });
    data.people.forEach((p, i) => { p.paid = i === 2 ? '0.02' : '0'; });
    const plan = tracker.create(data);
    assert.deepEqual(plan.transfers.map(t => t.cents), [1, 1]);
    tracker.assertMatches(plan, data);
  }
});
test('malformed or financially altered saved plans cannot be accepted', () => {
  const plan = tracker.create(meal());
  const corruptions = [
    p => { p.version = 2; }, p => { p.transfers[1].id = p.transfers[0].id; },
    p => { p.transfers[0].fromId = 'unknown'; }, p => { p.transfers[0].cents = -1; },
    p => { p.transfers[0].completedAt = 'yesterday'; }, p => { p.transfers[0].cents += 1; },
    p => { p.participants[1].id = p.participants[0].id; }
  ];
  for (const corrupt of corruptions) { const next = structuredClone(plan); corrupt(next); assert.throws(() => tracker.assertMatches(next, meal())); }
});

test('a participant with several outgoing transfers stays Unpaid until all are complete', () => {
  const data = meal(); Object.assign(data, { bill: '10', tip: '0', count: '4' });
  data.people = [
    { name: 'A', percent: '60', paid: '0' }, { name: 'B', percent: '40', paid: '0' },
    { name: 'C', percent: '0', paid: '4' }, { name: 'D', percent: '0', paid: '6' }
  ];
  let plan = tracker.create(data);
  assert.equal(plan.transfers.length, 3);
  plan = tracker.update(plan, plan.transfers[0].id, true);
  assert.equal(tracker.progress(plan).participants[0].paymentStatus, 'Unpaid');
  assert.equal(tracker.progress(plan).participants[0].remaining, 200);
  assert.equal(tracker.progress(plan).participants[2].receivingStatus, 'Fully received');
  plan = tracker.update(plan, plan.transfers[1].id, true);
  assert.equal(tracker.progress(plan).participants[0].paymentStatus, 'Paid');
  assert.equal(tracker.progress(plan).participants[3].awaiting, 400);
});
