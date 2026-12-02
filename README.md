# Split The Cost

Split meal bills and shared group expenses, calculate who owes whom, and track completed reimbursements. Split The Cost runs in the browser and saves records locally. It does not send money or require an account.

## Single Meal

- Split evenly, by custom percentages, or by individual/shared items, with participant names and tip calculation.
- Record restaurant payments and track reimbursements with Paid/Undo, completed totals, remaining balances, and outgoing/incoming participant statuses.
- Save calculated meals or unfinished drafts in **History**, reopen them, and copy summaries. Undo item deletion while editing.
- Convert displayed results between USD, EUR, CAD, GBP and TWD. Fixed demo rates apply until **Get latest rates** retrieves [Frankfurter](https://frankfurter.dev/) reference rates; the active source is shown. Reimbursements use the original bill currency.
- **Try a sample** loads a $50 meal plus 15% tip: $57.50 total, split as $25.30, $16.10 and $16.10. **Text** provides three selectable poems with source links.

## Groups & Trips

- Create and reopen named groups, each using one accounting currency: USD, EUR, CAD, GBP or TWD.
- Add members with stable IDs. Deactivation preserves history and outstanding balances while excluding the member from new expenses.
- Add dated expenses with equal, percentage or itemized splits. Select participants independently from multiple payers and their contribution amounts.
- View group totals, member counts, signed balances and consolidated settlement suggestions. New expenses remain available after completed reimbursements.
- **Add Expense**, **Add Member** and **Import Meal** open focused forms. Expand expense rows, member management and reimbursement history for details.
- **Group options** contains group creation, reload and **Try a sample**: a $60 dinner, $40 train expense and ready-to-preview $12 coffee expense with 15% tip. Reopening the sample preserves saved progress.

## Splitting and settlement workflow

**Restaurant payments** are contributions toward the bill. **Reimbursements** are later transfers between participants; suggestions alone never count as completed payments.

### Single meal

1. Enter the bill, participants, split method and tip. Include taxes in the bill or item prices. Custom percentages must total 100%; shared items divide evenly and tip follows each person's share.
2. Enable **Work out who owes whom** and enter restaurant payments totaling the bill including tip.
3. Calculate, then **Save meal** to enable reimbursement tracking. Use **Save draft** for unfinished work when available.
4. Mark a full transfer Paid once it has happened. Use **Undo** only to correct a mistaken confirmation. Reopen the meal from **History** after refreshing.

While any reimbursement is completed, that saved meal's financial inputs and Save draft are locked. Names, titles, display currency and rate refresh remain available. When all transfers are unpaid, financial edits are allowed; saving changed financial inputs replaces the unpaid plan. Imported meals have additional ownership rules below.

### Group expenses

1. Open **Groups & Trips**, create or open a group, and add its members.
2. Choose **Add Expense**. Enter a title, date, split method and amount before tip, or full item prices. Select participants and payers separately; contributions must include tip.
3. Choose **Preview expense**, review contributions and allocations, then **Save expense**. Both must equal the expense total exactly. Changing inputs requires a new preview.
4. Review **Balances & settlement**. Mark a suggested transfer Paid when complete. Expand **Recorded reimbursements** to review history or Undo a mistaken payment record.

Group balances follow:

```text
Net balance = expense contributions − allocated shares
            + completed reimbursements sent − completed reimbursements received
```

Positive means money to receive; negative means money owed. Inactive members remain included. Suggestions are tied to the saved group revision and recalculated after saving; stale and duplicate confirmations are rejected. Group Undo preserves the original amount, direction and completion timestamp, adds an undo timestamp, and excludes the payment from active balances. It does not record a refund.

Shares and settlements use integer cents and preserve totals. All currencies display two decimal places, including TWD. Debt simplification does not guarantee the fewest possible transfers.

## Meal import and ownership

1. Open an existing group and save or clear unfinished member/expense details. Choose **Import Meal**, then **Load saved meals**.
2. Select a saved, calculated meal with valid allocations and complete restaurant payments. Its original currency must match the group's currency.
3. Explicitly map every meal participant to a different active group member. Names never determine identity.
4. Preview the expense, contributions, shares and completed reimbursements. Check the ownership confirmation, then choose **Confirm import**.

Import creates a fixed snapshot with source meal/plan IDs, explicit mappings and reimbursement references. Only currently completed reimbursements transfer, retaining their original amounts, directions and completion timestamps. Unpaid and undone suggestions never become payments; the group generates new suggestions.

After success, the group alone manages reimbursements. The original meal remains in History with read-only reimbursement controls showing its source snapshot, not live group progress. Later source edits do not update the group expense. The same saved meal cannot be imported again into any group, even if its imported expense is voided.

The expense, imported reimbursements and ownership claim are saved together in one group-store write. Import never writes or deletes the source meal. Failed validation, stale records and failed writes do not transfer ownership; concurrent-tab limitations still apply.

## Tech stack and project structure

HTML, CSS and Vanilla JavaScript with ordered deferred scripts, browser localStorage and fetch. There is no backend, frontend framework, build step or runtime package dependency. Tests use Node.js's built-in test runner and jsdom.

| Files | Responsibility |
| --- | --- |
| `index.html`, `styles/main.css` | Forms, content and responsive styling |
| `src/app.js`, `src/calculator.js` | Single Meal workflow, splitting and shared settlement algorithm |
| `src/items.js`, `src/people.js` | Meal item and participant editors |
| `src/storage.js`, `src/history.js` | Saved meals, drafts and History |
| `src/settlement.js`, `src/settlement-view.js` | Single Meal reimbursement plans and display |
| `src/groups.js`, `src/group-settlement.js` | Group accounting and revision-bound settlement |
| `src/group-storage.js` | Versioned group storage, validation and history protection |
| `src/group-app.js`, `src/group-view.js` | Group workflows and rendering |
| `src/group-import.js`, `src/group-import-ui.js` | Import validation, snapshots, mapping and confirmation |
| `src/rates.js`, `src/poetry.js` | Reference-rate requests and poem selection |
| `tests/`, `package.json`, `package-lock.json` | Automated tests and development dependencies |

## Local setup

From the project directory, start a static server with Python 3:

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open [http://127.0.0.1:8000](http://127.0.0.1:8000). No npm installation is needed to use the app. Serve it over HTTP rather than opening `index.html` directly, and reuse the same address to access saved records.

### Tests

Tests require Node.js 22.13+ within the 22.x release line, or Node.js 24+, and npm:

```sh
npm ci
npm test
```

The suite covers calculations, persistence, validation, reimbursement history, imports and UI interactions. Exchange-rate requests use mocked responses rather than the live service.

## Known limitations

- **Local persistence only.** Records belong to the browser profile and origin (protocol, host and port). Switching between `127.0.0.1` and `localhost`, changing ports or using another browser shows different data. Clearing site data removes saved records and ownership claims. There is no cloud sync or backup/export feature.
- **Unsaved input is temporary.** Explicitly save meal drafts. Closing group forms retains inputs in the current page, but group forms/previews are not persisted across refreshes.
- **Use one editing tab at a time.** Snapshot/revision checks and storage events detect conflicts and suspend stale controls, but cannot guarantee conflict-free simultaneous writes. Reload stale groups or reopen meals before continuing; reload older tabs after application updates.
- **Imports cannot transact across stores.** Meals and groups use separate localStorage keys. The source is rechecked just before the group write, but a concurrent source edit in the final check-to-write interval cannot be ruled out. Manually changing stored group data can remove ownership metadata.
- **Storage can fail.** Quota, access restrictions or malformed data can block saves. Errors are surfaced without deliberately clearing saved records; browser storage is not a permanent ledger.
- **One currency per group.** Group accounting does not convert currencies. Single Meal conversion uses demo or daily reference rates, not real-time prices; refreshing rates requires internet access. Changing the original bill currency relabels entered numbers rather than converting them.
- **Limited editing and history.** Group expenses can be added and reviewed, but the UI has no saved-expense editing/removal controls. Reimbursements support full transfers, not partial payments. Single Meal plans retain latest completion/undo timestamps rather than a full audit log. Imported meals have no expense date and display “Date not recorded”; import time is retained separately.

## Original project credits

The original notes credit Emelie with creating the shared repository and initial HTML, JavaScript and CSS implementation. Hank, Alyssa and Suman attended the initial meeting and approved the topic; Suman also suggested an iMessage group for project communication.
