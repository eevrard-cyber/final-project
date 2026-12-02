// Storage errors are surfaced to the UI; never silently erase unreadable records.
const MealStorage = (() => {
  const tracker = typeof module !== 'undefined' ? require('./settlement.js') : SettlementTracker;
  const key = 'split-the-cost.meals.v1';
  function owner(id, storage = localStorage) {
    const groups = typeof module !== 'undefined' ? require('./group-storage.js') : GroupStorage;
    return groups.mealOwner(id, storage);
  }
  function assertReimbursementsWritable(id, storage) {
    const claim = owner(id, storage);
    if (claim) { const error = new Error(`Reimbursements are managed only in group “${claim.groupName}”. The original meal tracker is read-only.`); error.code = 'MEAL_GROUP_OWNED'; throw error; }
  }
  function paymentHistory(record) {
    return JSON.stringify(record?.settlement?.transfers.filter(transfer => transfer.completedAt || transfer.lastCompletedAt || transfer.lastUndoneAt) ?? []);
  }
  function checkExpected(existing, expected) {
    if (expected !== undefined && JSON.stringify(existing ?? null) !== JSON.stringify(expected)) {
      const error = new Error('This meal changed in another tab. Reopen it from History before saving.');
      error.code = 'STALE_MEAL'; throw error;
    }
  }
  function read(storage = localStorage) {
    const raw = storage.getItem(key);
    if (!raw) return [];
    let records;
    try { records = JSON.parse(raw); } catch { throw new Error('Saved meals could not be read. Browser data has not been changed.'); }
    if (!Array.isArray(records) || records.some(r => !r || typeof r.id !== 'string' || !r.data || typeof r.data.title !== 'string')) {
      throw new Error('Saved meals have an unsupported format. Browser data has not been changed.');
    }
    return records;
  }
  function save(record, storage = localStorage, expected) {
    const records = read(storage);
    const index = records.findIndex(r => r.id === record.id);
    const existing = records[index];
    checkExpected(existing, expected);
    const next = { ...record };
    // Older callers that replace whole records must not drop reimbursement data.
    if (!Object.hasOwn(next, 'settlement') && existing?.settlement) next.settlement = existing.settlement;
    if (paymentHistory(next) !== paymentHistory(existing)) assertReimbursementsWritable(record.id, storage);
    if (existing?.settlement) {
      tracker.assertMatches(existing.settlement, existing.data);
      if (tracker.hasCompleted(existing.settlement) && (next.draft || next.settlement?.planId !== existing.settlement.planId ||
          tracker.signature(next.data) !== existing.settlement.financialSignature)) {
        throw new Error('This saved meal has completed reimbursements. Undo them before changing financial details.');
      }
    }
    if (next.settlement) tracker.assertMatches(next.settlement, next.data);
    if (index < 0) records.unshift(next); else records[index] = next;
    storage.setItem(key, JSON.stringify(records));
    return next;
  }
  function updateTransfer(record, transferId, paid, storage = localStorage) {
    assertReimbursementsWritable(record.id, storage);
    tracker.assertMatches(record.settlement, record.data);
    const settlement = tracker.update(record.settlement, transferId, paid);
    const changed = JSON.stringify(settlement) !== JSON.stringify(record.settlement);
    return save({ ...record, settlement, updatedAt: changed ? new Date().toISOString() : record.updatedAt }, storage, record);
  }
  function remove(id, storage = localStorage, expected) {
    const records = read(storage);
    checkExpected(records.find(r => r.id === id), expected);
    storage.setItem(key, JSON.stringify(records.filter(r => r.id !== id)));
  }
  return { key, read, save, remove, updateTransfer, owner };
})();
if (typeof module !== 'undefined') module.exports = MealStorage;
