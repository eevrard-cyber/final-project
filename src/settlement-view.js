// Display only: reimbursement calculations and persistence live elsewhere.
function createSettlementView({ container, money, onUpdate }) {
  function text(tag, value, parent = container) {
    const element = document.createElement(tag); element.textContent = value; parent.append(element); return element;
  }
  function summaryLines(plan, names) {
    const progress = SettlementTracker.progress(plan), format = cents => `${money(cents, plan.currency)} ${plan.currency}`;
    const label = id => names[plan.participants.findIndex(p => p.id === id)];
    return [`Reimbursement progress (${plan.currency}): ${progress.status}`,
      `Total reimbursements: ${format(progress.total)}`, `Completed: ${format(progress.completed)}`, `Remaining: ${format(progress.remaining)}`,
      ...plan.transfers.map(t => `${label(t.fromId)} → ${label(t.toId)}: ${format(t.cents)} — ${t.completedAt ? 'Paid' : 'Unpaid'}`)];
  }
  function render({ plan, names = [], message = '', disabled = false }) {
    container.replaceChildren(); container.hidden = !plan && !message;
    if (container.hidden) return;
    text('h3', 'Reimbursement tracker');
    text('p', 'Track transfers between friends after the meal. Restaurant payments remain separate.').className = 'muted';
    if (message) text('p', message).className = 'settlement-message';
    if (!plan) return;
    const progress = SettlementTracker.progress(plan), format = cents => `${money(cents, plan.currency)} ${plan.currency}`;
    text('p', progress.status).className = 'settlement-status';
    const totals = text('dl', ''); totals.className = 'settlement-totals';
    for (const [label, cents] of [['Total reimbursements', progress.total], ['Completed', progress.completed], ['Remaining', progress.remaining]]) {
      text('dt', label, totals); text('dd', format(cents), totals);
    }
    const label = id => names[plan.participants.findIndex(p => p.id === id)] ?? 'Participant';
    const list = text('ul', ''); list.className = 'reimbursement-list';
    for (const transfer of plan.transfers) {
      const row = text('li', '', list); row.className = 'reimbursement-row';
      text('span', `${label(transfer.fromId)} → ${label(transfer.toId)} · ${format(transfer.cents)} · ${transfer.completedAt ? 'Paid' : 'Unpaid'}`, row);
      const button = text('button', transfer.completedAt ? 'Undo' : 'Mark paid', row);
      button.type = 'button'; button.dataset.transferId = transfer.id; button.disabled = disabled;
      button.setAttribute('aria-label', `${transfer.completedAt ? 'Undo payment' : 'Mark paid'}: ${label(transfer.fromId)} to ${label(transfer.toId)}, ${format(transfer.cents)}`);
      button.onclick = () => {
        if (button.disabled) return;
        button.disabled = true;
        onUpdate(transfer.id, transfer.completedAt === null);
      };
      if (transfer.lastCompletedAt) {
        const dates = [`Last completed: ${new Date(transfer.lastCompletedAt).toLocaleString()}`];
        if (transfer.lastUndoneAt) dates.push(`Last undone: ${new Date(transfer.lastUndoneAt).toLocaleString()}`);
        text('small', dates.join(' · '), row).className = 'muted';
      }
    }
    text('h4', 'Participant status');
    const participants = text('ul', ''); participants.className = 'participant-statuses';
    for (const person of progress.participants) {
      const outgoing = person.paymentStatus + (person.remaining ? ` — ${format(person.remaining)} remaining` : '');
      const incoming = person.receivingStatus === 'Awaiting' ? `Awaiting ${format(person.awaiting)}` : person.receivingStatus;
      text('li', `${label(person.id)}: ${outgoing} · ${incoming}`, participants);
    }
    text('p', 'Undo corrects a status marked Paid by mistake; it does not record a refund. Edit this meal in one tab at a time.').className = 'muted';
  }
  render.summaryLines = summaryLines;
  return render;
}
