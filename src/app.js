// UI coordinator: calculations, storage and networking live in separate files.
const $ = selector => document.querySelector(selector);
const form = $('#splitter-form');
// Validate item groups first, then use native field messages and focus.
form.noValidate = true;
const peopleEditor = createPeopleEditor({ currency: () => $('#bill-currency').value, onNamesChange: updateItemPeople });
const names = peopleEditor.names;
const peopleRows = peopleEditor.render;
const updateLabels = peopleEditor.updateLabels;
let selectedCurrency = 'USD';
let rateState = { rates: { ...usdPerUnit }, label: 'Fixed demo rates (not current market rates)' };
let hasCalculated = false;
let restoring = false;
let currentId = null;
let summary = '';
let latest = null;
let cleanSnapshot = '';
let mealGeneration = 0;
let savedRecord = null;
let currentPlan = null;
let settlementError = '';
let staleMeal = false;
const escapeHtml = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const money = (cents, currency) => new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100);
const inputs = selector => [...document.querySelectorAll(selector)];
function notice(text) { $('#action-status').textContent = text; }
const settlementView = createSettlementView({ container: $('#reimbursement-tracker'), money, onUpdate: updateReimbursement });
const financialControls = '#bill-amount, #bill-currency, #tip-percentage, #num-people, #split-mode, #track-payments, #percentage-inputs input, #payment-rows input, #payment-rows button, #item-rows [data-price], #item-rows input[type="checkbox"], #item-rows button, #add-item, #undo-item, #fill-percentages';
function mealFinancialLocked() {
  return Boolean(settlementError || staleMeal || (currentPlan && SettlementTracker.hasCompleted(currentPlan)));
}
function applyFinancialLock() {
  const locked = mealFinancialLocked();
  inputs(financialControls).forEach(control => {
    if (!control.matches('[data-pay-all]') || locked) control.disabled = locked;
  });
  $('#bill-amount').disabled = locked || $('#split-mode').value === 'items';
  $('#settlement-lock').hidden = !currentPlan || Boolean(settlementError) || !SettlementTracker.hasCompleted(currentPlan);
  $('#save-draft').disabled = locked;
  if (settlementError || staleMeal) $('#save-meal').disabled = $('#copy-summary').disabled = true;
}
function ownershipMessage() {
  if (currentId) {
    try {
      const owner = MealStorage.owner(currentId);
      if (owner) return `Reimbursements are managed in group “${owner.groupName}”. This original tracker is read-only. Its payment statuses are the imported snapshot, not current group progress.`;
    } catch { return 'Cannot verify group ownership. Reimbursement controls are read-only until group storage can be read.'; }
  }
  return '';
}
function refreshSettlementUI() {
  applyFinancialLock();
  let message = ownershipMessage() || settlementError || (staleMeal ? 'This meal changed in another tab. Reopen it from History before continuing.' : '');
  if (!message && currentPlan) message = isDirty() ? 'Saved reimbursement plan. Save your changes before updating reimbursements.' : savedRecord?.draft ? 'Calculate and save this meal before updating reimbursements.' : '';
  if (!message && !currentPlan && $('#track-payments').checked) {
    try {
      SettlementTracker.preview(snapshot());
      message = 'Save this meal to track reimbursements.';
    } catch (error) { message = `Settlement unavailable: ${error.message}`; }
  }
  settlementView({ plan: settlementError ? null : currentPlan, names: names(), message,
    disabled: Boolean(message) || !savedRecord || isDirty() || !latest });
}
function updateReimbursement(id, paid) {
  try {
    if (!savedRecord || savedRecord.draft || !currentPlan || settlementError || staleMeal || isDirty() || !latest) throw new Error('Reopen or save this meal before updating reimbursements.');
    SettlementTracker.assertMatches(currentPlan, snapshot());
    const updated = MealStorage.updateTransfer(savedRecord, id, paid);
    savedRecord = structuredClone(updated); currentPlan = savedRecord.settlement;
    syncMode();
    calculate();
    inputs('[data-transfer-id]').find(button => button.dataset.transferId === id)?.focus();
    notice(paid ? 'Reimbursement marked Paid and saved in this browser.' : 'Reimbursement undone and saved in this browser.');
  } catch (error) {
    if (error.code === 'STALE_MEAL') staleMeal = true;
    refreshSettlementUI(); notice(`Could not update reimbursement: ${error.message}`);
  }
}
// Guard events as well as disabled controls. Locks belong only to this saved meal.
function restoreLockedFinancialFields() {
  const data = savedRecord.data, current = snapshot();
  restoring = true;
  try {
    for (const [selector, value] of Object.entries({ '#bill-amount': data.bill, '#bill-currency': data.currency, '#tip-percentage': data.tip, '#num-people': data.count, '#split-mode': data.mode })) $(selector).value = value;
    peopleRows(data.people.map((person, i) => ({ ...person, name: current.people[i]?.name ?? person.name })));
    restoreItems(data.items.map((item, i) => ({ ...item, name: current.items[i]?.name ?? item.name })));
    $('#track-payments').checked = data.trackPayments;
    syncMode();
  } finally { restoring = false; }
  updateEditingStatus(); if (hasCalculated) calculate();
}
for (const type of ['click', 'input', 'change']) form.addEventListener(type, event => {
  if (restoring || !mealFinancialLocked()) return;
  if (event.target.closest(financialControls)) {
    event.preventDefault(); event.stopImmediatePropagation();
    if (savedRecord && !settlementError && !staleMeal) restoreLockedFinancialFields();
    notice('Financial details are locked for this saved meal.');
  }
}, true);
function syncMode() {
  const mode = $('#split-mode').value;
  for (const [selector, active] of [['#custom-split', mode === 'custom'], ['#items-split', mode === 'items'], ['#payments-panel', $('#track-payments').checked]]) {
    $(selector).hidden = !active;
    $(selector).disabled = !active;
  }
  $('#bill-amount').disabled = mode === 'items';
  $('#bill-amount').hidden = mode === 'items';
  $('label[for="bill-amount"]').hidden = mode === 'items';
  $('#item-total').hidden = mode !== 'items';
  const items = readItems();
  const complete = items.length && items.every(item => Number.isFinite(item.amount) && item.amount >= 0);
  $('#item-total').textContent = complete ? `Bill amount: ${money(Math.round(items.reduce((sum, item) => sum + item.amount, 0) * 100), $('#bill-currency').value)} (calculated from items)` : 'Bill amount is calculated from items. Enter every item price.';
  updateLabels();
  updatePayments();
  applyFinancialLock();
}
// Shared calculation input keeps preview, payment helpers and results consistent.
function calculationOptions(target) {
  return {
    bill: $('#bill-amount').valueAsNumber, tipPercent: $('#tip-percentage').valueAsNumber,
    people: $('#num-people').valueAsNumber, source: $('#bill-currency').value,
    target, rates: rateState.rates,
    percentages: $('#split-mode').value === 'custom' ? inputs('#percentage-inputs input').map(input => input.valueAsNumber) : null
  };
}
function computeCurrent(target) {
  const options = calculationOptions(target);
  return $('#split-mode').value === 'items' ? calculateItemSplit(options, readItems()) : calculateSplit(options);
}
function updatePayments() {
  try {
    const currency = $('#bill-currency').value;
    const total = computeCurrent(currency).totalCents;
    if (inputs('#payment-rows input').some(input => !input.checkValidity())) {
      $('#payment-total').textContent = 'Enter a valid payment for every person. Use 0 for someone who has not paid.';
      inputs('[data-pay-all]').forEach(button => { button.disabled = false; });
      return;
    }
    const paid = inputs('#payment-rows input').reduce((sum, input) => sum + Math.round((input.valueAsNumber || 0) * 100), 0);
    const difference = total - paid;
    $('#payment-total').textContent = `Paid: ${money(paid, currency)} / Total: ${money(total, currency)} — ${difference === 0 ? 'Payments match' : difference > 0 ? `${money(difference, currency)} still unpaid` : `${money(-difference, currency)} overpaid`}`;
    inputs('[data-pay-all]').forEach(button => { button.disabled = false; });
  } catch {
    $('#payment-total').textContent = 'Complete the bill and split details to see the amount to pay.';
    inputs('[data-pay-all]').forEach(button => { button.disabled = true; });
  }
}
function isDirty() { return JSON.stringify(snapshot()) !== cleanSnapshot; }
function updateEditingStatus() {
  $('#save-meal').textContent = currentId ? 'Update meal' : 'Save meal';
  $('#editing-status').textContent = `${currentId ? 'Editing saved meal' : 'New meal'}: ${$('#meal-title').value.trim() || 'Shared meal'}${isDirty() ? ' · Unsaved changes' : currentId ? ' · Saved' : ''}`;
  refreshSettlementUI();
}
function markClean() { cleanSnapshot = JSON.stringify(snapshot()); updateEditingStatus(); }
function historyTotal(record) {
  try {
    const data = record.data;
    const options = { bill: Number(data.bill), tipPercent: Number(data.tip), people: Number(data.count), source: data.currency, target: data.currency, rates: data.rateState.rates, percentages: data.mode === 'custom' ? data.people.map(p => Number(p.percent)) : null };
    const result = data.mode === 'items' ? calculateItemSplit(options, data.items.map(item => ({ amount: Number(item.amount), people: item.peopleText.split(',').map(Number) }))) : calculateSplit(options);
    return `${money(result.totalCents, data.currency)} ${data.currency}`;
  } catch { return 'Total unavailable'; }
}
function showPanel(id) {
  const secondary = id !== 'calculator-panel';
  $('.sidebar').hidden = $('.tags').hidden = secondary;
  $('.content-grid').classList.toggle('secondary-page', secondary);
  inputs('.workspace > section').forEach(panel => { panel.hidden = panel.id !== id; });
  inputs('.tabs button').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.panel === id)));
  if (id === 'history-panel') renderHistory();
}
function invalidate() {
  latest = null;
  summary = '';
  $('#save-meal').disabled = $('#copy-summary').disabled = true;
  $('#copy-fallback').hidden = true;
}
function calculate(focusErrors = false) {
  invalidate();
  $('#form-error').hidden = true;
  if ($('#split-mode').value === 'items' && !validateItems($('#num-people').valueAsNumber, focusErrors)) {
    $('#results').innerHTML = '<h2>RESULTS</h2><p>Check the highlighted meal item.</p>';
    refreshSettlementUI();
    return;
  }
  if (!form.checkValidity()) {
    if (focusErrors) form.reportValidity();
    $('#results').innerHTML = '<h2>Your split</h2><p>Complete the bill details to see updated results.</p>';
    refreshSettlementUI();
    return;
  }
  try {
    if (currentPlan && SettlementTracker.hasCompleted(currentPlan)) SettlementTracker.assertMatches(currentPlan, snapshot());
    const options = calculationOptions(selectedCurrency);
    const result = computeCurrent(selectedCurrency);
    const original = computeCurrent(options.source);
    const friends = names();
    let transfers = null;
    let paymentMessage = '';
    if ($('#track-payments').checked) {
      try { transfers = settlePayments(original.shares, inputs('#payment-rows input').map(input => Math.round(input.valueAsNumber * 100))); }
      catch (error) { paymentMessage = error.message; }
    }
    const settlementLines = transfers?.map(transfer => `${friends[transfer.from]} pays ${friends[transfer.to]} ${money(transfer.cents, options.source)}`) ?? [];
    if (transfers?.length === 0) settlementLines.push('Everyone is settled up.');
    const title = $('#meal-title').value.trim() || 'Shared meal';
    const lines = [title, `Bill: ${money(result.billCents, selectedCurrency)}`, `Tip: ${money(result.tipCents, selectedCurrency)}`, `Total: ${money(result.totalCents, selectedCurrency)}`, ...result.shares.map((share, i) => `${friends[i]}: ${money(share, selectedCurrency)}`)];
    if ($('#split-mode').value === 'items') {
      lines.push('Meal items (original currency):', ...snapshotItems().map(item => `${item.name || 'Meal item'}: ${money(Math.round(Number(item.amount) * 100), options.source)} — ${item.peopleText.split(',').map(number => friends[Number(number.trim()) - 1] || 'Removed person').join(', ')}`));
    }
    if (transfers) lines.push(`${ownershipMessage() ? 'Original meal settlement snapshot' : 'Settlement'} (${options.source}):`, ...settlementLines);
    if (paymentMessage) lines.push(`Settlement pending: ${paymentMessage}`);
    lines.push(`Display: ${selectedCurrency}. ${rateState.label}.`, 'Shares rounded to cents; allocated to match the total.');
    summary = lines.join('\n');
    if (ownershipMessage()) {
      summary += '\n' + ownershipMessage();
    } else if (currentPlan && !settlementError && !staleMeal && currentPlan.financialSignature === SettlementTracker.signature(snapshot())) {
      summary += '\n' + settlementView.summaryLines(currentPlan, friends).join('\n');
    }
    latest = { total: original.totalCents, currency: options.source };
    $('#results').innerHTML = `<h2>RESULTS (${selectedCurrency})</h2>
      <p>Bill: ${money(result.billCents, selectedCurrency)}</p>
      <p>Tip: ${money(result.tipCents, selectedCurrency)}</p>
      <p>Total: ${money(result.totalCents, selectedCurrency)}</p>
      ${result.shares.map((share, i) => `<details class="split-details"><summary>${escapeHtml(friends[i])}: ${money(share, selectedCurrency)}</summary><p>Meal share: ${money(result.billShares[i], selectedCurrency)}</p><p>Tip share: ${money(result.tipShares[i], selectedCurrency)}</p><p>Total: ${money(share, selectedCurrency)}</p></details>`).join('')}
      ${$('#track-payments').checked ? `<h3>${ownershipMessage() ? 'Original settlement snapshot' : 'Who owes whom'} · ${options.source}</h3><p>Restaurant total: ${money(original.totalCents, options.source)}</p>${paymentMessage ? `<p class="error">${escapeHtml(paymentMessage)}</p>` : `<ul>${settlementLines.map(line => `<li>${escapeHtml(line)}</li>`).join('')}</ul>`}` : ''}
      <p class="muted">${escapeHtml(rateState.label)}. Cent rounding keeps all shares equal to the total.</p>`;
    $('#save-meal').disabled = $('#copy-summary').disabled = false;
  } catch (error) {
    $('#form-error').textContent = error.message;
    $('#form-error').hidden = false;
    $('#results').innerHTML = '<h2>Your split</h2><p>Correct the details above to calculate.</p>';
  } finally { refreshSettlementUI(); }
}
function snapshot() {
  return {
    title: $('#meal-title').value, bill: $('#bill-amount').value, currency: $('#bill-currency').value,
    tip: $('#tip-percentage').value, count: $('#num-people').value, mode: $('#split-mode').value,
    people: inputs('#people-rows input').map((input, i) => ({ name: input.value, percent: inputs('#percentage-inputs input')[i].value, paid: inputs('#payment-rows input')[i].value })),
    items: snapshotItems(), trackPayments: $('#track-payments').checked, selectedCurrency,
    rateState: structuredClone(rateState)
  };
}
function restore(data, id = null, draft = false, record = null) {
  if (!data || !Array.isArray(data.people) || !Array.isArray(data.items) || (!draft && (Number(data.count) < 1 || Number(data.count) > 100 || !Number.isInteger(Number(data.count)))) || (!draft && data.people.length !== Number(data.count)) || data.people.some(p => !p || typeof p.name !== 'string') || data.items.some(i => !i || typeof i.peopleText !== 'string') || !['equal', 'custom', 'items'].includes(data.mode) || !Object.hasOwn(usdPerUnit, data.currency) || !Object.hasOwn(usdPerUnit, data.selectedCurrency) || !data.rateState?.rates || !['USD', 'EUR', 'CAD', 'GBP'].every(code => Number.isFinite(data.rateState.rates[code]) && data.rateState.rates[code] > 0)) throw new Error('This saved meal cannot be opened: invalid data.');
  restoring = true;
  try {
    savedRecord = record ? structuredClone(record) : null;
    currentPlan = savedRecord?.settlement ?? null; settlementError = ''; staleMeal = false;
    if (currentPlan) {
      try { SettlementTracker.assertMatches(currentPlan, data); }
      catch { settlementError = 'Reimbursement records are inconsistent. Tracking and saving are disabled; stored data has not been changed.'; }
    }
    for (const [selector, value] of Object.entries({ '#meal-title': data.title, '#bill-amount': data.bill, '#bill-currency': data.currency, '#tip-percentage': data.tip, '#num-people': data.count, '#split-mode': data.mode })) $(selector).value = value;
    const enteredCount = $('#num-people').value;
    if (draft) $('#num-people').value = String(data.people.length || 1);
    peopleRows(data.people);
    $('#num-people').value = enteredCount;
    restoreItems(data.items);
    $('#track-payments').checked = data.trackPayments;
    rateState = structuredClone(data.rateState);
    if (!Number.isFinite(rateState.rates.TWD) || rateState.rates.TWD <= 0) {
      // Older saved meals retain their original rates. TWD requires an explicit refresh.
      delete rateState.rates.TWD;
      rateState.label += ' · TWD unavailable in this saved snapshot; get latest rates to use TWD';
    }
    selectedCurrency = data.selectedCurrency;
    currentId = id;
    mealGeneration++;
    hasCalculated = !draft;
    syncMode(); updateCurrencyButtons(); showRates(); showPanel('calculator-panel');
    if (draft) {
      invalidate(); $('#form-error').hidden = true;
      $('#results').innerHTML = '<h2>RESULTS</h2><p>Draft restored. Complete the details and calculate when ready.</p>';
    } else calculate();
  } finally { restoring = false; }
  if (id) markClean(); else updateEditingStatus();
}
const renderHistory = createHistoryView({
  list: $('#history-list'), storage: MealStorage, totalLabel: historyTotal,
  canOpen: () => !isDirty() || confirm('Open this saved meal? Unsaved changes to the current meal will be replaced.'),
  onOpen: record => {
    const fresh = MealStorage.read().find(meal => meal.id === record.id);
    if (!fresh) throw new Error('This meal was deleted in another tab.');
    restore(fresh.data, fresh.id, fresh.draft, fresh);
    notice(fresh.draft ? 'Draft opened. Continue editing and calculate when ready.' : 'Saved meal opened. Update meal saves changes to this record.');
  },
  onDelete: id => {
    if (currentId === id) {
      currentId = null; savedRecord = currentPlan = null; settlementError = ''; staleMeal = false;
      cleanSnapshot = ''; syncMode(); updateEditingStatus(); if (hasCalculated) calculate();
    }
  },
  onError: error => { notice(error.message); showPanel('calculator-panel'); }
});
function updateCurrencyButtons() {
  inputs('.currency-button').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.currency === selectedCurrency)));
}
function showRates() { $('#rate-status').textContent = rateState.label; }
$('#refresh-rates').onclick = async () => {
  const generation = mealGeneration;
  const button = $('#refresh-rates'); button.disabled = true;
  $('#rate-status').textContent = 'Fetching latest reference rates…';
  try {
    const fetched = await ExchangeRates.fetchLatest();
    if (generation !== mealGeneration) return;
    rateState = fetched; showRates(); updateEditingStatus();
    if (hasCalculated) calculate();
  } catch { if (generation === mealGeneration) $('#rate-status').textContent = `Could not refresh rates. Still using: ${rateState.label}. Try again when connected.`; }
  finally { button.disabled = false; }
};
$('#save-meal').onclick = () => {
  if (!latest) return;
  const id = currentId ?? crypto.randomUUID();
  try {
    if (settlementError || staleMeal) throw new Error('Reopen this meal from History before saving.');
    const data = snapshot();
    let settlement = currentPlan;
    if (settlement && SettlementTracker.hasCompleted(settlement)) SettlementTracker.assertMatches(settlement, data);
    if (!settlement || settlement.financialSignature !== SettlementTracker.signature(data)) {
      settlement = null;
      // Saving valid split results still works when restaurant payments are incomplete.
      if (data.trackPayments) {
        let valid = false;
        try { SettlementTracker.preview(data); valid = true; } catch { /* Keep settlement unavailable. */ }
        if (valid) settlement = SettlementTracker.create(data);
      }
    }
    const updated = MealStorage.save({ id, updatedAt: new Date().toISOString(), data, total: latest.total, currency: latest.currency, settlement }, undefined, savedRecord);
    savedRecord = structuredClone(updated); currentPlan = savedRecord.settlement;
    currentId = id; markClean(); calculate(); notice('Meal saved in this browser. Find it in History.');
  } catch (error) {
    if (error.code === 'STALE_MEAL') staleMeal = true;
    refreshSettlementUI(); notice(`Could not save: ${error.message} Check browser storage availability.`);
  }
};
$('#save-draft').onclick = () => {
  try {
    if (mealFinancialLocked()) throw new Error('This meal cannot replace reimbursement records with a draft.');
    const id = currentId ?? crypto.randomUUID();
    const data = snapshot(), settlement = currentPlan?.financialSignature === SettlementTracker.signature(data) ? currentPlan : null;
    const updated = MealStorage.save({ id, updatedAt: new Date().toISOString(), data, draft: true, settlement }, undefined, savedRecord);
    savedRecord = structuredClone(updated); currentPlan = savedRecord.settlement;
    currentId = id; markClean(); notice('Draft saved in History. You can finish it later.');
  } catch (error) {
    if (error.code === 'STALE_MEAL') staleMeal = true;
    refreshSettlementUI(); notice(`Could not save draft: ${error.message}`);
  }
};
$('#copy-summary').onclick = async () => {
  if (!summary) return;
  const text = summary;
  const generation = mealGeneration;
  try { await navigator.clipboard.writeText(text); if (generation !== mealGeneration) return; notice('Summary copied. Ready to paste into your group chat.'); }
  catch {
    if (generation !== mealGeneration) return;
    $('#copy-fallback').value = text; $('#copy-fallback').hidden = false;
    $('#copy-fallback').focus(); $('#copy-fallback').select();
    notice('Clipboard access unavailable. Copy the selected summary manually.');
  }
};
function resetMeal() {
  restoring = true; mealGeneration++; form.reset(); currentId = null; hasCalculated = false;
  savedRecord = currentPlan = null; settlementError = ''; staleMeal = false;
  peopleRows([]); restoreItems([{}]); syncMode(); showRates(); invalidate();
  $('#results').innerHTML = '<h2>Your split</h2><p>Enter your meal details, then calculate.</p>';
  $('#form-error').hidden = true; notice(''); restoring = false; showPanel('calculator-panel'); markClean();
}
$('#new-meal').onclick = () => { if (!isDirty() || confirm('Start a new meal? Unsaved changes will be replaced.')) resetMeal(); };
$('#demo-meal').onclick = () => {
  if (isDirty() && !confirm('Load the sample meal? Unsaved changes will be replaced.')) return;
  restore({ title: 'Friday dinner', bill: '', currency: 'USD', tip: '15', count: '3', mode: 'items',
    people: [{ name: 'Hank', percent: '', paid: '57.50' }, { name: 'Emelie', percent: '', paid: '0' }, { name: 'Alyssa', percent: '', paid: '0' }],
    items: [{ name: 'Pasta', amount: '20', peopleText: '1' }, { name: 'Pizza', amount: '24', peopleText: '2, 3' }, { name: 'Shared dessert', amount: '6', peopleText: '1, 2, 3' }],
    trackPayments: true, selectedCurrency: 'USD', rateState: { rates: { ...usdPerUnit }, label: 'Fixed demo rates (not current market rates)' }
  }); notice('Sample loaded. Edit it or save your own copy.');
};
$('#fill-percentages').onclick = () => {
  const fields = inputs('#percentage-inputs input');
  if (!fields.length) return;
  const base = Math.floor(10000 / fields.length);
  const remainder = 10000 - base * fields.length;
  fields.forEach((input, i) => { input.value = ((base + (i < remainder ? 1 : 0)) / 100).toFixed(2); });
  form.dispatchEvent(new Event('input', { bubbles: true }));
};
$('#payment-rows').addEventListener('click', event => {
  const button = event.target.closest('[data-pay-all]');
  if (!button) return;
  try {
    const total = computeCurrent($('#bill-currency').value).totalCents;
    inputs('#payment-rows input').forEach((input, i) => { input.value = i === Number(button.dataset.payAll) ? (total / 100).toFixed(2) : '0'; });
    hasCalculated = true;
    form.dispatchEvent(new Event('input', { bubbles: true }));
  } catch (error) { notice(error.message); }
});
window.addEventListener('beforeunload', event => {
  if (isDirty()) { event.preventDefault(); event.returnValue = ''; }
});
window.addEventListener('storage', event => {
  if (event.key === GroupStorage.key || event.key === null) refreshSettlementUI();
  if (!savedRecord || (event.key !== MealStorage.key && event.key !== null)) return;
  try {
    const fresh = MealStorage.read().find(record => record.id === currentId);
    if (JSON.stringify(fresh ?? null) === JSON.stringify(savedRecord)) return;
  } catch { /* Unreadable storage also suspends writes until explicitly reopened. */ }
  staleMeal = true; refreshSettlementUI();
  notice('This meal changed in another tab. Reopen it from History before continuing.');
});
window.addEventListener('meal-ownership-changed', () => { if (hasCalculated) calculate(); else refreshSettlementUI(); });
$('#num-people').addEventListener('input', () => peopleRows());
form.addEventListener('input', () => {
  if (restoring) return;
  syncMode(); updateEditingStatus(); notice(''); $('#form-error').hidden = true;
  if (hasCalculated) calculate();
});
form.addEventListener('submit', event => { event.preventDefault(); hasCalculated = true; calculate(true); });
inputs('.currency-button').forEach(button => button.onclick = () => {
  selectedCurrency = button.dataset.currency; updateCurrencyButtons(); updateEditingStatus(); if (hasCalculated) calculate();
});
inputs('.tabs button').forEach(button => {
  button.setAttribute('aria-controls', button.dataset.panel);
  button.onclick = () => showPanel(button.dataset.panel);
});
peopleRows(); syncMode(); showRates(); showPanel('calculator-panel'); markClean();
