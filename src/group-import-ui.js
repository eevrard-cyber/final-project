// Import has a separate preview; it never changes the single-meal form.
function createGroupImportUI({ panel, getRecord, blocked, hasDraft, onImported }) {
  const $ = selector => panel.querySelector(selector);
  let meals = [], source = null, preview = null;
  const money = cents => new Intl.NumberFormat('en-US', { style: 'currency', currency: getRecord().data.currency }).format(cents / 100);
  const status = text => { $('#group-import-status').textContent = text; };
  function availability() {
    const unavailable = !getRecord() || blocked() || hasDraft();
    $('#group-import-preview').disabled = unavailable || !source;
    $('#group-import-confirm').disabled = unavailable || !preview || !$('#group-import-agree').checked;
    if (hasDraft()) status('Save or clear unsaved member and expense details before importing.');
  }
  function invalidate() {
    preview = null; $('#group-import-summary').replaceChildren(); $('#group-import-agree').checked = false; availability();
  }
  function showSource() {
    source = meals.find(meal => meal.id === $('#group-import-meal').value) ?? null;
    $('#group-import-mapping').replaceChildren(); invalidate(); status('');
    if (!source) return;
    try {
      const info = GroupMealImport.inspect(source);
      if (MealStorage.owner(source.id)) throw new Error('This meal already belongs to a group.');
      if (source.currency !== getRecord().data.currency) throw new Error('The meal currency must match the group accounting currency.');
      for (const person of info.participants) {
        const label = document.createElement('label'), select = document.createElement('select');
        label.textContent = `${person.name}: group member`; select.dataset.importParticipant = person.id;
        select.id = `import-${person.id}`; label.htmlFor = select.id;
        select.append(new Option('Choose a member explicitly', ''));
        for (const [index, member] of getRecord().data.members.entries()) if (member.active) select.append(new Option(`${member.name} (Member ${index + 1})`, member.id));
        select.onchange = invalidate; $('#group-import-mapping').append(label, select);
      }
    } catch (error) { source = null; status(error.message); }
    availability();
  }
  function reset() {
    meals = []; source = null; $('#group-import-meal').replaceChildren(new Option('Load and select a saved meal', ''));
    $('#group-import-mapping').replaceChildren(); invalidate(); status('');
  }
  $('#group-import-load').onclick = () => {
    try {
      meals = MealStorage.read().filter(meal => !meal.draft);
      $('#group-import-meal').replaceChildren(new Option('Select a saved meal', ''));
      for (const meal of meals) $('#group-import-meal').append(new Option(`${meal.data.title || 'Shared meal'} · ${meal.currency} · ${meal.id}`, meal.id));
      showSource(); if (!meals.length) status('No saved, calculated meals. Calculate and save a meal first.');
    } catch (error) { reset(); status(error.message); }
  };
  const mapping = () => [...panel.querySelectorAll('[data-import-participant]')].map(field => ({ participantId: field.dataset.importParticipant, memberId: field.value }));
  const writable = () => { if (!getRecord() || blocked() || hasDraft()) throw new Error('Open a current group and save or clear unsaved details before importing.'); };
  $('#group-import-meal').onchange = showSource;
  $('#group-import-agree').onchange = availability;
  $('#group-import-preview').onclick = () => {
    invalidate();
    try {
      writable(); preview = GroupMealImport.preview(getRecord(), source, mapping());
      const summary = $('#group-import-summary'), heading = document.createElement('h4');
      heading.textContent = `${preview.expense.title} → ${getRecord().data.name}: ${money(preview.expense.totalCents)}`; summary.append(heading);
      const memberName = id => getRecord().data.members.find(member => member.id === id).name;
      for (const person of preview.participants) {
        const p = document.createElement('p'), target = mapping().find(row => row.participantId === person.id).memberId;
        p.textContent = `${person.name} → ${memberName(target)}: paid restaurant ${money(person.paidCents)}; allocated share ${money(person.shareCents)}.`; summary.append(p);
      }
      for (const payment of preview.reimbursements) {
        const p = document.createElement('p'); p.textContent = `Completed reimbursement: ${memberName(payment.fromId)} → ${memberName(payment.toId)}: ${money(payment.cents)} · ${payment.completedAt}`; summary.append(p);
      }
      const p = document.createElement('p'); p.textContent = `${preview.completedCount} completed reimbursements will transfer. ${preview.unpaidCount} unpaid or undone suggestions will not transfer as payments. This is a fixed snapshot; the original tracker becomes read-only. Review and confirm below.`; summary.append(p);
      status('Preview ready. No data has been saved.'); availability();
    } catch (error) { preview = null; status(error.message); availability(); }
  };
  $('#group-import-confirm').onclick = () => {
    let record;
    try {
      writable(); if (!preview || !$('#group-import-agree').checked) throw new Error('Preview the import and explicitly confirm ownership transfer first.');
      record = GroupStorage.importMeal(getRecord(), source, mapping(), preview);
    } catch (error) {
      invalidate(); status(`Import failed: ${error.message} Reload saved meals and the group before retrying.`); return;
    }
    // Once the write succeeds, a rendering error must not be reported as a
    // failed transaction or invite a duplicate retry. Notify the source anyway.
    window.dispatchEvent(new Event('meal-ownership-changed'));
    try {
      onImported(record);
      status('Meal imported and saved. Reimbursements are now managed only in this group. The original meal remains in History.');
    } catch { invalidate(); status('Import was saved and ownership transferred. Reload saved groups to display the saved result.'); }
  };
  reset(); return { reset, availability };
}
