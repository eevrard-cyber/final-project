// Separate, versioned group documents. Import ownership lives with its snapshot.
const GroupStorage = (() => {
  const calculations = typeof module !== 'undefined' ? require('./groups.js') : GroupCalculations;
  const settlement = typeof module !== 'undefined' ? require('./group-settlement.js') : GroupSettlement;
  const imports = typeof module !== 'undefined' ? require('./group-import.js') : GroupMealImport;
  const key = 'split-the-cost.groups.v1';
  const version = 1;
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const timestamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
  function fail(code, message) { const error = new Error(message); error.code = code; throw error; }
  function invalid(message) { fail('GROUP_INVALID_DATA', `Saved groups are invalid: ${message} Browser data has not been changed.`); }

  // Copy JSON data before validation. Optional undefined object fields may be
  // omitted; lossy conversions (NaN, dates, sparse arrays, functions) are rejected.
  function copyJSON(value, ancestors = new Set()) {
    if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value !== 'object' || ancestors.has(value) ||
        (!Array.isArray(value) && Object.prototype.toString.call(value) !== '[object Object]') || typeof value.toJSON === 'function') {
      invalid('Use finite numbers and plain JSON data without circular references.');
    }
    ancestors.add(value);
    let result;
    if (Array.isArray(value)) {
      result = [];
      for (let i = 0; i < value.length; i++) {
        if (!Object.hasOwn(value, i)) invalid('Sparse arrays are unsupported.');
        result.push(copyJSON(value[i], ancestors));
      }
    } else {
      result = {};
      for (const name of Object.keys(value)) {
        if (value[name] !== undefined) Object.defineProperty(result, name, {
          value: copyJSON(value[name], ancestors), enumerable: true, writable: true, configurable: true
        });
      }
    }
    ancestors.delete(value);
    return result;
  }
  // Ignore object property order when comparing saved snapshots, not array order.
  function canonical(value) {
    if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
    if (object(value)) return `{${Object.keys(value).sort().map(name => `${JSON.stringify(name)}:${canonical(value[name])}`).join(',')}}`;
    return JSON.stringify(value);
  }
  function validateData(data) {
    try {
      calculations.summarize(data);
      settlement.validateReferences(data);
      imports.validateSources(data);
      // Accounting uses stored cent allocations. If editing inputs are present,
      // verify that they reproduce those allocations before preserving them.
      const context = { ...data, members: data.members.map(member => ({ ...member, active: true })), expenses: [], reimbursements: [] };
      const rows = values => canonical(values.slice().sort((a, b) => a.memberId.localeCompare(b.memberId)));
      for (const expense of data.expenses) {
        // Older normalized records have no expense date. New dates are calendar
        // dates (not UTC timestamps) so reopening never shifts them a day.
        if (Object.hasOwn(expense, 'date') && (typeof expense.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(expense.date) ||
            expense.date < '0001-01-01' || !Number.isFinite(Date.parse(`${expense.date}T00:00:00.000Z`)) ||
            new Date(`${expense.date}T00:00:00.000Z`).toISOString().slice(0, 10) !== expense.date)) {
          throw new Error('Enter a valid expense date.');
        }
        if (!Object.hasOwn(expense, 'calculation')) continue;
        const rebuilt = calculations.calculateExpense(context, expense.calculation);
        if (rebuilt.id !== expense.id || rebuilt.title !== expense.title || rebuilt.currency !== expense.currency || rebuilt.totalCents !== expense.totalCents ||
            rows(rebuilt.allocations) !== rows(expense.allocations) || rows(rebuilt.payments) !== rows(expense.payments)) {
          throw new Error('Expense editing inputs do not match its stored financial allocations.');
        }
      }
    } catch (error) { invalid(error.message); }
  }
  function validateRecord(record) {
    if (!object(record) || typeof record.id !== 'string' || !record.id.trim() ||
        !Number.isSafeInteger(record.revision) || record.revision < 1 || !timestamp(record.createdAt) || !timestamp(record.updatedAt) ||
        !object(record.data) || record.id !== record.data.id) invalid('Invalid group record metadata.');
    validateData(record.data);
    try { settlement.validateReferences(record.data, record.revision); } catch (error) { invalid(error.message); }
  }
  function validateDocument(document) {
    if (!object(document)) invalid('Expected a versioned group document.');
    // Stage 1 had no persisted format. Never infer a migration for unversioned
    // records or rewrite an unknown/newer schema as if it were version 1.
    if (document.version !== version) fail('GROUP_UNSUPPORTED_VERSION', 'Saved groups use an unsupported or missing version. Browser data has not been changed.');
    if (!Array.isArray(document.groups)) invalid('Expected an array of group records.');
    document.groups.forEach(validateRecord);
    if (new Set(document.groups.map(record => record.id)).size !== document.groups.length) invalid('Duplicate group IDs.');
    const claims = new Set();
    for (const record of document.groups) for (const expense of record.data.expenses) {
      if (!expense.source) continue;
      if (claims.has(expense.source.mealId)) invalid('A source meal cannot be owned by more than one imported expense.');
      claims.add(expense.source.mealId);
    }
  }
  function readRaw(storage) {
    try { return (storage === undefined ? localStorage : storage).getItem(key); }
    catch (error) { fail('GROUP_STORAGE_READ_FAILED', `Could not read saved groups: ${error.message} Browser data has not been changed.`); }
  }
  function readDocument(storage) {
    const raw = readRaw(storage);
    if (raw === null) return { raw, document: { version, groups: [] } };
    let document;
    try { document = JSON.parse(raw); } catch { invalid('The stored JSON could not be read.'); }
    validateDocument(document);
    return { raw, document };
  }
  function read(storage) { return readDocument(storage).document.groups; }
  function get(id, storage) { return read(storage).find(record => record.id === id) ?? null; }

  function preserveHistory(existing, next) {
    if ((existing.expenses.length || existing.reimbursements.length) && existing.currency !== next.currency) {
      fail('GROUP_HISTORY_CONFLICT', 'The accounting currency cannot change after financial records exist.');
    }
    const expenses = new Map(next.expenses.map(expense => [expense.id, expense]));
    for (const original of existing.expenses) {
      const updated = expenses.get(original.id);
      if (!updated) fail('GROUP_HISTORY_CONFLICT', 'Retain expense history; mark a removed expense as voided.');
      const withoutVoid = value => { const { voidedAt, ...rest } = value; return rest; };
      if ((original.voidedAt !== null && canonical(original) !== canonical(updated)) ||
          (updated.voidedAt !== null && canonical(withoutVoid(original)) !== canonical(withoutVoid(updated)))) {
        fail('GROUP_HISTORY_CONFLICT', 'Voiding an expense must preserve its details; previously voided expenses cannot be rewritten.');
      }
    }
    const payments = new Map(next.reimbursements.map(payment => [payment.id, payment]));
    for (const original of existing.reimbursements) {
      const updated = payments.get(original.id);
      const withoutUndo = value => { const { undoneAt, ...rest } = value; return rest; };
      if (!updated || canonical(withoutUndo(original)) !== canonical(withoutUndo(updated)) ||
          (original.undoneAt !== null && original.undoneAt !== updated.undoneAt)) {
        fail('GROUP_HISTORY_CONFLICT', 'Preserve completed reimbursement amounts, directions, timestamps, and prior undo history.');
      }
    }
  }
  function checkInactiveRoles(existing, next) {
    const inactive = new Set(next.members.filter(member => !member.active).map(member => member.id));
    const oldExpenses = new Map((existing?.expenses ?? []).map(expense => [expense.id, expense]));
    for (const expense of next.expenses) {
      const original = oldExpenses.get(expense.id);
      for (const role of ['allocations', 'payments']) {
        const previous = new Set(original?.[role].map(row => row.memberId));
        if (expense[role].some(row => inactive.has(row.memberId) && !previous.has(row.memberId))) {
          fail('GROUP_HISTORY_CONFLICT', 'Inactive members may retain historical expense roles but cannot be added to new ones.');
        }
      }
    }
  }
  // save(data, storage, expected): pass null to create, or the record returned by
  // read/get/save to update. The expected snapshot is mandatory on every write.
  function saveChecked(data, storage, expected, beforeWrite = null) {
    if (expected === undefined) fail('GROUP_EXPECTED_REQUIRED', 'Provide the last saved group record, or null when creating a group.');
    const { raw, document } = readDocument(storage);
    const nextData = copyJSON(data);
    validateData(nextData);
    const index = document.groups.findIndex(record => record.id === nextData.id);
    const existing = document.groups[index] ?? null;
    const expectedCopy = copyJSON(expected);
    if (canonical(existing) !== canonical(expectedCopy)) fail('STALE_GROUP', 'This group changed in another tab. Reload it before saving.');
    if (existing) preserveHistory(existing.data, nextData);
    try { imports.validateNewSources(existing?.data, nextData); } catch (error) { invalid(error.message); }
    checkInactiveRoles(existing?.data, nextData);
    const now = new Date().toISOString();
    const record = { ...existing, id: nextData.id, revision: existing ? existing.revision + 1 : 1,
      createdAt: existing?.createdAt ?? now, updatedAt: now, data: nextData };
    validateRecord(record);
    if (index < 0) document.groups.push(record); else document.groups[index] = record;
    validateDocument(document);
    const serialized = JSON.stringify(document);
    // Also catch changes to OTHER groups during this save. localStorage has no
    // compare-and-set transaction, so callers must still avoid simultaneous tabs.
    if (beforeWrite) beforeWrite();
    if (readRaw(storage) !== raw) fail('STALE_GROUP', 'Saved groups changed while saving. Reload before trying again.');
    try { (storage === undefined ? localStorage : storage).setItem(key, serialized); }
    catch (error) { fail('GROUP_STORAGE_WRITE_FAILED', `Could not save groups: ${error.message} Previously saved data has not been changed.`); }
    return record;
  }
  function save(data, storage, expected) { return saveChecked(data, storage, expected); }
  function mealOwner(mealId, storage) {
    for (const record of read(storage)) for (const expense of record.data.expenses) {
      // Voiding does not release the claim or reactivate the meal tracker.
      if (expense.source?.mealId === mealId) return { groupId: record.id, groupName: record.data.name, expenseId: expense.id, importedAt: expense.source.importedAt };
    }
    return null;
  }
  function importMeal(record, meal, mapping, preview, storage) {
    const meals = typeof module !== 'undefined' ? require('./storage.js') : MealStorage;
    const checkSource = () => {
      const fresh = meals.read(storage).find(item => item.id === meal.id);
      if (!fresh || canonical(fresh) !== canonical(meal)) fail('STALE_MEAL', 'The source meal changed. Reload it and preview the import again.');
    };
    checkSource();
    if (mealOwner(meal.id, storage)) fail('MEAL_ALREADY_IMPORTED', 'This meal is already managed by a group and cannot be imported again.');
    if (!preview || preview.groupId !== record.id || preview.groupRevision !== record.revision || preview.sourceFingerprint !== JSON.stringify(meal) ||
        canonical(preview.mapping) !== canonical(mapping)) fail('STALE_IMPORT', 'Preview this meal and its current participant mapping before importing.');
    // Rebuild with the preview IDs/timestamp; never trust caller-supplied amounts.
    const ids = [preview.expense.id.replace(/^group-expense-/, ''), ...preview.reimbursements.map(payment => payment.id.replace(/^group-reimbursement-/, ''))];
    const rebuilt = imports.preview(record, meal, mapping, () => ids.shift(), preview.expense.source.importedAt);
    if (canonical(rebuilt) !== canonical(preview)) fail('STALE_IMPORT', 'The import preview no longer matches its source. Preview again.');
    const data = structuredClone(record.data);
    data.expenses.push(rebuilt.expense); data.reimbursements.push(...rebuilt.reimbursements);
    // One group-key write stores expense, payments and ownership together. The
    // meal key is NEVER written here, including on success or failure.
    return saveChecked(data, storage, record, checkSource);
  }
  function confirmTransfer(record, plan, transferId, storage) {
    return save(settlement.complete(record, plan, transferId), storage, record);
  }
  function undoReimbursement(record, paymentId, storage) {
    return save(settlement.undo(record, paymentId), storage, record);
  }
  return { key, version, read, get, save, confirmTransfer, undoReimbursement, mealOwner, importMeal };
})();
if (typeof module !== 'undefined') module.exports = GroupStorage;
