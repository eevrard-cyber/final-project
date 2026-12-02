const { test } = require('node:test');
const assert = require('node:assert/strict');
const { calculateSplit } = require('../src/calculator.js');
const base = { bill: 100, tipPercent: 15, people: 2, source: 'USD', target: 'USD' };

test('bill, tip and equal shares', () => {
  const result = calculateSplit(base);
  assert.equal(result.billCents, 10000);
  assert.equal(result.tipCents, 1500);
  assert.equal(result.totalCents, 11500);
  assert.deepEqual(result.shares, [5750, 5750]);
});
test('custom shares include tip and allow zero shares', () => {
  assert.deepEqual(calculateSplit({ ...base, percentages: [60, 40] }).shares, [6900, 4600]);
  assert.deepEqual(calculateSplit({ ...base, percentages: [0, 100] }).shares, [0, 11500]);
});
test('conversion works in both directions and between non-USD currencies', () => {
  assert.equal(calculateSplit({ ...base, bill: 108, tipPercent: 0, target: 'EUR' }).totalCents, 10000);
  assert.equal(calculateSplit({ ...base, tipPercent: 0, source: 'EUR' }).totalCents, 10800);
  assert.equal(calculateSplit({ ...base, bill: 74, tipPercent: 0, source: 'EUR', target: 'CAD' }).totalCents, 10800);
});
test('rounding distributes cents and keeps zero shares at zero', () => {
  assert.deepEqual(calculateSplit({ ...base, bill: 10, tipPercent: 0, people: 3 }).shares, [334, 333, 333]);
  assert.deepEqual(calculateSplit({ ...base, bill: 0.01, tipPercent: 0, people: 3, percentages: [0, 50, 50] }).shares, [0, 1, 0]);
  assert.deepEqual(calculateSplit({ ...base, bill: 0 }).shares, [0, 0]);
});
test('invalid inputs cannot produce a result', () => {
  for (const invalid of [
    { bill: -1 }, { bill: NaN }, { bill: Infinity }, { bill: 1e20 },
    { tipPercent: -1 }, { tipPercent: Infinity }, { people: 0 },
    { people: 2.5 }, { people: 101 }, { source: 'XYZ' }, { target: 'toString' },
    { percentages: [20, 20] }, { percentages: [100] },
    { percentages: [-10, 110] }, { percentages: [NaN, 100] }
  ]) assert.throws(() => calculateSplit({ ...base, ...invalid }));
});
test('cent conservation across currencies and group sizes', () => {
  for (const source of ['USD', 'EUR', 'CAD', 'GBP']) {
    for (const target of ['USD', 'EUR', 'CAD', 'GBP']) {
      for (let people = 1; people <= 100; people++) {
        const result = calculateSplit({ ...base, bill: 37.19, tipPercent: 17, source, target, people });
        assert.equal(result.shares.reduce((a, b) => a + b, 0), result.totalCents);
        assert.equal(result.billCents + result.tipCents, result.totalCents);
        assert.ok(result.shares.every(Number.isSafeInteger));
        assert.ok(Math.max(...result.shares) - Math.min(...result.shares) <= 1);
      }
    }
  }
});

const { calculateItemSplit } = require('../src/calculator.js');
test('item split allocates shared meals and proportional tip', () => {
  const result = calculateItemSplit(base, [
    { amount: 20, people: [1] }, { amount: 10, people: [1, 2] }
  ]);
  assert.deepEqual(result.shares, [2875, 575]);
  assert.equal(result.totalCents, 3450);
});
test('item split rejects missing, duplicate and out of range diners', () => {
  assert.throws(() => calculateItemSplit(base, []));
  for (const people of [[], [1, 1], [0], [3], [NaN]]) {
    assert.throws(() => calculateItemSplit(base, [{ amount: 10, people }]));
  }
});

test('TWD round-trip and per-person details conserve bill, tip and total', () => {
  assert.equal(calculateSplit({ ...base, bill: 32, tipPercent: 0, source: 'TWD' }).totalCents, 100);
  assert.equal(calculateSplit({ ...base, bill: 1, tipPercent: 0, target: 'TWD' }).totalCents, 3200);
  for (let people = 1; people <= 100; people++) {
    for (const tipPercent of [0, 0.01, 15, 100]) {
      const result = calculateSplit({ ...base, bill: 7.13, people, tipPercent, target: 'TWD' });
      assert.equal(result.billShares.reduce((a, b) => a + b, 0), result.billCents);
      assert.equal(result.tipShares.reduce((a, b) => a + b, 0), result.tipCents);
      result.shares.forEach((share, i) => {
        assert.equal(result.billShares[i] + result.tipShares[i], share);
        assert.ok(result.tipShares[i] >= 0);
      });
    }
  }
});

test('half-cent tip boundaries round up without rounding nearby values up', () => {
  for (const [bill, tipPercent, expected] of [[2.26, 75, 170], [2.3, 85, 196], [2.3, 95, 219], [2.26, 74.99, 169]]) {
    assert.equal(calculateSplit({ ...base, bill, tipPercent }).tipCents, expected);
  }
  for (let cents = 1; cents <= 1000; cents++) {
    for (let tip = 1; tip <= 100; tip++) {
      assert.equal(calculateSplit({ ...base, bill: cents / 100, tipPercent: tip }).tipCents, Math.floor((cents * tip + 50) / 100));
    }
  }
});
