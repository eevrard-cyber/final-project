// History owns DOM rendering; the app supplies navigation and editing actions.
function createHistoryView({ list, storage, totalLabel, canOpen, onOpen, onDelete, onError }) {
  return function renderHistory() {
    list.replaceChildren();
    try {
      const records = storage.read().slice().sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
      if (!records.length) list.textContent = 'No saved meals yet. Save a draft or calculate and save a meal.';
      for (const record of records) {
        const card = document.createElement('article'); card.className = 'history-card';
        const heading = document.createElement('h3'); heading.textContent = record.data.title || 'Shared meal';
        const detail = document.createElement('p');
        const count = Number(record.data.count);
        const group = Number.isInteger(count) && count >= 1 ? `${count} people` : 'Group size not set';
        detail.textContent = `${new Date(record.updatedAt).toLocaleString()} · ${group} · ${record.draft ? 'Draft — not calculated' : totalLabel(record)}`;
        const open = document.createElement('button'); open.textContent = record.draft ? 'Open draft' : 'Open meal';
        open.onclick = () => {
          if (!canOpen()) return;
          try { onOpen(record); } catch (error) { onError(error); }
        };
        const remove = document.createElement('button'); remove.textContent = 'Delete'; remove.className = 'secondary';
        remove.onclick = () => {
          const warning = record.settlement ? ' Its reimbursement records will also be deleted.' : '';
          if (!confirm(`Delete "${record.data.title || 'Shared meal'}" from this browser?${warning}`)) return;
          try { storage.remove(record.id, undefined, record); onDelete(record.id); renderHistory(); }
          catch (error) { detail.textContent = `Could not delete this meal: ${error.message}`; }
        };
        card.append(heading, detail, open, remove); list.append(card);
      }
    } catch (error) { list.textContent = `History unavailable: ${error.message}`; }
  };
}
