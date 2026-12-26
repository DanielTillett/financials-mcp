const { table, collect } = require('./providers.js');

function ticker(value) {
  if (
    typeof value !== 'string' ||
    !/^[A-Z0-9^][A-Z0-9.=^-]{0,23}$/i.test(value.trim())
  )
    throw new Error('Expected one ticker symbol');
  const symbol = value.trim().toUpperCase();
  // Preserve exchange suffixes such as .L or .AX.
  return symbol.replace(/\.(A|B)$/, '-$1');
}

function symbols(values) {
  if (!Array.isArray(values) || !values.length || values.length > 10)
    throw new Error('Supply 1 to 10 symbols');
  const list = values.map(ticker);
  if (new Set(list).size !== list.length)
    throw new Error('Use distinct symbols');
  return list;
}

async function prices(symbol) {
  const { headers, rows, source } = await table(symbol, 'history/', /^Date$/);
  const column = headers.indexOf('Adj. Close');
  if (column < 0) throw new Error('Adjusted close unavailable');
  const points = new Map();
  for (const row of rows) {
    const time = Date.parse(row[0] + ' UTC');
    const value = Number(row[column].replaceAll(',', ''));
    if (!Number.isFinite(time) || points.has(time))
      throw new Error('Invalid or duplicate trading date');
    points.set(time, Number.isFinite(value) && value > 0 ? value : null);
  }
  return { points, source };
}

function pearson(a, b) {
  const mean = (values) => values.reduce((s, v) => s + v, 0) / values.length;
  const x = mean(a),
    y = mean(b);
  let xx = 0,
    xy = 0,
    yy = 0;
  for (let i = 0; i < a.length; i++) {
    const dx = a[i] - x,
      dy = b[i] - y;
    xx += dx * dx;
    xy += dx * dy;
    yy += dy * dy;
  }
  if (!xx || !yy) throw new Error('Correlation undefined for constant returns');
  return Math.max(-1, Math.min(1, xy / Math.sqrt(xx * yy)));
}

async function correlation(input) {
  const list = symbols(input.split(','));
  if (list.length < 2)
    throw new Error('Provide at least two different tickers');
  const histories = await Promise.all(list.map(prices));
  // Intersect dates before computing returns so both endpoints of each interval match.
  const dates = [...histories[0].points.keys()]
    .filter((d) => histories.every((h) => h.points.get(d) > 0))
    .sort((a, b) => a - b);
  if (dates.length < 4)
    throw new Error('At least four common price dates are required');
  const changes = histories.map(({ points }) =>
    dates.slice(1).map((d, i) => points.get(d) / points.get(dates[i]) - 1),
  );
  const keyed = (fn) => Object.fromEntries(list.map((s, i) => [s, fn(i)]));
  return {
    source: histories.map((h) => h.source),
    metric: 'Pearson correlation of adjusted close returns over common dates',
    dates: dates.map((d) => new Date(d).toISOString().slice(0, 10)),
    observations: dates.length - 1,
    correlationMatrix: keyed((i) =>
      keyed((j) => pearson(changes[i], changes[j])),
    ),
  };
}

async function technicals(symbol) {
  const { points, source } = await prices(symbol);
  const dates = [...points.keys()].sort((a, b) => a - b);
  const close = dates.map((d) => points.get(d));
  if (close.length < 20 || close.includes(null))
    throw new Error('Need 20 complete adjusted prices');
  let gain = 0,
    loss = 0;
  for (let i = 1; i < close.length; i++) {
    const move = close[i] - close[i - 1];
    gain = (i > 14 ? (gain * 13) / 14 : gain) + Math.max(0, move) / 14;
    loss = (i > 14 ? (loss * 13) / 14 : loss) + Math.max(0, -move) / 14;
  }
  return {
    source,
    symbol,
    asOf: new Date(dates.at(-1)).toISOString().slice(0, 10),
    adjustedClose: close.at(-1),
    observations: close.length,
    sma20: close.slice(-20).reduce((a, b) => a + b, 0) / 20,
    rsi14: gain + loss ? (100 * gain) / (gain + loss) : null,
    momentum10Pct: 100 * (close.at(-1) / close.at(-11) - 1),
  };
}

const filters = {
  MarketCap: 'marketCap',
  PE: 'trailingPE',
  DividendYield: 'dividendYieldPct',
  DebtToEquity: 'debtToEquityPct',
  ROE: 'returnOnEquityPct',
  RevenueGrowth: 'revenueGrowthPct',
  Beta: 'beta',
};
const universe = [
  // Mega caps
  'AAPL',
  'MSFT',
  'GOOGL',
  'AMZN',
  'NVDA',
  'META',
  'TSLA',
  'BRK-B',
  'LLY',
  'AVGO',
  // Large caps
  'JPM',
  'V',
  'UNH',
  'JNJ',
  'WMT',
  'XOM',
  'MA',
  'PG',
  'HD',
  'CVX',
  // Tech growth
  'NFLX',
  'ADBE',
  'CRM',
  'ORCL',
  'INTC',
  'AMD',
  'QCOM',
  'CSCO',
  'TXN',
  'AMAT',
  // Finance
  'BAC',
  'WFC',
  'GS',
  'MS',
  'C',
  'AXP',
  'SCHW',
  'BLK',
  'SPGI',
  'CME',
  // Healthcare
  'PFE',
  'ABBV',
  'TMO',
  'ABT',
  'DHR',
  'MRK',
  'BMY',
  'MDT',
  'AMGN',
  'GILD',
  // Consumer
  'KO',
  'PEP',
  'NKE',
  'MCD',
  'SBUX',
  'TGT',
  'COST',
  'LOW',
  'DIS',
  'PYPL',
  // Industrial
  'BA',
  'CAT',
  'MMM',
  'HON',
  'RTX',
  'UPS',
  'FDX',
  'GE',
  'DE',
  'LMT',
];

async function screen(input, summary) {
  let criteria;
  try {
    criteria = JSON.parse(input);
  } catch {
    throw new Error('Expected JSON screening criteria');
  }
  if (!criteria || Array.isArray(criteria) || typeof criteria !== 'object')
    throw new Error('Expected a criteria object');
  const {
    symbols: requested = undefined,
    sectors = [],
    maxResults = 20,
    ...bounds
  } = criteria;
  if (
    !Array.isArray(sectors) ||
    sectors.some((s) => typeof s !== 'string' || !s.trim())
  )
    throw new Error('Invalid sectors');
  if (!Number.isInteger(maxResults) || maxResults < 1 || maxResults > 70)
    throw new Error('Invalid maxResults');
  const checks = Object.entries(bounds).map(([key, value]) => {
    const name = key.slice(3);
    if (
      !/^(min|max)/.test(key) ||
      !Object.hasOwn(filters, name) ||
      !Number.isFinite(value)
    )
      throw new Error(`Invalid filter ${key}`);
    if (bounds['min' + name] > bounds['max' + name])
      throw new Error(`Inverted bounds for ${name}`);
    return (row) => {
      const field = row[filters[name]];
      return (
        Number.isFinite(field) &&
        (key.startsWith('min') ? field >= value : field <= value)
      );
    };
  });
  const list = requested === undefined ? universe : symbols(requested);
  const { rows, warnings } = await collect(list, summary);
  const matches = rows.filter(
    (row) =>
      checks.every((test) => test(row)) &&
      (!sectors.length ||
        sectors.some(
          (s) => s.trim().toLowerCase() === row.sector?.toLowerCase(),
        )),
  );
  return {
    attempted: list.length,
    screened: rows.length,
    matched: matches.length,
    results: matches.slice(0, maxResults),
    warnings,
  };
}
module.exports = { ticker, correlation, technicals, screen };
