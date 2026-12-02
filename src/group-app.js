// Groups use their own forms/state; the single-meal controller keeps navigation.
function createGroupsApp() {
  const panel = document.querySelector('#groups-panel');
  const $ = selector => panel.querySelector(selector);
  const all = selector => [...panel.querySelectorAll(selector)];
  const form = $('#group-expense-form');
  let records = [], current = null, preview = null, cleanEditor = '', stale = false, storageBroken = false, nextItem = 1;
  let settlementPlan = null;
  let importUI = null;
  const money = (cents, currency) => new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100);
  const view = createGroupView({ panel, money, onDeactivate: deactivateMember, onPaid: confirmReimbursement, onUndo: undoReimbursement });
  for (const selector of ['#group-create-form', '#group-member-form', '#group-open-form', '#group-expense-form']) $(selector).noValidate = true;
  const message = text => { $('#group-status').textContent = text; $('#group-error').hidden = true; };
  function report(error) {
    $('#group-status').textContent = '';
    if (['STALE_GROUP', 'STALE_GROUP_PLAN'].includes(error.code)) stale = true;
    if (['GROUP_UNSUPPORTED_VERSION', 'GROUP_STORAGE_READ_FAILED'].includes(error.code)) storageBroken = true;
    if (error.code === 'GROUP_INVALID_DATA') {
      // A rejected form candidate does not imply that saved groups are corrupt.
      try { GroupStorage.read(); } catch { storageBroken = true; }
    }
    $('#group-error').textContent = error.message + (stale || storageBroken ? ' Use Reload saved groups before continuing.' : '');
    if (stale || storageBroken) $('#group-options').open = true;
    $('#group-error').hidden = false; availability();
  }
  function editorSnapshot() {
    return JSON.stringify([...form.querySelectorAll('input, select')].map(field => [field.id, field.dataset.groupItemParticipant ?? '', field.type === 'checkbox' ? field.checked : field.value]));
  }
  const expenseDirty = () => Boolean(current) && editorSnapshot() !== cleanEditor;
  const draftDirty = () => expenseDirty() || Boolean($('#group-member-name').value);
  const allowReplace = () => !draftDirty() || confirm('Replace the unsaved group member or expense details?');
  // Disclosure only: closing a section retains its inputs and existing guards.
  function showEditor(id, open = true) {
    $(`#${id}`).hidden = !open;
    $(`[data-group-editor="${id}"]`).setAttribute('aria-expanded', String(open));
    if (open) $(`#${id}`).querySelector('input:not([disabled]), select:not([disabled])')?.focus();
    updateDraftHint();
  }
  function updateDraftHint() {
    const closedDrafts = [];
    if (expenseDirty() && $('#group-expense-editor').hidden) closedDrafts.push('Add Expense');
    if ($('#group-member-name').value && $('#group-member-editor').hidden) closedDrafts.push('Add Member');
    $('#group-draft-hint').hidden = !closedDrafts.length;
    $('#group-draft-hint').textContent = `Unsaved details in ${closedDrafts.join(' and ')}. Reopen to continue; closing a section does not clear it.`;
  }
  all('[data-group-editor]').forEach(button => { button.onclick = () => {
    const id = button.dataset.groupEditor; showEditor(id, $(`#${id}`).hidden);
  }; });
  all('[data-group-close]').forEach(button => { button.onclick = () => {
    const id = button.dataset.groupClose; showEditor(id, false); $(`[data-group-editor="${id}"]`).focus();
  }; });
  function availability() {
    const blocked = !current || stale || storageBroken;
    const active = current?.data.members.some(member => member.active);
    $('#group-create').disabled = storageBroken;
    $('#group-demo').disabled = storageBroken;
    updateDraftHint();
    $('#group-member-add').disabled = blocked;
    $('#group-member-name').disabled = blocked;
    all('[data-deactivate-member]').forEach(button => { button.disabled = blocked; });
    $('#group-expense-fields').disabled = blocked || !active;
    $('#group-expense-save').disabled = blocked || !preview || preview.snapshot !== editorSnapshot();
    $('#group-expense-help').textContent = !active ? 'Add an active member before entering an expense.' : `All amounts and payer contributions use ${current.data.currency}. Include taxes in the amount or item prices.`;
    view.renderSettlement(current, settlementPlan, { outdated: stale || storageBroken, disabled: blocked || draftDirty(), hasDraft: draftDirty() });
    importUI?.availability();
  }
  function clearPreview() {
    preview = null; view.renderPreview(null); availability();
  }
  function checkbox(parent, label, id, dataKey, value, checked = false) {
    const wrapper = document.createElement('label'); wrapper.className = 'check-label';
    const field = document.createElement('input'); field.type = 'checkbox'; field.id = id; field.dataset[dataKey] = value; field.checked = checked;
    wrapper.append(field, document.createTextNode(label)); parent.append(wrapper); return field;
  }
  function labeledInput(parent, label, id, type, dataKey, memberId) {
    const text = document.createElement('label'); text.htmlFor = id; text.textContent = label;
    const field = document.createElement('input'); field.id = id; field.type = type;
    if (dataKey) field.dataset[dataKey] = memberId;
    if (type === 'number') { field.min = '0'; field.step = '0.01'; }
    parent.append(text, field); return field;
  }
  const participantIds = () => all('[data-group-participant]:checked').map(field => field.dataset.groupParticipant);
  function renderItemChoices(row) {
    const selected = new Set(participantIds()), container = row.querySelector('[data-group-item-choices]');
    container.replaceChildren();
    for (const member of current.data.members) {
      if (!selected.has(member.id) && !row.itemParticipants.has(member.id)) continue;
      const label = view.memberName(current.data, member.id) + (selected.has(member.id) ? '' : ' — not selected for this expense');
      checkbox(container, label, `${row.id}-${member.id}`, 'groupItemParticipant', member.id, row.itemParticipants.has(member.id));
    }
    if (!container.children.length) container.textContent = 'Select expense participants first.';
  }
  function addItem() {
    const row = document.createElement('div'); row.className = 'item-row'; row.id = `group-item-${nextItem++}`; row.itemParticipants = new Set();
    labeledInput(row, 'Item name (optional)', `${row.id}-name`, 'text', 'groupItemName', '').maxLength = 100;
    const price = labeledInput(row, 'Full item price (group currency)', `${row.id}-price`, 'number', 'groupItemPrice', ''); price.required = true;
    const choices = document.createElement('fieldset'), legend = document.createElement('legend'), container = document.createElement('div');
    legend.textContent = 'Who shares this item?'; container.dataset.groupItemChoices = ''; choices.append(legend, container); row.append(choices);
    const remove = document.createElement('button'); remove.type = 'button'; remove.textContent = 'Remove item'; remove.dataset.groupItemRemove = '';
    remove.onclick = () => { row.remove(); clearPreview(); };
    row.append(remove); $('#group-item-rows').append(row); renderItemChoices(row); clearPreview();
  }
  function syncEditor() {
    const mode = $('#group-expense-mode').value;
    $('#group-amount-field').hidden = mode === 'items'; $('#group-expense-amount').disabled = mode === 'items';
    $('#group-items-fields').hidden = mode !== 'items'; $('#group-items-fields').disabled = mode !== 'items';
    for (const field of all('[data-group-percent]')) {
      const selected = participantIds().includes(field.dataset.groupPercent);
      field.parentElement.hidden = mode !== 'custom'; field.disabled = mode !== 'custom' || !selected; field.required = mode === 'custom' && selected;
    }
    for (const field of all('[data-group-contribution]')) {
      const selected = all('[data-group-payer]:checked').some(checkbox => checkbox.dataset.groupPayer === field.dataset.groupContribution);
      field.disabled = !selected; field.required = selected;
    }
    availability();
  }
  function resetEditor(keepMemberName = false) {
    const memberDraft = keepMemberName ? $('#group-member-name').value : '';
    preview = null; form.reset(); $('#group-member-name').value = memberDraft;
    const today = new Date();
    $('#group-expense-date').value = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    $('#group-participants').replaceChildren(); $('#group-payers').replaceChildren(); $('#group-item-rows').replaceChildren();
    if (current) for (const member of current.data.members.filter(member => member.active)) {
      const label = view.memberName(current.data, member.id), row = document.createElement('div'); row.className = 'group-editor-row';
      checkbox(row, label, `group-share-${member.id}`, 'groupParticipant', member.id, true);
      const percent = document.createElement('div'); percent.className = 'group-percent-field';
      const field = labeledInput(percent, `${label} share (%)`, `group-percent-${member.id}`, 'number', 'groupPercent', member.id); field.max = '100';
      row.append(percent); $('#group-participants').append(row);
      const payer = document.createElement('div'); payer.className = 'group-editor-row';
      checkbox(payer, label, `group-payer-${member.id}`, 'groupPayer', member.id);
      const contribution = labeledInput(payer, `${label} paid (${current.data.currency})`, `group-paid-${member.id}`, 'number', 'groupContribution', member.id); contribution.value = '0';
      $('#group-payers').append(payer);
    }
    if (current) addItem();
    view.renderPreview(null); syncEditor(); cleanEditor = editorSnapshot(); availability();
  }
  $('#group-demo').onclick = () => {
    if (!allowReplace()) return;
    try {
      const loaded = GroupStorage.read();
      let sample = loaded.find(record => record.data.sampleTemplate === 'weekend-v1');
      if (!sample) {
        const members = ['Alice', 'Bob', 'Cara'].map(name => ({ id: `group-member-${crypto.randomUUID()}`, name, active: true }));
        const data = { id: `group-${crypto.randomUUID()}`, name: 'Sample weekend trip', currency: 'USD', sampleTemplate: 'weekend-v1', members, expenses: [], reimbursements: [] };
        const date = $('#group-expense-date').value || new Date().toLocaleDateString('sv-SE');
        for (const [title, billCents, participantIds, payerId] of [
          ['Friday dinner', 6000, [members[0].id, members[1].id], members[0].id],
          ['Train tickets', 4000, [members[1].id, members[2].id], members[1].id]
        ]) data.expenses.push({ ...GroupCalculations.calculateExpense(data, { id: `group-expense-${crypto.randomUUID()}`, title, mode: 'equal',
          billCents, tipPercent: 0, participantIds, payments: [{ memberId: payerId, cents: billCents }] }), date });
        sample = GroupStorage.save(data, undefined, null);
      }
      records = loaded; committed(sample); $('#group-create-details').open = false;
      const payer = all('[data-group-payer]')[0];
      if (payer) {
        $('#group-expense-title').value = 'Coffee stop'; $('#group-expense-amount').value = '12'; $('#group-expense-tip').value = '15';
        payer.checked = true;
        all('[data-group-contribution]').find(field => field.dataset.groupContribution === payer.dataset.groupPayer).value = '13.80';
        syncEditor(); clearPreview();
        message('Sample ready: Coffee stop is $12 plus 15% tip ($13.80). Choose Preview expense, then Save expense. Existing sample records are preserved.');
        showEditor('group-expense-editor'); $('#group-expense-preview').focus();
      } else message('Sample group opened. Add an active member to enter another expense. Existing records are preserved.');
    } catch (error) { report(error); }
  };
  function selectRecord(record, keepMemberName = false) {
    if (current?.id !== record?.id) all('[data-group-editor]').forEach(button => showEditor(button.dataset.groupEditor, false));
    current = record; stale = storageBroken = false;
    settlementPlan = record ? GroupSettlement.create(record) : null;
    view.renderSelected(current, current ? GroupCalculations.summarize(current.data).totalExpenseCents : 0);
    view.renderGroups(records, current?.id); resetEditor(keepMemberName);
    importUI?.reset();
    if (current) $('#group-options').open = false;
  }
  function committed(record, keepMemberName = false) {
    const index = records.findIndex(item => item.id === record.id);
    if (index < 0) records.push(record); else records[index] = record;
    selectRecord(record, keepMemberName);
  }
  function refreshList() {
    try {
      const loaded = GroupStorage.read(); records = loaded; storageBroken = false;
      view.renderGroups(records, current?.id);
      if (current && JSON.stringify(records.find(record => record.id === current.id) ?? null) !== JSON.stringify(current)) {
        stale = true; throw Object.assign(new Error('This group changed in another tab.'), { code: 'STALE_GROUP' });
      }
      availability();
    } catch (error) { report(error); }
  }
  function writable() {
    if (!current || stale || storageBroken) throw new Error('Open or reload the group before making changes.');
  }
  function confirmReimbursement(plan, transferId) {
    try {
      writable();
      if (draftDirty()) throw new Error('Save or clear unsaved member and expense details before recording reimbursements.');
      committed(GroupStorage.confirmTransfer(current, plan, transferId));
      message('Reimbursement recorded Paid and saved. Balances and suggestions have been recalculated.');
      $('#group-settlement-heading').focus();
    } catch (error) { report(error); }
  }
  function undoReimbursement(id) {
    try {
      writable();
      if (draftDirty()) throw new Error('Save or clear unsaved member and expense details before undoing a reimbursement.');
      committed(GroupStorage.undoReimbursement(current, id));
      message('Reimbursement undone and saved. The original payment record is preserved.');
      $('#group-settlement-heading').focus();
    } catch (error) { report(error); }
  }
  function validForm(target) {
    if (!target.checkValidity()) { target.reportValidity(); throw new Error('Complete the required fields with valid values.'); }
  }
  $('#group-create-form').addEventListener('submit', event => {
    event.preventDefault();
    try {
      validForm(event.currentTarget);
      const name = $('#group-name').value.trim();
      if (!name) throw new Error('Enter a group name.');
      if (!allowReplace()) return;
      const data = { id: `group-${crypto.randomUUID()}`, name, currency: $('#group-currency').value, members: [], expenses: [], reimbursements: [] };
      const saved = GroupStorage.save(data, undefined, null);
      committed(saved); event.currentTarget.reset(); $('#group-create-details').open = false;
      message('Group created and saved in this browser. Add your members.'); showEditor('group-member-editor');
    } catch (error) { report(error); }
  });
  $('#group-open-form').addEventListener('submit', event => {
    event.preventDefault();
    try {
      if (!allowReplace()) { $('#group-select').value = current?.id ?? ''; return; }
      const id = $('#group-select').value, loaded = GroupStorage.read(), record = loaded.find(record => record.id === id);
      if (!record) throw new Error('Choose a saved group. It may have been removed in another tab.');
      records = loaded; selectRecord(record); message('Group opened. All saved members and expenses are available.');
    } catch (error) { report(error); }
  });
  $('#groups-reload').onclick = () => {
    if (!allowReplace()) return;
    try {
      records = GroupStorage.read(); selectRecord(records.find(record => record.id === current?.id) ?? null);
      message('Saved groups reloaded.');
    } catch (error) { report(error); }
  };
  $('#group-member-form').addEventListener('submit', event => {
    event.preventDefault();
    try {
      writable(); validForm(event.currentTarget);
      const name = $('#group-member-name').value.trim(); if (!name) throw new Error('Enter a member name.');
      if (expenseDirty() && !confirm('Adding a member will replace the unsaved expense. Continue?')) return;
      const data = structuredClone(current.data); data.members.push({ id: `group-member-${crypto.randomUUID()}`, name, active: true });
      committed(GroupStorage.save(data, undefined, current)); message('Member added and saved.'); $('#group-member-name').focus();
    } catch (error) { report(error); }
  });
  function deactivateMember(id) {
    try {
      writable();
      const member = current.data.members.find(member => member.id === id); if (!member?.active) return;
      if (!confirm(`Deactivate ${member.name}? Their history and outstanding balance will remain.${draftDirty() ? ' Unsaved member or expense details will be replaced.' : ''}`)) return;
      const data = structuredClone(current.data); data.members.find(member => member.id === id).active = false;
      committed(GroupStorage.save(data, undefined, current)); message('Member deactivated. Their history and outstanding balance are preserved.');
    } catch (error) { report(error); }
  }
  function readCents(field, label) {
    const value = field.value;
    if (!/^(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$/.test(value)) throw new Error(`${label}: enter a non-negative amount with at most two decimal places.`);
    const [whole, fraction = ''] = value.split('.'), cents = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
    if (!Number.isSafeInteger(cents) || cents > GroupCalculations.MAX_CENTS) throw new Error(`${label}: the amount is too large.`);
    return cents;
  }
  function buildExpense() {
    const title = $('#group-expense-title').value.trim(), date = $('#group-expense-date').value;
    if (!title) throw new Error('Enter an expense title.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < '0001-01-01' || !Number.isFinite(Date.parse(`${date}T00:00:00.000Z`)) || new Date(`${date}T00:00:00.000Z`).toISOString().slice(0, 10) !== date) throw new Error('Enter a valid expense date.');
    const ids = participantIds(), mode = $('#group-expense-mode').value;
    const input = { id: `group-expense-${crypto.randomUUID()}`, title, mode, participantIds: ids, tipPercent: $('#group-expense-tip').valueAsNumber,
      payments: all('[data-group-payer]:checked').map(field => ({ memberId: field.dataset.groupPayer, cents: readCents(all('[data-group-contribution]').find(input => input.dataset.groupContribution === field.dataset.groupPayer), 'Payer contribution') })) };
    if (mode === 'custom') input.percentages = ids.map(id => all('[data-group-percent]').find(field => field.dataset.groupPercent === id).valueAsNumber);
    if (mode === 'items') input.items = all('#group-item-rows > .item-row').map(row => ({ name: row.querySelector('[data-group-item-name]').value.trim(), cents: readCents(row.querySelector('[data-group-item-price]'), 'Item price'), participantIds: [...row.itemParticipants] }));
    else input.billCents = readCents($('#group-expense-amount'), 'Expense amount');
    return { ...GroupCalculations.calculateExpense(current.data, input), date };
  }
  form.addEventListener('submit', event => {
    event.preventDefault(); clearPreview();
    try {
      writable(); syncEditor(); validForm(form);
      const expense = buildExpense(); preview = { expense, snapshot: editorSnapshot(), revision: current.revision };
      view.renderPreview(expense, current.data); availability(); message('Expense preview ready. Review the payers and shares, then save.');
    } catch (error) { report(error); }
  });
  $('#group-expense-save').onclick = () => {
    try {
      writable();
      if (!preview || preview.snapshot !== editorSnapshot() || preview.revision !== current.revision) throw new Error('Preview the current expense before saving.');
      const data = structuredClone(current.data); data.expenses.push(preview.expense);
      committed(GroupStorage.save(data, undefined, current), true); message('Expense saved in this browser.');
      showEditor('group-expense-editor', false); $('[data-group-editor="group-expense-editor"]').focus();
    } catch (error) { report(error); }
  };
  $('#group-expense-clear').onclick = () => { if (!expenseDirty() || confirm('Clear this unsaved expense?')) { resetEditor(true); message('Expense cleared.'); } };
  $('#group-item-add').onclick = () => { if (!stale && !storageBroken && current) addItem(); };
  $('#group-member-name').addEventListener('input', availability);
  for (const type of ['input', 'change']) form.addEventListener(type, event => {
    const field = event.target;
    if (field.matches('[data-group-item-participant]')) {
      const selected = field.closest('.item-row').itemParticipants;
      if (field.checked) selected.add(field.dataset.groupItemParticipant); else selected.delete(field.dataset.groupItemParticipant);
    }
    if (field.matches('[data-group-participant]')) all('#group-item-rows > .item-row').forEach(renderItemChoices);
    syncEditor(); clearPreview(); if (!stale && !storageBroken) message('');
  });
  document.querySelector('[data-panel="groups-panel"]').addEventListener('click', refreshList);
  window.addEventListener('storage', event => { if (event.key === GroupStorage.key || event.key === null) refreshList(); });
  window.addEventListener('beforeunload', event => {
    if (draftDirty() || $('#group-name').value || $('#group-currency').value !== 'USD') { event.preventDefault(); event.returnValue = ''; }
  });
  importUI = createGroupImportUI({ panel, getRecord: () => current, blocked: () => stale || storageBroken,
    hasDraft: draftDirty, onImported: committed });
  view.renderSelected(null); availability();
}
createGroupsApp();
