// Frankfurter v2 supports TWD. Each quote keeps its reference date.
const ExchangeRates = (() => {
  function parse(data) {
    if (!Array.isArray(data)) throw new Error('Invalid exchange rate response.');
    const rates = { USD: 1 };
    const dates = {};
    for (const code of ['EUR', 'CAD', 'GBP', 'TWD']) {
      const matches = data.filter(row => row?.base === 'USD' && row.quote === code);
      const row = matches[0];
      if (matches.length !== 1 || !Number.isFinite(row.rate) || row.rate <= 0 || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) throw new Error('Incomplete exchange rate response.');
      rates[code] = 1 / row.rate;
      dates[code] = row.date;
    }
    const unique = [...new Set(Object.values(dates))].sort();
    const date = unique.length === 1 ? unique[0] : `${unique[0]} to ${unique.at(-1)}`;
    return { rates, dates, date, label: `Frankfurter reference rates · ${date}` };
  }
  async function fetchLatest(fetcher = fetch) {
    const response = await fetcher('https://api.frankfurter.dev/v2/rates?base=USD&quotes=EUR,CAD,GBP,TWD', { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error('Exchange rate service is unavailable.');
    return parse(await response.json());
  }
  return { parse, fetchLatest };
})();
if (typeof module !== 'undefined') module.exports = ExchangeRates;
