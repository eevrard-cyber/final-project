# final-project
Tip and total bill calculator, split evenly or by unique percentages as needed. Currency convertor in progress. Includes bill total, tip percentage, and number of people. 

Contributers

Emelie: Created GitHub shared repository, cloned (final-project-shared) folder and connected to GitHub, created the app.js file, the index.html file, and the style.css file and built the code in these three files.

Hank: Attended initial project meeting and approved topic.

Alyssa: Attended initial project meeting and approved topic.

Suman: Attended initial project meeting and approved topic. Suggested creating an imessage group chat for future project communication.

## Updates

The original description and contributor notes above are preserved. Currency conversion is now implemented; the original “in progress” note describes the initial version.

- Added custom percentages, shared meal items, participant names, and payment settlement.
- Added drafts/history (stored in this browser), copyable summaries, and item deletion undo.
- Added USD, EUR, CAD, GBP and TWD conversion with optional [Frankfurter](https://frankfurter.dev/) reference rates. Fixed demo rates are used until refreshed; the active rate source is shown.
- Preserved the original design and poem; added two poems and a selector. Sources are linked in Text.

## Run locally

From the project folder, start a local server (requires Python 3):

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open http://127.0.0.1:8000. **Try a sample** demonstrates a $50 meal plus 15% tip: $57.50 total, split as $25.30, $16.10 and $16.10.

## Tests (optional)

For development checks only; not required to use the website. Requires Node 22.13+ (22.x) or Node 24+. Run from the project folder:

```sh
npm ci
npm test
```

## Project structure

- `index.html`: forms, page content and poems.
- `styles/main.css`: original styles plus new-feature styles.
- `src/app.js`: calculator workflow; `src/calculator.js`: calculation and settlement.
- `src/items.js`, `src/people.js`: meal-item and participant editors.
- `src/storage.js`, `src/history.js`: saved data and history display.
- `src/rates.js`, `src/poetry.js`: exchange-rate requests and poem selection.
- `tests/`: calculation, service and interaction tests.

Amounts use two decimal places, including TWD; shares add up to the total. Settlement uses the original bill currency. History is local to this browser and URL, not cloud storage; use **Save draft** for unfinished work. Include taxes in prices or the bill total.

## Single Meal Settlement Tracker

1. Calculate a meal with **Work out who owes whom** enabled. Restaurant payments must equal the bill including tip.
2. **Save meal** to enable reimbursement tracking below the results.
3. Use **Mark paid** when a suggested transfer between friends is complete, or **Undo** to correct a mistaken status. Each action saves automatically in this browser. It does not send money.
4. After refreshing, open the meal from **History** to continue. Save any meal edits before changing reimbursement statuses.

The tracker shows the total reimbursements, completed amount, remaining balance, and each participant's outgoing and incoming status. Reimbursements are separate from restaurant payments and always use the original bill currency. Copyable summaries include reimbursement progress.

Once any reimbursement is Paid, that saved meal's financial inputs and Save draft are locked. Names, titles, display currency, and rate refresh remain available. Undo reimbursements only when they were marked Paid by mistake; for a different meal, start a new meal. When all transfers are Unpaid, financial edits are allowed; saving changed financial details replaces the unpaid plan. Ordinary name/title updates preserve transfer IDs and progress.

Older meals remain readable and gain a tracker only when explicitly saved with valid restaurant payments. Inconsistent reimbursement records are preserved and blocked from further saving. Storage failures leave progress unchanged. Edit a meal in one tab at a time: stale-record checks detect conflicting changes, but localStorage cannot guarantee conflict-free simultaneous writes. Clearing browser site data removes saved meals and reimbursements.

`src/settlement.js` owns the single-meal plan and integer-cent progress logic; `src/settlement-view.js` renders it. Optional versioned `settlement` data is stored alongside each existing meal record. Meal participant IDs are local to that plan, separate from any future group member identities. Transfers retain their latest completion and undo timestamps, not a full audit log. Replacing an unpaid plan also replaces those per-plan timestamps. Financial locks apply only to individual saved meals.

## Groups & Trips: groups, members and expenses

1. Open **Groups & Trips**, then create a named group with one accounting currency (USD, EUR, CAD, GBP or TWD). Groups save in this browser, separately from saved meals.
2. Add members. Each receives a stable group-member ID; names do not determine identity. Deactivating a member keeps their history and outstanding balance, while excluding them from new expenses.
3. Enter an expense title and date. For even or percentage splits, enter the amount before tip. For itemized splits, enter each item's full price and select who shared it. Include taxes in the amount or item prices.
4. Select expense participants independently from payers. Select each payer and enter their contribution including tip. A payer need not be a participant. Custom percentages apply to the total including tip and must sum to 100%.
5. Choose **Preview expense** and review the date, total, payers and participant shares. **Save expense** becomes available only for a valid preview; changing any field requires a new preview. Payer contributions must match the expense total exactly.
6. Open saved expense entries to review their details. After refreshing, select the group under **Saved groups** and choose **Open group**.

Expense dates are stored as calendar dates and are not shifted by timezone conversion. Older records without dates display “Date not recorded.” All amounts use two decimals, including TWD. Unsaved expense forms and previews are not stored; group switching and reload ask before replacing them. Failed saves retain entered details, and conflicting tab changes require a reload. Browser site-data deletion removes groups and expenses; use one editing tab at a time.

`src/groups.js` provides pure calculations; `src/group-storage.js` owns the versioned group store; `src/group-view.js` and `src/group-app.js` handle the separate group interface. The original calculator and Single Meal Settlement Tracker continue to use their existing forms and storage. Group settlement controls and saved-meal imports are not part of this stage.
