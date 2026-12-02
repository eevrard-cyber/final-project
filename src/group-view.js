// Group rendering only. Member identity and expense amounts come from saved data.
function createGroupView({ panel, money, onDeactivate }) {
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
  }
  function expenseDetails(parent, expense, group) {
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
    $('#group-overview').textContent = `Accounting currency: ${group.currency} · ${group.expenses.filter(expense => expense.voidedAt === null).length} expenses · Total: ${money(totalExpenseCents, group.currency)} ${group.currency}`;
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
    for (const expense of group.expenses) {
      const card = element('details', '', expenses); card.className = 'history-card'; card.dataset.groupExpenseId = expense.id;
      element('summary', `${expense.title || 'Expense'} · ${expense.date ?? 'Date not recorded'} · ${money(expense.totalCents, group.currency)} ${group.currency}`, card);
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
  return { memberName, renderGroups, renderSelected, renderPreview };
}
