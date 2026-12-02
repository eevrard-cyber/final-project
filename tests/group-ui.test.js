const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const root = path.join(__dirname, '..'), groupKey = 'split-the-cost.groups.v1', mealKey = 'split-the-cost.meals.v1';
function importPage({ paid = true, currency = 'USD' } = {}) {
  const p = page();
  p.$('#demo-meal').click(); p.$('#save-meal').click();
  if (paid) p.$('[data-transfer-id]').click();
  p.create('Import destination', currency);
  ['Hank', 'Emelie', 'Alyssa'].forEach(p.member);
  p.$('#group-import-load').click();
  const meal = JSON.parse(p.window.localStorage.getItem(mealKey))[0];
  p.$('#group-import-meal').value = meal.id;
  p.$('#group-import-meal').dispatchEvent(new p.window.Event('change'));
  p.map = () => [...p.window.document.querySelectorAll('[data-import-participant]')].forEach((field, i) => {
    field.value = p.saved()[0].data.members[i].id; field.dispatchEvent(new p.window.Event('change'));
  });
  p.confirmImport = () => { p.$('#group-import-agree').click(); p.$('#group-import-confirm').click(); };
  return p;
}

test('import requires explicit mappings even with matching names, preview and ownership confirmation', () => {
  const p = importPage(), { $, window } = p;
  const before = window.localStorage.getItem(mealKey);
  assert.equal([...window.document.querySelectorAll('[data-import-participant]')].length, 3);
  assert.ok([...window.document.querySelectorAll('[data-import-participant]')].every(field => field.value === ''));
  $('#group-import-preview').click(); assert.match($('#group-import-status').textContent, /Explicitly map/);
  p.map(); $('#group-import-preview').click();
  assert.match($('#group-import-summary').textContent, /paid restaurant \$57.50; allocated share \$25.30/);
  assert.match($('#group-import-summary').textContent, /1 completed.*1 unpaid/);
  assert.match($('#group-import-summary').textContent, /Completed reimbursement/);
  assert.equal($('#group-import-confirm').disabled, true);
  p.confirmImport();
  assert.equal(p.saved()[0].data.expenses.length, 1); assert.equal(p.saved()[0].data.reimbursements.length, 1);
  assert.equal(window.localStorage.getItem(mealKey), before);
  assert.match($('#group-import-status').textContent, /now managed only/);
  assert.match($('#group-expenses').textContent, /Imported snapshot/);
  assert.match($('#group-settlement').textContent, /Imported completed payment/);
  $('[data-panel="calculator-panel"]').click();
  assert.match($('#reimbursement-tracker').textContent, /Import destination.*read-only/);
  assert.ok([...window.document.querySelectorAll('[data-transfer-id]')].every(button => button.disabled));
  assert.match($('#results').textContent, /Original settlement snapshot/);
  p.dom.window.close();
});

test('imported meal stays accessible and read-only after refresh and group undo', () => {
  const p = importPage(); p.map(); p.$('#group-import-preview').click(); p.confirmImport();
  p.$('[data-group-undo]').click();
  assert.equal(p.saved()[0].data.reimbursements[0].undoneAt !== null, true);
  const fresh = page({ [groupKey]: p.window.localStorage.getItem(groupKey), [mealKey]: p.window.localStorage.getItem(mealKey) });
  fresh.$('[data-panel="history-panel"]').click(); fresh.$('#history-list button').click();
  assert.match(fresh.$('#reimbursement-tracker').textContent, /read-only/);
  assert.equal(fresh.$('[data-transfer-id]').disabled, true);
  fresh.fill('#meal-title', 'Renamed original'); fresh.$('#save-meal').click();
  assert.equal(JSON.parse(fresh.window.localStorage.getItem(mealKey))[0].data.title, 'Renamed original');
  assert.equal(fresh.saved()[0].data.expenses[0].title, 'Friday dinner');
  fresh.dom.window.close(); p.dom.window.close();
});

test('import preview invalidates when mapping changes, and currency mismatch has no write', () => {
  const p = importPage(); p.map(); p.$('#group-import-preview').click();
  const field = p.$('[data-import-participant]'); field.value = ''; field.dispatchEvent(new p.window.Event('change'));
  assert.equal(p.$('#group-import-confirm').disabled, true); assert.equal(p.$('#group-import-summary').textContent, '');
  assert.equal(p.saved()[0].data.expenses.length, 0); p.dom.window.close();
  const euro = importPage({ currency: 'EUR' });
  assert.match(euro.$('#group-import-status').textContent, /currency must match/);
  assert.equal(euro.$('#group-import-preview').disabled, true); assert.equal(euro.saved()[0].data.expenses.length, 0);
  euro.dom.window.close();
});

test('stale source or group rejects confirmation and leaves source tracking available', () => {
  for (const target of ['source', 'group']) {
    const p = importPage({ paid: false }); p.map(); p.$('#group-import-preview').click();
    const key = target === 'source' ? mealKey : groupKey, raw = JSON.parse(p.window.localStorage.getItem(key));
    if (target === 'source') raw[0].data.title = 'Changed elsewhere'; else raw.groups[0].revision++;
    p.window.localStorage.setItem(key, JSON.stringify(raw)); const source = p.window.localStorage.getItem(mealKey);
    p.confirmImport();
    assert.match(p.$('#group-import-status').textContent, /Import failed/);
    assert.equal(p.saved()[0].data.expenses.length, 0); assert.equal(p.window.localStorage.getItem(mealKey), source);
    assert.doesNotMatch(p.$('#reimbursement-tracker').textContent, /read-only/);
    p.dom.window.close();
  }
});

test('quota failure leaves import source unowned and retry requires a fresh preview', () => {
  const p = importPage(); p.map(); p.$('#group-import-preview').click();
  const before = p.window.localStorage.getItem(mealKey), original = p.window.Storage.prototype.setItem;
  p.window.Storage.prototype.setItem = function(key, value) { if (key === groupKey) throw new Error('Quota exceeded'); original.call(this, key, value); };
  p.confirmImport(); assert.match(p.$('#group-import-status').textContent, /Import failed/);
  assert.equal(p.saved()[0].data.expenses.length, 0); assert.equal(p.window.localStorage.getItem(mealKey), before);
  assert.equal(p.$('#group-import-confirm').disabled, true);
  assert.equal(p.$('[data-transfer-id]').disabled, false);
  p.window.Storage.prototype.setItem = original;
  p.$('#group-import-preview').click(); p.confirmImport(); assert.equal(p.saved()[0].data.expenses.length, 1);
  p.dom.window.close();
});

test('source ownership storage events suspend tracking without breaking meal calculation', () => {
  const p = importPage({ paid: false });
  p.window.localStorage.setItem(groupKey, '{bad');
  p.window.dispatchEvent(new p.window.StorageEvent('storage', { key: groupKey }));
  assert.match(p.$('#reimbursement-tracker').textContent, /Cannot verify group ownership/);
  assert.equal(p.$('[data-transfer-id]').disabled, true);
  p.fill('#meal-title', 'Still usable');
  assert.match(p.$('#results').textContent, /Total: \$57.50/);
  p.dom.window.close();
});
function page(initial = {}) {
  const dom = new JSDOM(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), { url: 'http://localhost:8000', runScripts: 'outside-only' });
  const { window } = dom; window.structuredClone = structuredClone; window.confirm = () => true;
  for (const [key, value] of Object.entries(initial)) window.localStorage.setItem(key, value);
  const scripts = [...window.document.querySelectorAll('script[src]')].map(script => fs.readFileSync(path.join(root, script.getAttribute('src')), 'utf8'));
  window.eval(scripts.join('\n'));
  const $ = selector => window.document.querySelector(selector);
  const fill = (selector, value) => { $(selector).value = value; $(selector).dispatchEvent(new window.Event('input', { bubbles: true })); };
  const submit = selector => $(selector).dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
  const saved = () => JSON.parse(window.localStorage.getItem(groupKey)).groups;
  function create(name = 'Trip', currency = 'USD') {
    $('[data-panel="groups-panel"]').click(); fill('#group-name', name); fill('#group-currency', currency); submit('#group-create-form');
    return saved().find(record => record.data.name === name);
  }
  function member(name) { fill('#group-member-name', name); submit('#group-member-form'); return saved().find(record => record.id === $('#group-select').value).data.members.at(-1); }
  function checkbox(selector, checked) { if ($(selector).checked !== checked) $(selector).click(); }
  return { dom, window, $, fill, submit, saved, create, member, checkbox };
}

test('Groups navigation preserves the single-meal draft, tracker and original page layout', () => {
  const { dom, window, $, create, member } = page();
  $('#demo-meal').click(); $('#save-meal').click(); $('[data-transfer-id]').click();
  const before = window.localStorage.getItem(mealKey), status = $('#editing-status').textContent;
  create(); member('Alice');
  assert.equal($('.sidebar').hidden, true); assert.equal($('.tags').hidden, true);
  assert.equal($('#groups-panel').hidden, false);
  $('[data-panel="text-panel"]').click(); assert.equal($('#text-panel').hidden, false);
  $('[data-panel="calculator-panel"]').click();
  assert.equal($('.sidebar').hidden, false); assert.equal($('.tags').hidden, false);
  assert.equal($('#editing-status').textContent, status);
  assert.equal($('#person-0').value, 'Hank'); assert.equal($('[data-transfer-id]').textContent, 'Undo');
  assert.equal(window.localStorage.getItem(mealKey), before);
  dom.window.close();
});

test('group creation persists a name and one currency and reopens after a refresh', () => {
  const { dom, window, $, create, saved } = page();
  const record = create('Japan trip', 'TWD');
  assert.ok(record.id.startsWith('group-')); assert.equal(record.data.currency, 'TWD');
  assert.equal($('#group-heading').textContent, 'Japan trip');
  assert.match($('#group-overview').textContent, /0 expenses.*0.00 TWD/);
  assert.equal($('#group-expense-fields').disabled, true);
  assert.match($('#group-expense-help').textContent, /Add an active member/);
  assert.equal(saved().length, 1);
  const fresh = page({ [groupKey]: window.localStorage.getItem(groupKey) });
  fresh.$('[data-panel="groups-panel"]').click(); fresh.submit('#group-open-form');
  assert.equal(fresh.$('#group-heading').textContent, 'Japan trip');
  assert.equal(fresh.saved()[0].id, record.id);
  fresh.dom.window.close(); dom.window.close();
});

test('empty names and unsupported currencies do not create groups or change saved records', () => {
  const { dom, window, $, create, fill, submit } = page();
  create(); const before = window.localStorage.getItem(groupKey);
  fill('#group-name', '   '); submit('#group-create-form');
  assert.match($('#group-error').textContent, /group name/);
  const option = window.document.createElement('option'); option.value = 'XYZ'; option.textContent = 'Unsupported'; $('#group-currency').append(option);
  fill('#group-name', 'Other'); fill('#group-currency', 'XYZ'); submit('#group-create-form');
  assert.equal(window.localStorage.getItem(groupKey), before);
  assert.equal($('#group-error').hidden, false);
  assert.equal($('#group-create').disabled, false);
  fill('#group-currency', 'USD'); submit('#group-create-form');
  assert.equal($('#group-heading').textContent, 'Other');
  dom.window.close();
});

test('members receive stable independent IDs and deactivation preserves them', () => {
  const { dom, window, $, create, member, saved } = page();
  create(); const alice = member('Alex'), bob = member('Alex');
  assert.ok(alice.id.startsWith('group-member-')); assert.notEqual(alice.id, bob.id);
  assert.match($('#group-members').textContent, /Alex \(Member 1\)/);
  $(`[data-deactivate-member="${alice.id}"]`).click();
  const data = saved()[0].data;
  assert.equal(data.members.length, 2); assert.equal(data.members[0].active, false);
  assert.equal(data.members[0].id, alice.id);
  assert.match($('#group-members').textContent, /inactive/);
  assert.equal($(`[data-group-participant="${alice.id}"]`), null);
  assert.equal($(`[data-group-payer="${alice.id}"]`), null);
  assert.ok($(`[data-group-participant="${bob.id}"]`));
  window.confirm = () => false; $(`[data-deactivate-member="${bob.id}"]`).click();
  assert.equal(saved()[0].data.members[1].active, true);
  dom.window.close();
});

test('group and member names render as text and cannot inject HTML', () => {
  const { dom, $, create, member, saved } = page();
  create('<img src=x onerror=alert(1)>'); member('<b>Alice</b>');
  assert.equal($('#groups-panel img'), null); assert.equal($('#groups-panel b'), null);
  assert.equal(saved()[0].data.members[0].name, '<b>Alice</b>');
  dom.window.close();
});

test('group switching keeps records independent and asks before replacing an expense draft', () => {
  const { dom, window, $, create, member, fill, submit, saved } = page();
  const first = create('First'); member('Alice');
  const second = create('Second'); member('Bob');
  fill('#group-expense-title', 'Unfinished'); fill('#group-select', first.id);
  window.confirm = () => false; submit('#group-open-form');
  assert.equal($('#group-heading').textContent, 'Second'); assert.equal($('#group-select').value, second.id);
  assert.equal($('#group-expense-title').value, 'Unfinished');
  window.confirm = () => true; fill('#group-select', first.id); submit('#group-open-form');
  assert.equal($('#group-heading').textContent, 'First'); assert.equal($('#group-expense-title').value, '');
  assert.equal(saved().find(record => record.id === first.id).data.members[0].name, 'Alice');
  assert.equal(saved().find(record => record.id === second.id).data.members[0].name, 'Bob');
  dom.window.close();
});

function expensePage(currency = 'USD') {
  const p = page(); p.create('Trip', currency); p.members = ['Alice', 'Bob', 'Cara'].map(p.member); return p;
}
function prepare(p, { amount = '60', tip = '0', participants = [0, 1], payers = [[2, amount]], mode = 'equal' } = {}) {
  p.fill('#group-expense-title', 'Dinner'); p.fill('#group-expense-date', '2026-12-02');
  p.fill('#group-expense-amount', amount); p.fill('#group-expense-tip', tip); p.fill('#group-expense-mode', mode);
  p.members.forEach((member, index) => {
    p.checkbox(`[data-group-participant="${member.id}"]`, participants.includes(index));
    const payment = payers.find(([payer]) => payer === index);
    p.checkbox(`[data-group-payer="${member.id}"]`, Boolean(payment));
    if (payment) p.fill(`[data-group-contribution="${member.id}"]`, payment[1]);
  });
}

test('expense preview and save support independent participant subsets and multiple payers', () => {
  const p = expensePage(), { dom, $, saved, submit } = p;
  prepare(p, { tip: '10', payers: [[0, '26'], [2, '40']] });
  submit('#group-expense-form');
  assert.equal($('#group-error').hidden, true, $('#group-error').textContent);
  assert.equal(saved()[0].data.expenses.length, 0);
  assert.match($('#group-expense-summary').textContent, /2026-12-02.*66.00 USD/);
  assert.match($('#group-expense-summary').textContent, /PayersAlice: \$26.00 USDCara: \$40.00 USD/);
  assert.match($('#group-expense-summary').textContent, /Participants.*Alice: \$33.00 USDBob: \$33.00 USD/);
  assert.equal($('#group-expense-save').disabled, false);
  $('#group-expense-save').click();
  const expense = saved()[0].data.expenses[0];
  assert.equal(expense.date, '2026-12-02'); assert.equal(expense.totalCents, 6600);
  assert.deepEqual(expense.allocations.map(row => row.memberId), p.members.slice(0, 2).map(member => member.id));
  assert.deepEqual(expense.payments.map(row => row.memberId), [p.members[0].id, p.members[2].id]);
  assert.equal($('#group-expense-summary').hidden, true); assert.equal($('#group-expense-save').disabled, true);
  $('#group-expense-save').onclick(); assert.equal(saved()[0].data.expenses.length, 1);
  assert.match($('#group-expenses').textContent, /Dinner.*2026-12-02.*66.00 USD/);
  assert.match($('#group-overview').textContent, /1 expenses.*66.00 USD/);
  assert.equal($('#groups-panel [data-transfer-id]'), null);
  dom.window.close();
});

test('custom percentage preview rejects invalid totals and saves accurate shares including tip', () => {
  const p = expensePage(), { dom, $, fill, submit, saved } = p;
  prepare(p, { amount: '100', tip: '15', payers: [[2, '115']], mode: 'custom' });
  fill(`[data-group-percent="${p.members[0].id}"]`, '60'); fill(`[data-group-percent="${p.members[1].id}"]`, '30');
  submit('#group-expense-form'); assert.match($('#group-error').textContent, /100%/);
  assert.equal($('#group-expense-save').disabled, true);
  fill(`[data-group-percent="${p.members[1].id}"]`, '40'); submit('#group-expense-form');
  assert.equal($('#group-error').hidden, true, $('#group-error').textContent);
  $('#group-expense-save').click();
  assert.deepEqual(saved()[0].data.expenses[0].allocations.map(row => row.cents), [6900, 4600]);
  assert.deepEqual(saved()[0].data.expenses[0].calculation.percentages, [60, 40]);
  dom.window.close();
});

test('itemized entry handles individual and shared items with proportional tip', () => {
  const p = expensePage(), { dom, window, $, fill, submit, saved } = p;
  prepare(p, { tip: '15', participants: [0, 1, 2], payers: [[0, '57.50']], mode: 'items' });
  assert.equal($('#group-expense-amount').disabled, true);
  function item(index, name, price, members) {
    if (index) $('#group-item-add').click();
    const row = [...$('#group-item-rows').children][index];
    fill(`#${row.id}-name`, name); fill(`#${row.id}-price`, price);
    for (const member of members) row.querySelector(`[data-group-item-participant="${p.members[member].id}"]`).click();
  }
  item(0, 'Pasta', '20', [0]); item(1, 'Pizza', '24', [1, 2]); item(2, 'Dessert', '6', [0, 1, 2]);
  submit('#group-expense-form'); assert.equal($('#group-error').hidden, true, $('#group-error').textContent);
  assert.match($('#group-expense-summary').textContent, /Pasta.*Pizza.*Dessert/);
  $('#group-expense-save').click();
  const expense = saved()[0].data.expenses[0];
  assert.equal(expense.totalCents, 5750); assert.deepEqual(expense.allocations.map(row => row.cents), [2530, 1610, 1610]);
  assert.equal(expense.calculation.items[1].name, 'Pizza');
  const fresh = page({ [groupKey]: window.localStorage.getItem(groupKey) });
  fresh.$('[data-panel="groups-panel"]').click(); fresh.submit('#group-open-form');
  assert.match(fresh.$('#group-expenses').textContent, /Pasta.*Pizza.*Dessert/);
  assert.match(fresh.$('#group-expenses').textContent, /2026-12-02/);
  fresh.dom.window.close(); dom.window.close();
});

test('removing an expense participant keeps item references visible and requires an explicit correction', () => {
  const p = expensePage(), { dom, $, fill, submit } = p;
  prepare(p, { amount: '10', participants: [0, 1], payers: [[0, '10']], mode: 'items' });
  const row = $('#group-item-rows').firstElementChild;
  fill(`#${row.id}-price`, '10'); row.querySelector(`[data-group-item-participant="${p.members[1].id}"]`).click();
  p.checkbox(`[data-group-participant="${p.members[1].id}"]`, false);
  assert.match(row.textContent, /Bob — not selected for this expense/);
  submit('#group-expense-form'); assert.match($('#group-error').textContent, /selected expense participants/);
  row.querySelector(`[data-group-item-participant="${p.members[1].id}"]`).click();
  row.querySelector(`[data-group-item-participant="${p.members[0].id}"]`).click();
  submit('#group-expense-form'); assert.equal($('#group-expense-save').disabled, false);
  dom.window.close();
});

test('any financial or date edit invalidates the preview; bypassing events cannot save stale details', () => {
  const p = expensePage(), { dom, $, fill, submit, saved } = p;
  prepare(p); submit('#group-expense-form');
  fill('#group-expense-date', '2026-12-03');
  assert.equal($('#group-expense-summary').hidden, true); assert.equal($('#group-expense-save').disabled, true);
  $('#group-expense-save').onclick(); assert.equal(saved()[0].data.expenses.length, 0);
  submit('#group-expense-form'); $('#group-expense-amount').value = '70';
  $('#group-expense-save').onclick(); assert.match($('#group-error').textContent, /Preview the current expense/);
  assert.equal(saved()[0].data.expenses.length, 0);
  dom.window.close();
});

test('payer mismatch, no selected participants, invalid precision and missing dates cannot save', () => {
  const p = expensePage(), { dom, $, fill, submit, saved } = p;
  prepare(p, { payers: [[2, '59']] }); submit('#group-expense-form');
  assert.match($('#group-error').textContent, /equal its total/);
  fill(`[data-group-contribution="${p.members[2].id}"]`, '60');
  for (const member of p.members) p.checkbox(`[data-group-participant="${member.id}"]`, false);
  submit('#group-expense-form'); assert.match($('#group-error').textContent, /active group members/);
  p.checkbox(`[data-group-participant="${p.members[0].id}"]`, true);
  fill('#group-expense-amount', '60.001'); submit('#group-expense-form');
  assert.equal($('#group-expense-save').disabled, true);
  fill('#group-expense-amount', '60'); fill('#group-expense-date', ''); submit('#group-expense-form');
  assert.equal($('#group-expense-save').disabled, true); assert.equal(saved()[0].data.expenses.length, 0);
  dom.window.close();
});

test('inactive members remain in saved details and balances but are excluded from all new expense choices', () => {
  const p = expensePage(), { dom, $, submit, saved } = p;
  prepare(p); submit('#group-expense-form'); $('#group-expense-save').click();
  $(`[data-deactivate-member="${p.members[0].id}"]`).click();
  const data = saved()[0].data, summary = require('../src/groups.js').summarize(data);
  assert.equal(summary.members.find(member => member.memberId === p.members[0].id).balanceCents, -3000);
  assert.match($('#group-expenses').textContent, /Alice \(inactive\)/);
  assert.equal($(`[data-group-participant="${p.members[0].id}"]`), null);
  assert.equal($(`[data-group-payer="${p.members[0].id}"]`), null);
  assert.equal($(`[data-group-item-participant="${p.members[0].id}"]`), null);
  assert.equal(data.expenses.length, 1); assert.equal(data.expenses[0].allocations[0].memberId, p.members[0].id);
  dom.window.close();
});

test('failed expense writes preserve editor, preview, existing data and allow retry', () => {
  const p = expensePage(), { dom, window, $, submit, saved } = p;
  prepare(p); submit('#group-expense-form');
  const before = window.localStorage.getItem(groupKey), setItem = window.Storage.prototype.setItem;
  window.Storage.prototype.setItem = () => { throw new Error('Quota exceeded'); };
  $('#group-expense-save').click();
  assert.equal(window.localStorage.getItem(groupKey), before); assert.equal($('#group-expense-title').value, 'Dinner');
  assert.match($('#group-error').textContent, /Quota exceeded/); assert.equal($('#group-expense-save').disabled, false);
  window.Storage.prototype.setItem = setItem; $('#group-expense-save').click();
  assert.equal(saved()[0].data.expenses.length, 1); assert.equal($('#group-expense-title').value, '');
  dom.window.close();
});

test('failed group and member writes preserve typed values and never show false success', () => {
  const { dom, window, $, fill, submit, saved } = page();
  $('[data-panel="groups-panel"]').click(); fill('#group-name', 'Trip');
  const setItem = window.Storage.prototype.setItem;
  window.Storage.prototype.setItem = () => { throw new Error('Quota exceeded'); };
  submit('#group-create-form'); assert.equal($('#group-name').value, 'Trip'); assert.equal(window.localStorage.getItem(groupKey), null);
  window.Storage.prototype.setItem = setItem; submit('#group-create-form');
  const before = window.localStorage.getItem(groupKey); fill('#group-member-name', 'Alice');
  window.Storage.prototype.setItem = () => { throw new Error('Quota exceeded'); };
  submit('#group-member-form'); assert.equal($('#group-member-name').value, 'Alice'); assert.equal(window.localStorage.getItem(groupKey), before);
  window.Storage.prototype.setItem = setItem; submit('#group-member-form'); assert.equal(saved()[0].data.members.length, 1);
  dom.window.close();
});

test('stale expense saves cannot overwrite external changes and reload protects local drafts', () => {
  const p = expensePage(), { dom, window, $, submit, saved } = p;
  prepare(p); submit('#group-expense-form');
  const external = JSON.parse(window.localStorage.getItem(groupKey)); external.groups[0].revision++; external.groups[0].data.name = 'External change';
  const raw = JSON.stringify(external); window.localStorage.setItem(groupKey, raw);
  $('#group-expense-save').click();
  assert.match($('#group-error').textContent, /another tab/); assert.equal($('#group-expense-save').disabled, true);
  assert.equal(window.localStorage.getItem(groupKey), raw); assert.equal($('#group-expense-title').value, 'Dinner');
  window.confirm = () => false; $('#groups-reload').click(); assert.equal($('#group-heading').textContent, 'Trip');
  window.confirm = () => true; $('#groups-reload').click();
  assert.equal($('#group-heading').textContent, 'External change'); assert.equal($('#group-expense-title').value, '');
  assert.equal(saved()[0].data.expenses.length, 0);
  dom.window.close();
});

test('storage events suspend writes while malformed group storage never breaks the single-meal calculator', () => {
  const p = expensePage(), { dom, window, $, fill, submit } = p;
  prepare(p); submit('#group-expense-form');
  window.localStorage.setItem(groupKey, '{broken'); window.dispatchEvent(new window.StorageEvent('storage', { key: groupKey }));
  assert.equal($('#group-expense-save').disabled, true); assert.equal($('#group-member-add').disabled, true);
  assert.match($('#group-error').textContent, /invalid/);
  $('[data-panel="calculator-panel"]').click(); $('#demo-meal').click();
  assert.match($('#results').textContent, /57.50/);
  assert.equal(window.localStorage.getItem(groupKey), '{broken');
  window.confirm = () => true; $('[data-panel="groups-panel"]').click(); $('#groups-reload').click();
  assert.equal($('#group-create').disabled, true);
  window.localStorage.setItem(groupKey, JSON.stringify({ version: 1, groups: [] })); $('#groups-reload').click();
  assert.equal($('#group-create').disabled, false); assert.equal($('#group-workspace').hidden, true);
  fill('#group-name', 'Recovered'); submit('#group-create-form'); assert.equal($('#group-heading').textContent, 'Recovered');
  dom.window.close();
});

test('expense operations preserve a separately typed member name and unsaved fields warn before unload', () => {
  const p = expensePage(), { dom, window, $, fill, submit } = p;
  prepare(p); fill('#group-member-name', 'Not added yet'); submit('#group-expense-form');
  $('#group-expense-save').click(); assert.equal($('#group-member-name').value, 'Not added yet');
  prepare(p); $('#group-expense-clear').click(); assert.equal($('#group-member-name').value, 'Not added yet');
  const event = new window.Event('beforeunload', { cancelable: true }); window.dispatchEvent(event); assert.equal(event.defaultPrevented, true);
  fill('#group-member-name', '');
  const clean = new window.Event('beforeunload', { cancelable: true }); window.dispatchEvent(clean); assert.equal(clean.defaultPrevented, false);
  dom.window.close();
});

const paidButton = p => p.$('#group-settlement [data-group-transfer]');
const undoButton = p => p.$('#group-settlement [data-group-undo]');
function savedExpense(p) { prepare(p); p.submit('#group-expense-form'); p.$('#group-expense-save').click(); }

test('group action sections disclose inputs without discarding drafts or lifting payment safeguards', () => {
  const p = expensePage(); savedExpense(p);
  p.$('[data-group-close="group-member-editor"]').click();
  for (const id of ['group-expense-editor', 'group-member-editor', 'group-import-editor']) assert.equal(p.$(`#${id}`).hidden, true);
  const button = p.$('[data-group-editor="group-expense-editor"]'); button.click();
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  assert.equal(p.window.document.activeElement.id, 'group-expense-title');
  p.fill('#group-expense-title', 'Unfinished coffee');
  const raw = p.window.localStorage.getItem(groupKey);
  p.$('[data-group-close="group-expense-editor"]').click();
  assert.equal(button.getAttribute('aria-expanded'), 'false');
  assert.equal(p.$('#group-expense-editor').hidden, true);
  assert.equal(p.$('#group-draft-hint').hidden, false);
  assert.equal(paidButton(p).disabled, true);
  p.$('[data-group-editor="group-import-editor"]').click();
  assert.match(p.$('#group-import-status').textContent, /unsaved/);
  assert.equal(p.$('#group-import-confirm').disabled, true);
  button.click(); assert.equal(p.$('#group-expense-title').value, 'Unfinished coffee');
  assert.equal(p.window.localStorage.getItem(groupKey), raw);
  p.dom.window.close();
});

test('overview prioritizes balances and recent expense summaries retain payer details without storage changes', () => {
  const p = expensePage(); savedExpense(p);
  prepare(p, { amount: '40', payers: [[0, '10'], [1, '30']] }); p.fill('#group-expense-title', 'Latest lunch');
  p.fill('#group-expense-date', '2026-12-03'); p.submit('#group-expense-form'); p.$('#group-expense-save').click();
  assert.match(p.$('#group-overview').textContent, /2 expenses.*100.00 USD.*3 members/);
  assert.match(p.$('#group-settlement-summary').textContent, /transfers to settle/);
  assert.ok(p.$('#group-settlement').compareDocumentPosition(p.$('#group-expenses')) & p.window.Node.DOCUMENT_POSITION_FOLLOWING);
  const first = p.$('#group-expenses details'), raw = p.window.localStorage.getItem(groupKey);
  assert.equal(first.open, false);
  assert.match(first.querySelector('summary').textContent, /Latest lunch.*2026-12-03.*Paid by Alice, Bob.*40.00 USD/);
  first.open = true;
  assert.match(first.textContent, /PayersAlice: \$10.00 USDBob: \$30.00 USD/);
  assert.match(first.textContent, /Participants and shares/);
  assert.equal(p.window.localStorage.getItem(groupKey), raw);
  p.dom.window.close();
});

test('history and settlement notes stay accessible and disclosure preserves Paid and Undo behavior', () => {
  const p = expensePage(); savedExpense(p); paidButton(p).click();
  assert.equal(p.$('[data-group-history]').open, false);
  assert.equal(p.$('[data-group-settlement-notes]').open, false);
  const raw = p.window.localStorage.getItem(groupKey);
  p.$('[data-group-history]').open = true; p.$('[data-group-settlement-notes]').open = true;
  assert.match(p.$('[data-group-history]').textContent, /Completed:.*Undo/);
  assert.match(p.$('[data-group-settlement-notes]').textContent, /Plan for saved group revision/);
  assert.equal(p.window.localStorage.getItem(groupKey), raw);
  undoButton(p).click();
  assert.equal(p.$('[data-group-history]').open, true);
  assert.equal(p.$('[data-group-settlement-notes]').open, true);
  assert.match(p.$('[data-group-history]').textContent, /Undone:/);
  assert.match(p.$('#group-settlement').textContent, /Outstanding reimbursements: \$60.00 USD/);
  p.dom.window.close();
});

test('group balances and suggestions reflect only saved expenses and sum to zero', () => {
  const p = expensePage(); prepare(p); p.submit('#group-expense-form');
  assert.equal(p.$('#group-settlement').textContent.includes('Outstanding reimbursements: $0.00 USD'), true);
  assert.equal(p.saved()[0].data.reimbursements.length, 0);
  p.$('#group-expense-save').click();
  const balances = [...p.$('#group-settlement').querySelectorAll('[data-balance-cents]')].map(row => Number(row.dataset.balanceCents));
  assert.deepEqual(balances, [-3000, -3000, 6000]); assert.equal(balances.reduce((a, b) => a + b), 0);
  assert.match(p.$('#group-settlement').textContent, /Suggested transfers \(not payments\)/);
  assert.equal(p.saved()[0].data.reimbursements.length, 0);
  p.dom.window.close();
});

test('Paid and Undo auto-save, preserve history, prevent repeated clicks and restore balances', () => {
  const p = expensePage(); savedExpense(p);
  const button = paidButton(p), initial = p.saved()[0]; button.click(); button.click();
  const paid = p.saved()[0]; assert.equal(paid.data.reimbursements.length, 1);
  assert.match(p.$('#group-settlement').textContent, /Outstanding reimbursements: \$30.00 USD/);
  assert.match(p.$('#group-settlement').textContent, /Recorded reimbursements.*Paid/);
  assert.equal(p.window.document.activeElement.id, 'group-settlement-heading');
  undoButton(p).click();
  const undone = p.saved()[0].data.reimbursements[0];
  assert.equal(undone.cents, paid.data.reimbursements[0].cents);
  assert.equal(undone.completedAt, paid.data.reimbursements[0].completedAt); assert.ok(undone.undoneAt);
  assert.match(p.$('#group-settlement').textContent, /Outstanding reimbursements: \$60.00 USD/);
  assert.match(p.$('#group-settlement').textContent, /Undone:/); assert.equal(undoButton(p).disabled, true);
  assert.deepEqual(p.saved()[0].data.expenses, initial.data.expenses);
  p.dom.window.close();
});

test('reopening and refresh retain payment provenance and active/undone statuses', () => {
  const p = expensePage(); savedExpense(p); paidButton(p).click();
  const raw = p.window.localStorage.getItem(groupKey), original = p.saved()[0].data.reimbursements;
  const fresh = page({ [groupKey]: raw }); fresh.$('[data-panel="groups-panel"]').click(); fresh.submit('#group-open-form');
  assert.match(fresh.$('#group-settlement').textContent, /Outstanding reimbursements: \$30.00 USD/);
  assert.deepEqual(fresh.saved()[0].data.reimbursements, original);
  undoButton(fresh).click(); assert.equal(fresh.saved()[0].data.reimbursements.length, 1);
  assert.ok(fresh.saved()[0].data.reimbursements[0].undoneAt);
  fresh.dom.window.close(); p.dom.window.close();
});

test('new expenses remain available after reimbursements and never replace earlier payment records', () => {
  const p = expensePage(); savedExpense(p);
  while (paidButton(p)) paidButton(p).click();
  const history = p.saved()[0].data.reimbursements;
  assert.match(p.$('#group-settlement').textContent, /Current balances are settled/);
  assert.equal(p.$('#group-expense-fields').disabled, false);
  prepare(p, { amount: '40', participants: [1, 2], payers: [[1, '40']] });
  p.submit('#group-expense-form'); p.$('#group-expense-save').click();
  assert.deepEqual(p.saved()[0].data.reimbursements, history);
  assert.match(p.$('#group-settlement').textContent, /Outstanding reimbursements: \$20.00 USD/);
  assert.match(p.$('.group-suggestions').textContent, /Cara → Bob.*20.00 USD/);
  p.dom.window.close();
});

test('inactive debtors and creditors remain visible and can be settled even when no members are active', () => {
  const p = expensePage(); savedExpense(p);
  for (const member of p.members) p.$(`[data-deactivate-member="${member.id}"]`).click();
  assert.equal(p.$('#group-expense-fields').disabled, true);
  assert.match(p.$('#group-settlement').textContent, /Alice \(inactive\).*Owes/);
  assert.equal(paidButton(p).disabled, false);
  while (paidButton(p)) paidButton(p).click();
  assert.match(p.$('#group-settlement').textContent, /Current balances are settled/);
  assert.equal(p.saved()[0].data.members.length, 3);
  p.dom.window.close();
});

test('unsaved member and expense fields suspend settlement actions without losing entered values', () => {
  const p = expensePage(); savedExpense(p);
  p.fill('#group-member-name', 'Unsaved'); assert.equal(paidButton(p).disabled, true);
  p.fill('#group-member-name', ''); assert.equal(paidButton(p).disabled, false);
  p.fill('#group-expense-title', 'Unsaved expense'); assert.equal(paidButton(p).disabled, true);
  assert.match(p.$('#group-settlement').textContent, /Save or clear unsaved/);
  p.$('#group-expense-clear').click(); assert.equal(paidButton(p).disabled, false);
  p.dom.window.close();
});

test('external revisions label suggestions superseded and prevent Paid/Undo until reload', () => {
  const p = expensePage(); savedExpense(p); paidButton(p).click();
  const external = JSON.parse(p.window.localStorage.getItem(groupKey)); external.groups[0].revision++; external.groups[0].data.name = 'External';
  const raw = JSON.stringify(external); p.window.localStorage.setItem(groupKey, raw);
  p.window.dispatchEvent(new p.window.StorageEvent('storage', { key: groupKey }));
  assert.match(p.$('#group-settlement').textContent, /Superseded plan/);
  assert.equal(paidButton(p).disabled, true); assert.equal(undoButton(p).disabled, true);
  assert.equal(p.window.localStorage.getItem(groupKey), raw);
  p.$('#groups-reload').click(); assert.equal(paidButton(p).disabled, false); assert.equal(undoButton(p).disabled, false);
  p.dom.window.close();
});

test('stale Paid writes are rejected even before a storage event arrives', () => {
  const p = expensePage(); savedExpense(p);
  const external = JSON.parse(p.window.localStorage.getItem(groupKey)); external.groups[0].revision++;
  const raw = JSON.stringify(external); p.window.localStorage.setItem(groupKey, raw);
  paidButton(p).click();
  assert.match(p.$('#group-error').textContent, /another tab/);
  assert.match(p.$('#group-settlement').textContent, /Superseded/);
  assert.equal(p.window.localStorage.getItem(groupKey), raw);
  p.dom.window.close();
});

test('quota errors show neither false Paid nor false Undo and allow safe retries', () => {
  const p = expensePage(); savedExpense(p);
  const setItem = p.window.Storage.prototype.setItem, raw = p.window.localStorage.getItem(groupKey);
  p.window.Storage.prototype.setItem = () => { throw new Error('Quota exceeded'); };
  paidButton(p).click(); assert.match(p.$('#group-error').textContent, /Quota/);
  assert.equal(p.window.localStorage.getItem(groupKey), raw); assert.equal(paidButton(p).disabled, false);
  p.window.Storage.prototype.setItem = setItem; paidButton(p).click();
  const paid = p.window.localStorage.getItem(groupKey);
  p.window.Storage.prototype.setItem = () => { throw new Error('Quota exceeded'); };
  undoButton(p).click(); assert.equal(p.window.localStorage.getItem(groupKey), paid);
  assert.equal(p.saved()[0].data.reimbursements[0].undoneAt, null);
  assert.equal(undoButton(p).disabled, false);
  p.window.Storage.prototype.setItem = setItem; undoButton(p).click();
  assert.ok(p.saved()[0].data.reimbursements[0].undoneAt);
  p.dom.window.close();
});

test('Try a sample creates a separate group and fills a valid ready-to-preview expense', () => {
  const p = page(); p.create('Original'); const original = structuredClone(p.saved()[0]);
  p.$('#group-demo').click();
  assert.equal(p.saved().length, 2); assert.deepEqual(p.saved()[0], original);
  const sample = p.saved().find(record => record.data.sampleTemplate === 'weekend-v1');
  assert.equal(sample.data.members.length, 3); assert.equal(sample.data.expenses.length, 2);
  assert.equal(sample.data.expenses.reduce((sum, expense) => sum + expense.totalCents, 0), 10000);
  assert.equal(p.$('#group-expense-title').value, 'Coffee stop');
  assert.equal(p.$('#group-expense-preview').disabled, false); assert.equal(p.$('#group-expense-fields').disabled, false);
  p.submit('#group-expense-form'); assert.equal(p.$('#group-error').hidden, true, p.$('#group-error').textContent);
  assert.match(p.$('#group-expense-summary').textContent, /13.80 USD/);
  p.$('#group-expense-save').click();
  assert.equal(p.saved().find(record => record.id === sample.id).data.expenses.length, 3);
  p.dom.window.close();
});

test('sample repeat opens existing progress and cancelled replacement preserves the draft', () => {
  const p = page(); p.$('[data-panel="groups-panel"]').click(); p.$('#group-demo').click();
  p.submit('#group-expense-form'); p.$('#group-expense-save').click(); paidButton(p).click();
  const sample = structuredClone(p.saved()[0]);
  p.fill('#group-expense-title', 'Keep this'); p.window.confirm = () => false; p.$('#group-demo').click();
  assert.equal(p.$('#group-expense-title').value, 'Keep this'); assert.deepEqual(p.saved()[0], sample);
  p.window.confirm = () => true; p.$('#group-demo').click();
  assert.equal(p.saved().length, 1); assert.deepEqual(p.saved()[0], sample);
  assert.equal(p.$('#group-expense-title').value, 'Coffee stop');
  p.dom.window.close();
});

test('a failed sample save preserves the current group and unsaved expense', () => {
  const p = expensePage(); prepare(p);
  const before = p.window.localStorage.getItem(groupKey), setItem = p.window.Storage.prototype.setItem;
  p.window.Storage.prototype.setItem = () => { throw new Error('Quota exceeded'); };
  p.$('#group-demo').click();
  assert.equal(p.window.localStorage.getItem(groupKey), before);
  assert.equal(p.$('#group-expense-title').value, 'Dinner'); assert.equal(p.$('#group-heading').textContent, 'Trip');
  assert.match(p.$('#group-error').textContent, /Quota/);
  p.window.Storage.prototype.setItem = setItem; p.dom.window.close();
});
