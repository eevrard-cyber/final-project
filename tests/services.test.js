const { test } = require('node:test');
const assert = require('node:assert/strict');
const { settlePayments } = require('../src/calculator.js');
const storage = require('../src/storage.js');
const rates = require('../src/rates.js');
test('settlement clears every balance with multiple payers', () => {
  const shares = [3000, 2000, 1000, 4000];
  const paid = [5000, 0, 5000, 0];
  const balances = paid.map((value, i) => value - shares[i]);
  for (const transfer of settlePayments(shares, paid)) {
    balances[transfer.from] += transfer.cents;
    balances[transfer.to] -= transfer.cents;
  }
  assert.deepEqual(balances, [0, 0, 0, 0]);
  assert.deepEqual(settlePayments([0, 0], [0, 0]), []);
  assert.throws(() => settlePayments([500], [499]));
  assert.throws(() => settlePayments([500], [-500]));
});
test('history creates, updates, deletes, and protects malformed data', () => {
  let raw = null;
  const memory = { getItem: () => raw, setItem: (_, value) => { raw = value; } };
  const record = { id: 'one', data: { title: 'Dinner' } };
  storage.save(record, memory);
  storage.save({ ...record, data: { title: 'Updated' } }, memory);
  assert.equal(storage.read(memory).length, 1);
  assert.equal(storage.read(memory)[0].data.title, 'Updated');
  storage.remove('one', memory);
  assert.deepEqual(storage.read(memory), []);
  raw = '{broken';
  assert.throws(() => storage.save(record, memory));
  assert.equal(raw, '{broken');
  assert.throws(() => storage.save(record, { getItem: () => null, setItem: () => { throw new Error('Quota exceeded'); } }));
});
test('rate response validation and HTTP errors', async () => {
  const body = ['EUR', 'CAD', 'GBP', 'TWD'].map((quote, i) => ({ base: 'USD', date: '2026-12-01', quote, rate: [0.8, 1.4, 0.7, 32][i] }));
  assert.equal(rates.parse(body).rates.EUR, 1.25);
  assert.throws(() => rates.parse([{ ...body[0], rate: 0 }]));
  await assert.rejects(rates.fetchLatest(async () => ({ ok: false })));
  await assert.rejects(rates.fetchLatest(async () => { throw new Error('Offline'); }));
  assert.equal((await rates.fetchLatest(async () => ({ ok: true, json: async () => body }))).date, '2026-12-01');
});
