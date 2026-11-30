const form = document.querySelector("#splitter-form");
const results = document.querySelector("#results");

form.addEventListener("submit", (event) => {
  event.preventDefault();

  const values = new FormData(form);
  const bill = Number(values.get("bill-amount"));
  const tipPercent = Number(values.get("tip-percentage"));
  const people = Number(values.get("num-people"));

  const tip = bill * tipPercent / 100;
  const total = bill + tip;
  const perPerson = total / people;

  results.innerHTML = `
    <h2>Results</h2>
    <p>Tip: $${tip.toFixed(2)}</p>
    <p>Total: $${total.toFixed(2)}</p>
    <p>Per person: $${perPerson.toFixed(2)}</p>
  `;
});