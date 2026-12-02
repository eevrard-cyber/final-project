const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const root = path.join(__dirname, '..');
function page() {
  const dom = new JSDOM(fs.readFileSync(path.join(root, 'index.html'), 'utf8'), { url: 'http://localhost:8000', runScripts: 'outside-only' });
  const { window } = dom;
  window.structuredClone = structuredClone;
  window.confirm = () => true;
  window.eval(['calculator', 'settlement', 'groups', 'group-settlement', 'group-import', 'group-storage', 'items', 'people', 'storage', 'rates', 'history', 'poetry', 'settlement-view', 'app'].map(file => fs.readFileSync(path.join(root, `src/${file}.js`), 'utf8')).join('\n'));
  const $ = selector => window.document.querySelector(selector);
  const input = (selector, value) => { $(selector).value = value; $(selector).dispatchEvent(new window.Event('input', { bubbles: true })); };
  return { dom, window, $, input };
}
test('sample, item split, settlement, save, reload, edit, copy fallback, delete', async () => {
  const { dom, window, $, input } = page();
  $('#demo-meal').click();
  assert.match($('#results').textContent, /57.50/);
  assert.match($('#results').textContent, /Emelie pays Hank \$16.10/);
  input('#meal-title', '<img src=x onerror=alert(1)>');
  $('#save-meal').click();
  const raw = window.localStorage.getItem('split-the-cost.meals.v1');
  assert.equal(JSON.parse(raw).length, 1);
  $('#new-meal').click();
  assert.equal($('#person-0').value, '');
  $('[data-panel="history-panel"]').click();
  assert.equal($('#history-list img'), null);
  $('#history-list button').click();
  assert.equal($('#person-0').value, 'Hank');
  assert.match($('#results').textContent, /57.50/);
  input('#meal-title', 'Edited dinner');
  $('#save-meal').click();
  assert.equal(JSON.parse(window.localStorage.getItem('split-the-cost.meals.v1')).length, 1);
  $('#copy-summary').click();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal($('#copy-fallback').hidden, false);
  assert.match($('#copy-fallback').value, /Edited dinner/);
  const fresh = page();
  fresh.window.localStorage.setItem('split-the-cost.meals.v1', window.localStorage.getItem('split-the-cost.meals.v1'));
  fresh.$('[data-panel="history-panel"]').click();
  fresh.$('#history-list button').click();
  assert.match(fresh.$('#results').textContent, /57.50/);
  $('[data-panel="history-panel"]').click();
  $('#history-list .secondary').click();
  assert.match($('#history-list').textContent, /No saved meals/);
  fresh.dom.window.close(); dom.window.close();
});
test('mode changes, invalid percentages, display currency and rate failure', async () => {
  const { dom, window, $, input } = page();
  input('#bill-amount', '100');
  $('#splitter-form').dispatchEvent(new window.Event('submit', { cancelable: true }));
  assert.match($('#results').textContent, /57.50/);
  input('#split-mode', 'custom');
  input('#share-0', '60'); input('#share-1', '40');
  assert.match($('#results').textContent, /69.00/);
  input('#share-1', '30');
  assert.match($('#form-error').textContent, /100%/);
  assert.equal($('#save-meal').disabled, true);
  input('#share-1', '40');
  $('[data-currency="EUR"]').click();
  assert.match($('#results').textContent, /€106.48/);
  window.fetch = async () => { throw new Error('Offline'); };
  $('#refresh-rates').click();
  await new Promise(resolve => setImmediate(resolve));
  assert.match($('#rate-status').textContent, /Could not refresh/);
  assert.equal($('#refresh-rates').disabled, false);
  dom.window.close();
});

test('successful rate refresh recalculates and records the dated snapshot', async () => {
  const { dom, window, $ } = page();
  window.AbortSignal = AbortSignal;
  window.fetch = async () => ({ ok: true, json: async () => (['EUR', 'CAD', 'GBP', 'TWD'].map((quote, i) => ({ base: 'USD', date: '2026-12-01', quote, rate: [0.8, 1.4, 0.7, 32][i] }))) });
  $('#demo-meal').click();
  $('[data-currency="EUR"]').click();
  $('#refresh-rates').click();
  await new Promise(resolve => setImmediate(resolve));
  assert.match($('#rate-status').textContent, /2026-12-01/);
  assert.match($('#results').textContent, /€46.00/);
  assert.match($('#results').textContent, /Emelie pays Hank \$16.10/);
  $('#save-meal').click();
  const record = JSON.parse(window.localStorage.getItem('split-the-cost.meals.v1'))[0];
  assert.equal(record.data.rateState.date, '2026-12-01');
  dom.window.close();
});

test('person details survive clearing, shrinking and restoring the group', () => {
  const { dom, $, input } = page();
  $('#demo-meal').click();
  input('#share-2', '25');
  input('#num-people', '');
  input('#num-people', '2');
  assert.match($('#item-rows').textContent, /uncheck removed people/);
  assert.match($('#item-rows').textContent, /Removed person 3/);
  input('#num-people', '3');
  assert.equal($('#person-2').value, 'Alyssa');
  assert.equal($('#share-2').value, '25');
  assert.equal($('#paid-0').value, '57.50');
  assert.match($('#results').textContent, /57.50/);
  dom.window.close();
});
test('dirty draft protection works before calculation, cancels safely, and clears after saving', () => {
  const { dom, window, $, input } = page();
  let prompts = 0;
  window.confirm = () => { prompts++; return false; };
  input('#meal-title', 'Draft dinner');
  $('#new-meal').click();
  assert.equal(prompts, 1);
  assert.equal($('#meal-title').value, 'Draft dinner');
  window.confirm = () => true;
  $('#demo-meal').click();
  $('#save-meal').click();
  assert.equal($('#save-meal').textContent, 'Update meal');
  assert.match($('#editing-status').textContent, /Saved/);
  window.confirm = () => { throw new Error('Unexpected prompt for saved meal'); };
  $('#new-meal').click();
  assert.equal($('#person-0').value, '');
  assert.equal($('#save-meal').textContent, 'Save meal');
  dom.window.close();
});
test('named item selection, automatic total, payment helper and history totals', () => {
  const { dom, window, $, input } = page();
  $('#demo-meal').click();
  assert.equal($('#bill-amount').hidden, true);
  assert.match($('#item-total').textContent, /50.00/);
  input('#person-1', 'Sam');
  assert.match($('#item-rows').textContent, /Sam/);
  const checkbox = window.document.querySelectorAll('.item-row')[0].querySelector('input[type="checkbox"][value="2"]');
  checkbox.click();
  assert.match($('#results').textContent, /27.60/);
  input('#paid-0', '10');
  assert.match($('#payment-total').textContent, /47.50.*still unpaid/);
  $('[data-pay-all="1"]').click();
  assert.equal($('#paid-0').value, '0');
  assert.equal($('#paid-1').value, '57.50');
  assert.match($('#payment-total').textContent, /Payments match/);
  $('#save-meal').click();
  $('[data-panel="history-panel"]').click();
  assert.match($('#history-list').textContent, /57.50.*USD/);
  dom.window.close();
});
test('fill evenly totals exactly 100 and switching modes preserves manual bill', () => {
  const { dom, window, $, input } = page();
  input('#bill-amount', '100'); input('#num-people', '3'); input('#split-mode', 'custom');
  $('#fill-percentages').click();
  assert.equal($('#share-0').value, '33.34');
  assert.equal($('#share-1').value, '33.33');
  assert.match($('#percentage-total').textContent, /100.00%.*Ready/);
  input('#share-0', '30'); assert.match($('#percentage-total').textContent, /3.34% remaining/);
  input('#split-mode', 'items'); input('#split-mode', 'equal');
  assert.equal($('#bill-amount').hidden, false);
  assert.equal($('#bill-amount').value, '100');
  dom.window.close();
});

test('secondary pages hide both sidebars and restore the calculator layout', () => {
  const { dom, $ } = page();
  for (const panel of ['text', 'history', 'help']) {
    $(`[data-panel="${panel}-panel"]`).click();
    assert.equal($('.sidebar').hidden, true);
    assert.equal($('.tags').hidden, true);
    assert.equal($('.content-grid').classList.contains('secondary-page'), true);
  }
  $('[data-panel="calculator-panel"]').click();
  assert.equal($('.sidebar').hidden, false);
  assert.equal($('.tags').hidden, false);
  dom.window.close();
});
test('item undo restores selections and position, and is cleared between meals', () => {
  const { dom, $, window } = page();
  $('#demo-meal').click();
  const row = window.document.querySelectorAll('.item-row')[1];
  row.querySelector('[data-remove]').click();
  assert.equal(window.document.querySelectorAll('.item-row').length, 2);
  $('#undo-item').click();
  assert.equal(window.document.querySelectorAll('.item-row')[1], row);
  assert.equal(row.querySelectorAll('input[type=checkbox]:checked').length, 2);
  assert.match($('#results').textContent, /57.50/);
  row.querySelector('[data-remove]').click();
  $('#new-meal').click();
  assert.equal($('#item-undo').hidden, true);
  $('#undo-item').click();
  assert.equal(window.document.querySelectorAll('.item-row').length, 1);
  dom.window.close();
});
test('named item errors, select all and duplicate-name disambiguation', () => {
  const { dom, window, $, input } = page();
  $('#demo-meal').click();
  input('#person-0', 'Alex'); input('#person-1', 'Alex');
  assert.match($('#results').textContent, /Alex \(Person 1\)/);
  assert.match($('#results').textContent, /Alex \(Person 2\)/);
  const row = $('.item-row');
  row.querySelector('[data-clear]').click();
  assert.match(row.querySelector('.item-error').textContent, /Item 1 \(Pasta\): select at least one person/);
  $('#splitter-form').dispatchEvent(new window.Event('submit', { cancelable: true }));
  assert.equal(window.document.activeElement.type, 'checkbox');
  row.querySelector('[data-select-all]').click();
  assert.equal(row.querySelectorAll('input[type=checkbox]:checked').length, 3);
  assert.equal(row.querySelector('.item-error').hidden, true);
  dom.window.close();
});
test('TWD works as original and display currency and persists in history', () => {
  const { dom, $, input } = page();
  $('#demo-meal').click();
  $('[data-currency="TWD"]').click();
  assert.match($('#results').textContent, /1,840.00/);
  input('#bill-currency', 'TWD');
  assert.match($('#results').textContent, /57.50/);
  $('#save-meal').click(); $('#new-meal').click();
  $('[data-panel="history-panel"]').click(); $('#history-list button').click();
  assert.equal($('#bill-currency').value, 'TWD');
  assert.equal($('[data-currency="TWD"]').getAttribute('aria-pressed'), 'true');
  dom.window.close();
});
test('older four-currency history retains its rates and asks for refresh for TWD', () => {
  const { dom, window, $ } = page();
  $('#demo-meal').click(); $('#save-meal').click();
  const key = 'split-the-cost.meals.v1';
  const records = JSON.parse(window.localStorage.getItem(key));
  delete records[0].data.rateState.rates.TWD;
  window.localStorage.setItem(key, JSON.stringify(records));
  $('#new-meal').click(); $('[data-panel="history-panel"]').click(); $('#history-list button').click();
  assert.match($('#results').textContent, /57.50/);
  $('[data-currency="TWD"]').click();
  assert.match($('#rate-status').textContent, /TWD unavailable/);
  assert.equal($('#save-meal').disabled, true);
  dom.window.close();
});
test('reset while rates are loading clears loading state and ignores stale response', async () => {
  const { dom, window, $ } = page();
  window.AbortSignal = AbortSignal;
  let finish;
  window.fetch = () => new Promise(resolve => { finish = resolve; });
  $('#refresh-rates').click();
  $('#new-meal').click();
  assert.doesNotMatch($('#rate-status').textContent, /Fetching/);
  finish({ ok: true, json: async () => ['EUR', 'CAD', 'GBP', 'TWD'].map((quote, i) => ({ base: 'USD', quote, date: '2026-12-01', rate: [0.8, 1.4, 0.7, 32][i] })) });
  await new Promise(resolve => setImmediate(resolve));
  assert.match($('#rate-status').textContent, /Fixed demo/);
  assert.equal($('#refresh-rates').disabled, false);
  dom.window.close();
});

test('multiple deletions undo in reverse order', () => {
  const { dom, window, $ } = page(); $('#demo-meal').click();
  const original = [...window.document.querySelectorAll('.item-row')];
  original[1].querySelector('[data-remove]').click();
  original[0].querySelector('[data-remove]').click();
  $('#undo-item').click(); $('#undo-item').click();
  assert.deepEqual([...window.document.querySelectorAll('.item-row')], original);
  assert.equal($('#item-undo').hidden, true);
  dom.window.close();
});
test('empty payments are incomplete, not zero', () => {
  const { dom, $, input } = page(); $('#demo-meal').click(); input('#paid-1', '');
  assert.match($('#payment-total').textContent, /valid payment/);
  assert.doesNotMatch($('#payment-total').textContent, /Payments match/);
  input('#paid-1', '0'); assert.match($('#payment-total').textContent, /Payments match/);
  dom.window.close();
});
test('incomplete draft with temporarily empty group size restores and can be completed', () => {
  const { dom, window, $, input } = page();
  input('#meal-title', 'Work in progress'); input('#person-0', 'Hank'); input('#num-people', '');
  $('#save-draft').click(); $('#new-meal').click();
  $('[data-panel="history-panel"]').click();
  assert.match($('#history-list').textContent, /Draft — not calculated/);
  $('#history-list button').click();
  assert.equal($('#num-people').value, ''); assert.equal($('#person-0').value, 'Hank');
  assert.equal($('#bill-amount').value, ''); assert.equal($('#copy-summary').disabled, true);
  input('#num-people', '2'); input('#bill-amount', '100');
  $('#splitter-form').dispatchEvent(new window.Event('submit', { cancelable: true }));
  $('#save-meal').click();
  const records = JSON.parse(window.localStorage.getItem('split-the-cost.meals.v1'));
  assert.equal(records.length, 1); assert.equal(records[0].draft, undefined);
  dom.window.close();
});

test('poetry selection preserves original poem and never changes meal state', () => {
  const { dom, window, $, input } = page();
  input('#meal-title', 'Dinner draft');
  const before = $('#editing-status').textContent;
  $('[data-panel="text-panel"]').click();
  const select = $('#poem-select');
  for (const [index, id] of ['jonson', 'aldrich', 'herrick'].entries()) {
    select.value = id; select.dispatchEvent(new window.Event('change'));
    assert.equal($(`#poem-${id}`).hidden, false);
    assert.equal([...window.document.querySelectorAll('#poem-reader > article')].filter(article => !article.hidden).length, 1);
    assert.equal($('#poem-status').textContent, `Poem ${index + 1} of 3`);
  }
  assert.equal($('#poem-aldrich .poem').children.length, 24);
  assert.equal($('#poem-herrick .poem').children.length, 58);
  const original = new JSDOM(require('node:child_process').execFileSync('git', ['show', 'HEAD:index.html'], { cwd: root, encoding: 'utf8' }));
  assert.equal($('#poem-jonson .poem').textContent, original.window.document.querySelector('.poem').textContent);
  original.window.close();
  $('[data-panel="calculator-panel"]').click();
  assert.equal($('#meal-title').value, 'Dinner draft'); assert.equal($('#editing-status').textContent, before);
  dom.window.close();
});
test('clipboard failure after a new meal does not restore an old summary', async () => {
  const { dom, window, $ } = page();
  let reject;
  Object.defineProperty(window.navigator, 'clipboard', { value: { writeText: () => new Promise((_, fail) => { reject = fail; }) } });
  $('#demo-meal').click(); $('#copy-summary').click(); $('#new-meal').click();
  reject(new Error('Denied')); await new Promise(resolve => setImmediate(resolve));
  assert.equal($('#copy-fallback').hidden, true); assert.equal($('#action-status').textContent, '');
  dom.window.close();
});

const mealKey = 'split-the-cost.meals.v1';
function savedMeal(window) { return JSON.parse(window.localStorage.getItem(mealKey))[0]; }
function transferButton($, index = 0) { return [...$('#reimbursement-tracker').querySelectorAll('[data-transfer-id]')][index]; }

test('tracker requires saving, auto-saves Paid and Undo, and preserves latest timestamps', () => {
  const { dom, window, $ } = page();
  $('#demo-meal').click();
  assert.match($('#reimbursement-tracker').textContent, /Save this meal/);
  assert.equal(transferButton($), undefined);
  $('#save-meal').click();
  assert.match($('#reimbursement-tracker').textContent, /Total reimbursements\$32.20 USD/);
  assert.match($('#reimbursement-tracker').textContent, /Not started/);
  const original = savedMeal(window), button = transferButton($), id = button.dataset.transferId;
  button.click();
  // A repeated event from the detached old button cannot count payment twice.
  button.click();
  let record = savedMeal(window);
  assert.equal(record.settlement.transfers[0].id, id);
  assert.ok(record.settlement.transfers[0].completedAt);
  assert.deepEqual(record.data, original.data);
  assert.match($('#reimbursement-tracker').textContent, /Completed\$16.10 USDRemaining\$16.10 USD/);
  assert.match($('#reimbursement-tracker').textContent, /Hank: Nothing to pay · Awaiting \$16.10 USD/);
  assert.match($('#reimbursement-tracker').textContent, /Emelie: Paid/);
  assert.match($('#reimbursement-tracker').textContent, /Alyssa: Unpaid/);
  assert.equal(window.document.activeElement.dataset.transferId, id);
  transferButton($).click();
  record = savedMeal(window);
  assert.equal(record.settlement.transfers[0].completedAt, null);
  assert.ok(record.settlement.transfers[0].lastCompletedAt);
  assert.ok(record.settlement.transfers[0].lastUndoneAt);
  assert.match($('#reimbursement-tracker').textContent, /Last undone/);
  assert.equal($('#tip-percentage').disabled, false);
  assert.equal($('[data-pay-all]').disabled, false);
  dom.window.close();
});

test('reimbursements survive reopening and simulated browser refresh without regenerating IDs', () => {
  const { dom, window, $ } = page();
  $('#demo-meal').click(); $('#save-meal').click(); transferButton($).click();
  const before = savedMeal(window);
  $('#new-meal').click(); $('[data-panel="history-panel"]').click(); $('#history-list button').click();
  assert.equal(transferButton($).textContent, 'Undo');
  assert.equal($('#tip-percentage').disabled, true);
  assert.deepEqual(savedMeal(window).settlement, before.settlement);
  const fresh = page();
  fresh.window.localStorage.setItem(mealKey, window.localStorage.getItem(mealKey));
  fresh.$('[data-panel="history-panel"]').click(); fresh.$('#history-list button').click();
  assert.equal(transferButton(fresh.$).textContent, 'Undo');
  assert.equal(fresh.$('#tip-percentage').disabled, true);
  assert.deepEqual(savedMeal(fresh.window).settlement, before.settlement);
  fresh.dom.window.close(); dom.window.close();
});

test('completed transfers lock financial controls and reject synthetic financial events', () => {
  const { dom, window, $, input } = page();
  $('#demo-meal').click(); $('#save-meal').click(); transferButton($).click();
  const before = window.localStorage.getItem(mealKey);
  for (const selector of ['#bill-amount', '#bill-currency', '#tip-percentage', '#num-people', '#split-mode', '#track-payments', '#share-0', '#paid-0', '[data-pay-all]', '#add-item', '#undo-item', '#fill-percentages', '[data-price]', '[data-select-all]', '[data-clear]', '[data-remove]', '.item-row input[type="checkbox"]']) {
    assert.equal($(selector).disabled, true, selector);
  }
  assert.equal($('#save-draft').disabled, true);
  assert.equal($('#meal-title').disabled, false);
  assert.equal($('#person-0').disabled, false);
  assert.equal($('[id^="item-name"]').disabled, false);
  input('#tip-percentage', '99');
  assert.equal($('#tip-percentage').value, '15');
  input('#num-people', '1');
  assert.equal($('#num-people').value, '3');
  const row = $('.item-row');
  row.querySelector('[data-remove]').dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  assert.equal(window.document.querySelectorAll('.item-row').length, 3);
  $('#save-draft').onclick();
  assert.equal(window.localStorage.getItem(mealKey), before);
  dom.window.close();
});

test('renaming and display conversion preserve IDs and progress; dirty edits suspend actions', async () => {
  const { dom, window, $, input } = page();
  $('#demo-meal').click(); $('#save-meal').click(); transferButton($).click();
  const before = savedMeal(window).settlement;
  input('#person-1', '<b>Renamed</b>'); input('#meal-title', 'Renamed dinner');
  assert.equal(transferButton($).disabled, true);
  assert.match($('#reimbursement-tracker').textContent, /Save your changes/);
  assert.equal($('#reimbursement-tracker b'), null);
  $('#save-meal').click();
  $('[data-currency="TWD"]').click();
  assert.match($('#reimbursement-tracker').textContent, /\$16.10 USD/);
  assert.equal(transferButton($).disabled, true);
  $('#save-meal').click();
  assert.deepEqual(savedMeal(window).settlement, before);
  assert.equal(transferButton($).disabled, false);
  $('#copy-summary').click(); await new Promise(resolve => setImmediate(resolve));
  assert.match($('#copy-fallback').value, /Reimbursement progress \(USD\): In progress/);
  assert.match($('#copy-fallback').value, /Remaining: \$16.10 USD/);
  dom.window.close();
});

test('financial edits replace an unpaid plan only on successful save', () => {
  const { dom, window, $, input } = page();
  $('#demo-meal').click(); $('#save-meal').click(); transferButton($).click(); transferButton($).click();
  const before = savedMeal(window).settlement;
  input('#tip-percentage', '20');
  assert.equal(transferButton($).disabled, true);
  assert.deepEqual(savedMeal(window).settlement, before);
  input('#paid-0', '60'); $('#save-meal').click();
  const after = savedMeal(window).settlement;
  assert.notEqual(after.planId, before.planId);
  assert.ok(after.transfers.every(t => t.completedAt === null));
  assert.match($('#reimbursement-tracker').textContent, /Total reimbursements\$33.60 USD/);
  dom.window.close();
});

test('storage failures do not show false completion or discard payment records', () => {
  const { dom, window, $ } = page();
  $('#demo-meal').click(); $('#save-meal').click();
  const before = window.localStorage.getItem(mealKey), setItem = window.Storage.prototype.setItem;
  window.Storage.prototype.setItem = () => { throw new Error('Quota exceeded'); };
  transferButton($).click();
  assert.match($('#action-status').textContent, /Could not update reimbursement: Quota/);
  assert.equal(transferButton($).textContent, 'Mark paid');
  assert.equal(transferButton($).disabled, false);
  assert.equal(window.localStorage.getItem(mealKey), before);
  window.Storage.prototype.setItem = setItem;
  transferButton($).click();
  assert.equal(transferButton($).textContent, 'Undo');
  dom.window.close();
});

test('stale tabs cannot overwrite newer reimbursements and History reopens latest data', () => {
  const { dom, window, $ } = page();
  $('#demo-meal').click(); $('#save-meal').click();
  const records = JSON.parse(window.localStorage.getItem(mealKey));
  const t = records[0].settlement.transfers[0];
  t.completedAt = t.lastCompletedAt = '2026-12-02T14:00:00.000Z';
  window.localStorage.setItem(mealKey, JSON.stringify(records));
  // Guard works even if the storage event has not arrived yet.
  transferButton($).click();
  assert.match($('#action-status').textContent, /another tab/);
  assert.equal(transferButton($).disabled, true);
  assert.equal(savedMeal(window).settlement.transfers[0].completedAt, t.completedAt);
  $('[data-panel="history-panel"]').click(); $('#history-list button').click();
  assert.equal(transferButton($).textContent, 'Undo');
  window.localStorage.removeItem(mealKey);
  window.dispatchEvent(new window.StorageEvent('storage', { key: mealKey }));
  assert.equal(transferButton($).disabled, true);
  assert.equal($('#save-meal').disabled, true);
  assert.equal($('#save-draft').disabled, true);
  dom.window.close();
});

test('legacy meal opens read-only until explicit save initializes reimbursement tracking', () => {
  const { dom, window, $ } = page();
  $('#demo-meal').click(); $('#save-meal').click();
  const records = JSON.parse(window.localStorage.getItem(mealKey)); delete records[0].settlement;
  window.localStorage.setItem(mealKey, JSON.stringify(records));
  $('#new-meal').click(); $('[data-panel="history-panel"]').click(); $('#history-list button').click();
  assert.equal(savedMeal(window).settlement, undefined);
  assert.match($('#reimbursement-tracker').textContent, /Save this meal/);
  $('#save-meal').click();
  assert.ok(savedMeal(window).settlement);
  assert.equal(transferButton($).textContent, 'Mark paid');
  dom.window.close();
});

test('invalid saved plan is preserved and tracking, financial edits and saving are blocked', () => {
  const { dom, window, $ } = page();
  $('#demo-meal').click(); $('#save-meal').click();
  const records = JSON.parse(window.localStorage.getItem(mealKey)); records[0].settlement.transfers[0].cents++;
  const raw = JSON.stringify(records); window.localStorage.setItem(mealKey, raw);
  $('#new-meal').click(); $('[data-panel="history-panel"]').click(); $('#history-list button').click();
  assert.match($('#reimbursement-tracker').textContent, /inconsistent/);
  assert.equal(transferButton($), undefined);
  assert.equal($('#save-meal').disabled, true);
  assert.equal($('#save-draft').disabled, true);
  assert.equal($('#tip-percentage').disabled, true);
  assert.equal(window.localStorage.getItem(mealKey), raw);
  $('#new-meal').click(); assert.equal($('#tip-percentage').disabled, false);
  dom.window.close();
});

test('incomplete restaurant payments are unavailable, zero transfers are valid and deletion warns', () => {
  const { dom, window, $, input } = page();
  $('#demo-meal').click(); input('#paid-0', '10'); $('#save-meal').click();
  assert.equal(savedMeal(window).settlement, null);
  assert.match($('#reimbursement-tracker').textContent, /Settlement unavailable/);
  assert.equal(transferButton($), undefined);
  input('#paid-0', '25.30'); input('#paid-1', '16.10'); input('#paid-2', '16.10'); $('#save-meal').click();
  assert.match($('#reimbursement-tracker').textContent, /No reimbursements needed/);
  assert.match($('#reimbursement-tracker').textContent, /Completed\$0.00 USDRemaining\$0.00 USD/);
  let prompt = ''; window.confirm = message => { prompt = message; return false; };
  $('[data-panel="history-panel"]').click(); $('#history-list .secondary').click();
  assert.match(prompt, /reimbursement records will also be deleted/);
  assert.equal(JSON.parse(window.localStorage.getItem(mealKey)).length, 1);
  dom.window.close();
});

test('all reimbursements settle, rate refresh preserves progress, and undo unlocks restaurant helpers', async () => {
  const { dom, window, $ } = page();
  $('#demo-meal').click(); $('#save-meal').click(); transferButton($).click(); transferButton($, 1).click();
  const plan = savedMeal(window).settlement;
  assert.match($('#reimbursement-tracker').textContent, /Settled/);
  assert.match($('#reimbursement-tracker').textContent, /Completed\$32.20 USDRemaining\$0.00 USD/);
  assert.match($('#reimbursement-tracker').textContent, /Hank: Nothing to pay · Fully received/);
  window.AbortSignal = AbortSignal;
  window.fetch = async () => ({ ok: true, json: async () => ['EUR', 'CAD', 'GBP', 'TWD'].map((quote, i) => ({ base: 'USD', quote, date: '2026-12-02', rate: [0.8, 1.4, 0.7, 32][i] })) });
  $('#refresh-rates').click(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(transferButton($).disabled, true);
  $('#save-meal').click();
  assert.deepEqual(savedMeal(window).settlement, plan);
  transferButton($).click();
  assert.equal($('[data-pay-all]').disabled, true);
  transferButton($, 1).click();
  assert.equal($('[data-pay-all]').disabled, false);
  $('[data-pay-all="1"]').click();
  assert.equal($('#paid-1').value, '57.50');
  assert.equal($('#paid-0').value, '0');
  dom.window.close();
});

test('an undone plan retains timestamps through a draft, reopening and ordinary save', () => {
  const { dom, window, $ } = page();
  $('#demo-meal').click(); $('#save-meal').click(); transferButton($).click(); transferButton($).click();
  const plan = savedMeal(window).settlement;
  $('#save-draft').click(); $('#new-meal').click();
  $('[data-panel="history-panel"]').click(); $('#history-list button').click();
  assert.equal(savedMeal(window).draft, true);
  assert.equal(transferButton($).disabled, true);
  $('#splitter-form').dispatchEvent(new window.Event('submit', { cancelable: true }));
  assert.equal(transferButton($).disabled, true);
  $('#save-meal').click();
  assert.equal(savedMeal(window).draft, undefined);
  assert.deepEqual(savedMeal(window).settlement, plan);
  assert.equal(transferButton($).disabled, false);
  dom.window.close();
});

test('a failed financial update preserves the saved plan until retry succeeds', () => {
  const { dom, window, $, input } = page();
  $('#demo-meal').click(); $('#save-meal').click();
  const before = window.localStorage.getItem(mealKey), setItem = window.Storage.prototype.setItem;
  input('#tip-percentage', '20'); input('#paid-0', '60');
  window.Storage.prototype.setItem = () => { throw new Error('Quota exceeded'); };
  $('#save-meal').click();
  assert.equal(window.localStorage.getItem(mealKey), before);
  assert.equal(transferButton($).disabled, true);
  assert.match($('#action-status').textContent, /Could not save: Quota/);
  window.Storage.prototype.setItem = setItem;
  $('#save-meal').click();
  assert.equal(transferButton($).disabled, false);
  assert.notEqual(savedMeal(window).settlement.planId, JSON.parse(before)[0].settlement.planId);
  dom.window.close();
});
