// Group rendering only. Member identity and expense amounts come from saved data.
function createGroupView({ panel, money, onDeactivate, onPaid, onUndo }) {
  const $ = selector => panel.querySelector(selector);
  function element(tag, text = '', parent) {
    const node = document.createElement(tag); node.textContent = text;
    if (parent) parent.append(node); return node;
  }
  function memberName(group, id) {
    const index = group.members.findIndex(member => member.id === id), member = group.members[index];
    if (!member) return 'Unknown member';
    const duplicate = group.members.filter(other => other.name.toLowerCase() === member.name.toLowerCase()).length > 1;
    return `${member.name}${duplicate ? ` (Member ${index + 1})` : ''}${member.active ? '' : ' (inactive)'}`;
  }
  function renderGroups(records, selectedId) {
    const select = $('#group-select'), previous = selectedId ?? select.value;
    select.replaceChildren();
    if (!records.length) { const option = element('option', 'No saved groups yet', select); option.value = ''; }
    for (const record of records) {
      const option = element('option', `${record.data.name} · ${record.data.currency}`, select); option.value = record.id;
    }
    if (records.some(record => record.id === previous)) select.value = previous;
    $('#group-open').disabled = !records.length;
    if (!records.length) $('#group-options').open = true;
  }
  function expenseDetails(parent, expense, group) {
    if (expense.source) element('p', `Imported snapshot: ${expense.source.snapshot.data.title || 'Shared meal'} · Source meal ID: ${expense.source.mealId} · Imported: ${new Date(expense.source.importedAt).toLocaleString()}. The original tracker is read-only; later source edits do not update this expense.`, parent).className = 'muted';
    element('p', `Date: ${expense.date ?? 'Date not recorded'} · Total: ${money(expense.totalCents, group.currency)} ${group.currency}`, parent);
    if (expense.voidedAt !== null) element('p', 'Removed expense — retained for history', parent);
    if (expense.calculation) element('p', `Split: ${{ equal: 'Evenly', custom: 'Custom percentages', items: 'By items' }[expense.calculation.mode]}`, parent);
    element('h4', 'Payers', parent);
    const payers = element('ul', '', parent);
    for (const row of expense.payments) element('li', `${memberName(group, row.memberId)}: ${money(row.cents, group.currency)} ${group.currency}`, payers);
    element('h4', 'Participants and shares (including tip)', parent);
    const shares = element('ul', '', parent);
    for (const row of expense.allocations) element('li', `${memberName(group, row.memberId)}: ${money(row.cents, group.currency)} ${group.currency}`, shares);
    if (expense.calculation?.mode === 'items') {
      element('h4', 'Items', parent);
      const items = element('ul', '', parent);
      for (const item of expense.calculation.items) element('li', `${item.name || 'Expense item'}: ${money(item.cents, group.currency)} — ${item.participantIds.map(id => memberName(group, id)).join(', ')}`, items);
    }
  }
  function renderSelected(record, totalExpenseCents) {
    $('#group-workspace').hidden = !record;
    if (!record) return;
    const group = record.data;
    $('#group-heading').textContent = group.name;
    $('#group-overview').textContent = `${group.expenses.filter(expense => expense.voidedAt === null).length} expenses · Total: ${money(totalExpenseCents, group.currency)} ${group.currency} · ${group.members.length} members (${group.members.filter(member => member.active).length} active)`;
    const list = $('#group-members'); list.replaceChildren();
    if (!group.members.length) element('li', 'No members yet. Add someone below.', list);
    for (const member of group.members) {
      const row = element('li', '', list); row.className = 'group-member-row';
      element('span', `${memberName(group, member.id)} · ${member.active ? 'Active' : 'Inactive'}`, row);
      if (member.active) {
        const button = element('button', 'Deactivate', row); button.type = 'button'; button.dataset.deactivateMember = member.id;
        button.setAttribute('aria-label', `Deactivate ${memberName(group, member.id)}`);
        button.onclick = () => { if (!button.disabled) onDeactivate(member.id); };
      }
    }
    const expenses = $('#group-expenses'); expenses.replaceChildren();
    if (!group.expenses.length) element('p', 'No saved expenses yet.', expenses);
    // Sort a view copy, keeping stored expense order and identity unchanged.
    const recent = group.expenses.map((expense, index) => ({ expense, index })).sort((a, b) =>
      (b.expense.date ?? b.expense.source?.importedAt.slice(0, 10) ?? '').localeCompare(a.expense.date ?? a.expense.source?.importedAt.slice(0, 10) ?? '') || b.index - a.index);
    for (const { expense } of recent) {
      const card = element('details', '', expenses); card.className = 'history-card'; card.dataset.groupExpenseId = expense.id;
      const heading = element('summary', '', card); heading.className = 'group-expense-line';
      const label = element('span', '', heading);
      element('strong', `${expense.title || 'Expense'}${expense.voidedAt !== null ? ' · Removed' : ''}`, label);
      const payers = expense.payments.filter(row => row.cents > 0).map(row => memberName(group, row.memberId)).join(', ') || 'No contribution';
      element('span', `${expense.date ?? 'Date not recorded'} · Paid by ${payers}`, label).className = 'group-expense-meta';
      element('strong', `${money(expense.totalCents, group.currency)} ${group.currency}`, heading).className = 'group-amount';
      expenseDetails(card, expense, group);
    }
  }
  function renderPreview(expense, group) {
    const container = $('#group-expense-summary'); container.replaceChildren(); container.hidden = !expense;
    if (!expense) return;
    element('h4', `Review: ${expense.title}`, container);
    expenseDetails(container, expense, group);
    element('p', 'Check the date, payers, and shares before saving. Changing a field requires a new preview.', container).className = 'muted';
  }
  function renderSettlement(record, plan, { outdated = false, disabled = false, hasDraft = false } = {}) {
    const container = $('#group-settlement');
    const historyOpen = container.querySelector('[data-group-history]')?.open ?? false;
    const notesOpen = container.querySelector('[data-group-settlement-notes]')?.open ?? false;
    container.replaceChildren();
    if (!record || !plan) return;
    const group = record.data, summary = GroupCalculations.summarize(group);
    const amount = cents => `${money(cents, group.currency)} ${group.currency}`;
    $('#group-settlement-summary').textContent = outdated ? 'Last saved status · Reload required' : summary.outstandingCents ? `${plan.transfers.length} suggested ${plan.transfers.length === 1 ? 'transfer' : 'transfers'} to settle${hasDraft ? ' · Saved expenses only' : ''}` : `Settled${hasDraft ? ' · Saved expenses only' : ''}`;
    if (outdated) element('p', 'Superseded plan — these are the last saved balances. Reload saved groups before recording a reimbursement.', container).className = 'settlement-message';
    else if (hasDraft) element('p', 'Save or clear unsaved member and expense details before recording reimbursements.', container).className = 'settlement-message';
    element('p', `${outdated ? 'Last saved outstanding reimbursements' : 'Outstanding reimbursements'}: ${amount(summary.outstandingCents)}`, container).className = 'settlement-status';
    element('h4', outdated ? 'Last saved member balances' : 'Current member balances', container);
    const balances = element('ul', '', container); balances.className = 'group-balances';
    for (const row of summary.members) {
      const meaning = row.balanceCents > 0 ? 'Should receive' : row.balanceCents < 0 ? 'Owes' : 'Settled';
      const item = element('li', '', balances);
      element('span', memberName(group, row.memberId), item);
      const value = element('strong', '', item); value.className = 'group-amount';
      element('span', `${row.balanceCents > 0 ? '+' : ''}${amount(row.balanceCents)}`, value);
      element('span', ` · ${meaning}`, value).className = 'group-balance-meaning';
      item.dataset.balanceMember = row.memberId; item.dataset.balanceCents = String(row.balanceCents);
    }
    element('h4', outdated ? 'Superseded suggestions (not payments)' : 'Suggested transfers (not payments)', container);
    if (!plan.transfers.length) element('p', outdated ? 'No transfers in this superseded plan.' : 'No transfers needed. Current balances are settled.', container);
    const suggestions = element('ul', '', container); suggestions.className = 'reimbursement-list group-suggestions';
    for (const transfer of plan.transfers) {
      const row = element('li', '', suggestions); row.className = 'reimbursement-row';
      element('span', `${memberName(group, transfer.fromId)} → ${memberName(group, transfer.toId)} · ${amount(transfer.cents)} · ${outdated ? 'Superseded' : 'Suggested'}`, row);
      const button = element('button', 'Mark Paid', row); button.type = 'button'; button.dataset.groupTransfer = transfer.id;
      button.disabled = disabled || outdated;
      button.setAttribute('aria-label', `Mark Paid: ${memberName(group, transfer.fromId)} to ${memberName(group, transfer.toId)}, ${amount(transfer.cents)}`);
      button.onclick = () => { if (!button.disabled) { button.disabled = true; onPaid(plan, transfer.id); } };
    }
    const historyDetails = element('details', '', container); historyDetails.className = 'group-secondary'; historyDetails.dataset.groupHistory = ''; historyDetails.open = historyOpen;
    element('summary', `Recorded reimbursements · ${group.reimbursements.length} ${group.reimbursements.length === 1 ? 'record' : 'records'} · ${amount(summary.completedReimbursementCents)} completed`, historyDetails);
    element('p', `Completed, excluding undone records: ${amount(summary.completedReimbursementCents)}. This historical total is separate from the current outstanding balance.`, historyDetails).className = 'muted';
    if (!group.reimbursements.length) element('p', 'No reimbursements recorded yet.', historyDetails);
    const history = element('ul', '', historyDetails); history.className = 'reimbursement-list group-reimbursement-history';
    for (const payment of group.reimbursements) {
      const row = element('li', '', history); row.className = 'reimbursement-row'; row.dataset.reimbursementId = payment.id;
      element('strong', `${memberName(group, payment.fromId)} → ${memberName(group, payment.toId)} · ${amount(payment.cents)} · ${payment.undoneAt === null ? 'Paid' : 'Undone'}`, row);
      element('p', `Completed: ${new Date(payment.completedAt).toLocaleString()}`, row).className = 'muted';
      if (payment.source) element('p', `Imported completed payment from meal ${payment.source.mealId}. Original amount, direction and completion time preserved.`, row).className = 'muted';
      if (payment.undoneAt !== null) element('p', `Undone: ${new Date(payment.undoneAt).toLocaleString()}`, row).className = 'muted';
      if (payment.planRevision) element('p', `Recorded from plan for revision ${payment.planRevision}. That suggestion is historical.`, row).className = 'muted';
      const button = element('button', payment.undoneAt === null ? 'Undo' : 'Undone', row); button.type = 'button'; button.dataset.groupUndo = payment.id;
      button.disabled = disabled || outdated || payment.undoneAt !== null;
      button.setAttribute('aria-label', `Undo reimbursement: ${memberName(group, payment.fromId)} to ${memberName(group, payment.toId)}, ${amount(payment.cents)}`);
      button.onclick = () => { if (!button.disabled) { button.disabled = true; onUndo(payment.id); } };
    }
    element('p', 'Undo corrects a payment recorded by mistake; it does not record a refund. Actual refunds must remain separate payment records. New expenses can be added after reimbursements.', historyDetails).className = 'muted';
    const notes = element('details', '', container); notes.className = 'group-secondary'; notes.dataset.groupSettlementNotes = ''; notes.open = notesOpen;
    element('summary', 'How settlement works', notes);
    element('p', 'Balances include saved expenses and recorded reimbursements. Positive means money to receive; negative means money owed. Suggestions do not record or send money.', notes).className = 'muted';
    element('p', `Plan for saved group revision ${plan.revision}. A new saved revision supersedes these suggestions.`, notes).className = 'muted';
  }
  return { memberName, renderGroups, renderSelected, renderPreview, renderSettlement };
}
