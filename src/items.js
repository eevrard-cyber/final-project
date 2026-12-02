// Meal rows own their selections. Keep person numbers in saved data for compatibility.
const itemRows = document.querySelector('#item-rows');
let nextItemId = 1;
let itemPeople = [];
const removedItems = [];
function itemChanged() { itemRows.dispatchEvent(new Event('input', { bubbles: true })); }
function renderItemPeople(row) {
  const container = row.querySelector('[data-choices]');
  container.replaceChildren();
  const numbers = new Set([...itemPeople.map((_, i) => i + 1), ...row.selectedPeople]);
  for (const number of numbers) {
    const label = document.createElement('label');
    label.className = 'check-label';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox'; checkbox.value = String(number);
    checkbox.checked = row.selectedPeople.has(number);
    checkbox.addEventListener('change', () => {
      if (checkbox.checked) row.selectedPeople.add(number); else row.selectedPeople.delete(number);
      itemChanged();
    });
    label.append(checkbox, document.createTextNode(itemPeople[number - 1] ?? `Removed person ${number} — uncheck or restore this person`));
    container.append(label);
  }
  if (!numbers.size) container.textContent = 'Enter the number of people first.';
}
function updateItemPeople(people) {
  if (JSON.stringify(people) === JSON.stringify(itemPeople)) return;
  itemPeople = people;
  [...itemRows.children].forEach(renderItemPeople);
}
function addItem(values = {}) {
  const row = document.createElement('div'); row.className = 'item-row';
  const id = nextItemId++;
  row.selectedPeople = new Set((values.peopleText || '').split(',').filter(value => value.trim()).map(Number));
  row.innerHTML = `<label for="item-name-${id}">Item name</label>
    <input id="item-name-${id}" placeholder="Shared appetizer" maxlength="100">
    <label for="item-price-${id}">Full price (bill currency)</label>
    <input id="item-price-${id}" data-price type="number" min="0" step="0.01" required>
    <fieldset><legend>Who shared this item?</legend><div data-choices></div></fieldset>
    <div class="item-tools"><button type="button" data-select-all>Select all</button><button type="button" data-clear>Clear selection</button></div>
    <p class="item-error" role="status" hidden></p>
    <button type="button" data-remove>Remove item</button>`;
  row.querySelector('[data-remove]').addEventListener('click', () => {
    removedItems.push({ row, index: [...itemRows.children].indexOf(row) });
    row.remove(); document.querySelector('#item-undo').hidden = false; itemChanged();
  });
  row.querySelector('[data-select-all]').addEventListener('click', () => {
    row.selectedPeople = new Set(itemPeople.map((_, index) => index + 1)); renderItemPeople(row); itemChanged();
  });
  row.querySelector('[data-clear]').addEventListener('click', () => {
    row.selectedPeople.clear(); renderItemPeople(row); itemChanged();
  });
  row.querySelector('[id^="item-name"]').value = values.name ?? '';
  row.querySelector('[data-price]').value = values.amount ?? '';
  renderItemPeople(row); itemRows.append(row); itemChanged();
}
function readItems() {
  return [...itemRows.children].map(row => ({ amount: row.querySelector('[data-price]').valueAsNumber, people: [...row.selectedPeople].sort((a, b) => a - b) }));
}
function snapshotItems() {
  return [...itemRows.children].map(row => ({ name: row.querySelector('[id^="item-name"]').value, amount: row.querySelector('[data-price]').value, peopleText: [...row.selectedPeople].sort((a, b) => a - b).join(', ') }));
}
function restoreItems(items) {
  removedItems.length = 0; document.querySelector('#item-undo').hidden = true;
  itemRows.replaceChildren(); items.forEach(addItem);
}
function validateItems(count, focus = false) {
  let first = null;
  [...itemRows.children].forEach((row, index) => {
    const price = row.querySelector('[data-price]');
    const selected = [...row.selectedPeople];
    const name = row.querySelector('[id^="item-name"]').value.trim();
    const label = `Item ${index + 1}${name ? ` (${name})` : ''}`;
    let message = '';
    if (!price.checkValidity()) message = `${label}: enter a valid price with at most two decimal places.`;
    else if (!selected.length) message = `${label}: select at least one person.`;
    else if (selected.some(number => !Number.isInteger(number) || number < 1 || number > count)) message = `${label}: uncheck removed people or restore the group size.`;
    const error = row.querySelector('.item-error');
    error.id = `${price.id}-error`; error.textContent = message; error.hidden = !message;
    row.setAttribute('aria-invalid', String(Boolean(message)));
    price.setAttribute('aria-describedby', error.id);
    if (message && !first) first = { row, field: !price.checkValidity() ? price : row.querySelector('input[type="checkbox"]') };
  });
  if (!itemRows.children.length) {
    document.querySelector('#form-error').textContent = 'Add at least one meal item.';
    document.querySelector('#form-error').hidden = false;
    if (focus) document.querySelector('#add-item').focus();
    return false;
  }
  if (first && focus) {
    first.row.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    first.field?.focus();
  }
  return !first;
}
document.querySelector('#undo-item').addEventListener('click', () => {
  if (!removedItems.length) return;
  const { row, index } = removedItems.pop();
  renderItemPeople(row); itemRows.insertBefore(row, itemRows.children[index] ?? null);
  document.querySelector('#item-undo').hidden = removedItems.length === 0; itemChanged();
});
document.querySelector('#add-item').addEventListener('click', () => addItem());
addItem();
