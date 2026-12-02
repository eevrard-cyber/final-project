// Storage errors are surfaced to the UI; never silently erase unreadable records.
const MealStorage = (() => {
  const key = 'split-the-cost.meals.v1';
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
  function save(record, storage = localStorage) {
    const records = read(storage);
    const index = records.findIndex(r => r.id === record.id);
    if (index < 0) records.unshift(record); else records[index] = record;
    storage.setItem(key, JSON.stringify(records));
  }
  function remove(id, storage = localStorage) {
    storage.setItem(key, JSON.stringify(read(storage).filter(r => r.id !== id)));
  }
  return { read, save, remove };
})();
if (typeof module !== 'undefined') module.exports = MealStorage;
