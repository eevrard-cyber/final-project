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
