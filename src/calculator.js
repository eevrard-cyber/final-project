// Fixed demonstration rates: USD per one unit of each currency.
const usdPerUnit = Object.freeze({ USD: 1, EUR: 1.08, CAD: 0.74, GBP: 1.27, TWD: 1 / 32 });

// Compensate only for floating-point noise at a half-cent boundary.
function roundCents(amount) {
  const scaled = amount * 100;
  return Math.round(scaled + Number.EPSILON * Math.max(1, Math.abs(scaled)) * 4);
}

function calculateSplit({ bill, tipPercent, people, source, target, percentages = null, rates = usdPerUnit }) {
  if (!Number.isFinite(bill) || bill < 0 || !Number.isFinite(tipPercent) || tipPercent < 0) {
    throw new Error("Enter a valid, non-negative bill and tip percentage.");
  }
  if (!Number.isInteger(people) || people < 1 || people > 100) {
    throw new Error("Enter a whole number of people between 1 and 100.");
  }
  if (!Object.hasOwn(usdPerUnit, source) || !Object.hasOwn(usdPerUnit, target)) {
    throw new Error("Select a supported currency.");
  }
  let weights = Array(people).fill(1 / people);
  if (percentages !== null) {
    if (percentages.length !== people || percentages.some(value => !Number.isFinite(value) || value < 0 || value > 100)) {
      throw new Error("Enter a percentage between 0 and 100 for every person.");
    }
    const sum = percentages.reduce((a, b) => a + b, 0);
    if (Math.abs(sum - 100) > 0.000001) throw new Error("Percentages must add up to 100%.");
    weights = percentages.map(value => value / sum);
  }
  if (![source, target].every(code => Number.isFinite(rates[code]) && rates[code] > 0)) {
    throw new Error("Exchange rates are unavailable for this currency.");
  }
  const rate = rates[source] / rates[target];
  const billCents = roundCents(bill * rate);
  const tipCents = roundCents(bill * tipPercent / 100 * rate);
  const totalCents = billCents + tipCents;
  if (!Number.isSafeInteger(totalCents) || totalCents > 1e12) {
    throw new Error("The total is too large. Please enter a smaller bill or tip.");
  }
  // Largest remainder allocation keeps the displayed shares equal to the total.
  const exact = weights.map(weight => totalCents * weight);
  const shares = exact.map(Math.floor);
  const order = exact.map((amount, index) => ({ index, remainder: amount - shares[index] }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  const remaining = totalCents - shares.reduce((a, b) => a + b, 0);
  for (let i = 0; i < remaining; i++) shares[order[i].index]++;
  // Allocate the bill within final shares; the remainder is tip, so every detail sums exactly.
  const exactBill = shares.map(share => totalCents ? billCents * share / totalCents : 0);
  const billShares = exactBill.map(Math.floor);
  const billOrder = exactBill.map((amount, index) => ({ index, remainder: amount - billShares[index] }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  const billRemainder = billCents - billShares.reduce((a, b) => a + b, 0);
  for (let i = 0; i < billRemainder; i++) billShares[billOrder[i].index]++;
  const tipShares = shares.map((share, i) => share - billShares[i]);
  return { billCents, tipCents, totalCents, shares, billShares, tipShares, rate };
}

function calculateItemSplit(options, items) {
  if (!Array.isArray(items) || !items.length) throw new Error("Add at least one meal item.");
  const people = options.people;
  if (!Number.isInteger(people) || people < 1 || people > 100) throw new Error("Enter 1–100 people.");
  const portions = Array(people).fill(0);
  let bill = 0;
  for (const item of items) {
    if (!Number.isFinite(item.amount) || item.amount < 0) throw new Error("Enter a valid item price.");
    if (!item.people.length || new Set(item.people).size !== item.people.length ||
        item.people.some(person => !Number.isInteger(person) || person < 1 || person > people)) {
      throw new Error("Choose at least one current person for every item. Uncheck removed people or restore the group size.");
    }
    bill += item.amount;
    item.people.forEach(person => { portions[person - 1] += item.amount / item.people.length; });
  }
  return calculateSplit({ ...options, bill, percentages: bill === 0 ? null : portions.map(value => value / bill * 100) });
}

// Settle in the original bill currency to avoid conversion-rounding discrepancies.
function settlePayments(shares, paid) {
  if (shares.length !== paid.length || [...shares, ...paid].some(n => !Number.isSafeInteger(n) || n < 0)) {
    throw new Error("Payments must be valid non-negative amounts in cents.");
  }
  const total = shares.reduce((a, b) => a + b, 0);
  const paidTotal = paid.reduce((a, b) => a + b, 0);
  if (paidTotal !== total) throw new Error("Payments must add up to the bill total including tip.");
  const balances = paid.map((value, index) => value - shares[index]);
  const debtors = balances.map((value, index) => ({ index, amount: -value })).filter(p => p.amount > 0);
  const creditors = balances.map((value, index) => ({ index, amount: value })).filter(p => p.amount > 0);
  const transfers = [];
  let i = 0, j = 0;
  while (i < debtors.length && j < creditors.length) {
    const amount = Math.min(debtors[i].amount, creditors[j].amount);
    transfers.push({ from: debtors[i].index, to: creditors[j].index, cents: amount });
    debtors[i].amount -= amount;
    creditors[j].amount -= amount;
    if (!debtors[i].amount) i++;
    if (!creditors[j].amount) j++;
  }
  return transfers;
}

if (typeof module !== "undefined") module.exports = { calculateSplit, calculateItemSplit, settlePayments, usdPerUnit };
