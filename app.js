const form    = document.querySelector("#splitter-form");
const results = document.querySelector("#results");

// Currency conversion rates and symbols based on USD
const usdPerUnit = {
  USD: 1,
  EUR: 1.08,
  CAD: 0.74,
  GBP: 1.27
};

const currencySymbols = {
  USD: "$",
  EUR: "€",
  CAD: "CA$",
  GBP: "£"
};

// Default selected currency
let selectedCurrency  = "USD";
const currencyButtons = document.querySelectorAll(".currency-button");

currencyButtons.forEach((button) => {
  button.addEventListener("click", () => {
    selectedCurrency = button.dataset.currency;

    currencyButtons.forEach((currencyButton) => {
      currencyButton.setAttribute(
        "aria-pressed",
        currencyButton === button
      );
    });
  });
});

// Function to convert amounts based on selected currency
function convertCurrency(amountInUSD) {
  const conversionRate = usdPerUnit[selectedCurrency];
  return amountInUSD * conversionRate;
}

form.addEventListener("submit", (event) => {
  event.preventDefault();

// Function to format currency based on selected currency
function formatCurrency(amount) {
  const symbol = currencySymbols[selectedCurrency];
  return `${symbol}${convertCurrency(amount).toFixed(2)}`;
}

  const values     = new FormData(form);
  const bill       = Number(values.get("bill-amount"));
  const tipPercent = Number(values.get("tip-percentage"));
  const people     = Number(values.get("num-people"));

  const tipUsd       = bill * tipPercent / 100;
  const totalUsd     = bill + tipUsd;
  const perPersonUsd = totalUsd / people;

  // Results are displayed in the selected currency
  results.innerHTML = `
    <p>Bill: ${formatCurrency(bill)}</p>
    <p>Tip: ${formatCurrency(tipUsd)}</p>
    <p>Total: ${formatCurrency(totalUsd)}</p>
    <p>Per person: ${formatCurrency(perPersonUsd)}</p>
  `;
});

// Tab switcher
const tabButtons = document.querySelectorAll(".tabs [data-panel]");
const panels     = document.querySelectorAll("#calculator-panel, #text-panel");

tabButtons.forEach((button) => {
  button.addEventListener("click", () => {
    panels.forEach((panel) => {
      panel.hidden = panel.id !== button.dataset.panel;
    });
  });
});