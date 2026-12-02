// Participant editor: preserve entered rows while group size is being edited.
function createPeopleEditor({ currency, onNamesChange }) {
  const $ = selector => document.querySelector(selector);
  const inputs = selector => [...document.querySelectorAll(selector)];
  let personCache = [];
  function names() {
    const raw = inputs('#people-rows input').map((input, i) => input.value.trim() || `Person ${i + 1}`);
    return raw.map((name, i) => raw.filter(other => other.toLowerCase() === name.toLowerCase()).length > 1 ? `${name} (Person ${i + 1})` : name);
  }
  function peopleRows(saved) {
    const count = $('#num-people').valueAsNumber;
    if (saved) personCache = structuredClone(saved);
    else inputs('#people-rows input').forEach((input, i) => {
      personCache[i] = { name: input.value, percent: inputs('#percentage-inputs input')[i]?.value, paid: inputs('#payment-rows input')[i]?.value };
    });
    if (!Number.isInteger(count) || count < 1 || count > 100) return;
    const old = personCache;
    for (const selector of ['#people-rows', '#percentage-inputs', '#payment-rows']) $(selector).replaceChildren();
    for (let i = 0; i < count; i++) {
      const person = old[i] ?? {};
      $('#people-rows').insertAdjacentHTML('beforeend', `<label for="person-${i}">Person ${i + 1}</label><input id="person-${i}" maxlength="60" placeholder="Name (optional)">`);
      $('#percentage-inputs').insertAdjacentHTML('beforeend', `<label for="share-${i}">Person ${i + 1} (%)</label><input id="share-${i}" type="number" min="0" max="100" step="0.01" required>`);
      $('#payment-rows').insertAdjacentHTML('beforeend', `<label for="paid-${i}">Person ${i + 1} paid</label><input id="paid-${i}" type="number" min="0" step="0.01" required value="0"><button type="button" data-pay-all="${i}">Paid the whole bill</button>`);
      $(`#person-${i}`).value = person.name ?? '';
      $(`#share-${i}`).value = person.percent ?? '';
      $(`#paid-${i}`).value = person.paid ?? '0';
    }
    updateLabels();
  }
  function updateLabels() {
    names().forEach((name, i) => {
      $(`label[for="share-${i}"]`).textContent = `${name} (%)`;
      $(`label[for="paid-${i}"]`).textContent = `${name} paid (${currency()})`;
    });
    const sum = inputs('#percentage-inputs input').reduce((total, input) => total + Number(input.value), 0);
    const difference = Math.round((100 - sum) * 100) / 100;
    $('#percentage-total').textContent = `Total: ${sum.toFixed(2)}% / 100% — ${difference === 0 ? 'Ready' : difference > 0 ? `${difference.toFixed(2)}% remaining` : `${(-difference).toFixed(2)}% over`}`;
    onNamesChange(names());
  }

  return { names, render: peopleRows, updateLabels };
}
