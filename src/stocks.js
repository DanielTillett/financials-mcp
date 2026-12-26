const cheerio = require('cheerio');
const Sentiment = require('sentiment');
const { get, yahoo, stockPage, table, collect } = require('./providers.js');
const { ticker, technicals, correlation, screen } = require('./analytics.js');

const percent = (value) => (Number.isFinite(value) ? value * 100 : null);
function required(data, label) {
  if (
    !data ||
    (Array.isArray(data)
      ? !data.length
      : !Object.values(data).some((v) => v != null))
  )
    throw new Error(`${label} unavailable for this symbol`);
  return data;
}
function pricing({ price: p, source, summaryDetail: d }) {
  if (!Number.isFinite(p.regularMarketPrice))
    throw new Error('Missing market price');
  return {
    source,
    symbol: p.symbol,
    name: p.longName || p.shortName,
    currency: p.currency,
    marketState: p.marketState,
    asOf: p.regularMarketTime
      ? new Date(p.regularMarketTime * 1000).toISOString()
      : null,
    price: p.regularMarketPrice,
    change: p.regularMarketChange,
    changePct: percent(p.regularMarketChangePercent),
    previousClose: p.regularMarketPreviousClose,
    open: p.regularMarketOpen,
    high: p.regularMarketDayHigh,
    low: p.regularMarketDayLow,
    volume: p.regularMarketVolume,
    marketCap: p.marketCap,
    fiftyTwoWeekHigh: d?.fiftyTwoWeekHigh,
    fiftyTwoWeekLow: d?.fiftyTwoWeekLow,
    fiftyDayAverage: d?.fiftyDayAverage,
    twoHundredDayAverage: d?.twoHundredDayAverage,
  };
}
async function summary(symbol) {
  return summaryFields(await yahoo(symbol));
}
function summaryFields(q) {
  const {
    summaryProfile: profile,
    summaryDetail: d = {},
    defaultKeyStatistics: k = {},
    financialData: f = {},
  } = q;
  return {
    ...pricing(q),
    sector: profile?.sector,
    industry: profile?.industry,
    enterpriseValue: k.enterpriseValue,
    trailingPE: d.trailingPE,
    forwardPE: d.forwardPE,
    trailingEPS: k.trailingEps,
    beta: d.beta ?? k.beta,
    dividendYieldPct: percent(d.dividendYield),
    debtToEquityPct: f.debtToEquity,
    returnOnEquityPct: percent(f.returnOnEquity),
    revenueGrowthPct: percent(f.revenueGrowth),
    earningsGrowthPct: percent(f.earningsGrowth),
    sharesOutstanding: k.sharesOutstanding,
    forwardEPS: k.forwardEps,
    priceToBook: k.priceToBook,
    pegRatio: k.pegRatio,
    enterpriseToRevenue: k.enterpriseToRevenue,
    enterpriseToEbitda: k.enterpriseToEbitda,
    dividendRate: d.dividendRate,
    payoutPct: percent(d.payoutRatio),
    exDividendDate: d.exDividendDate
      ? new Date(d.exDividendDate * 1000).toISOString().slice(0, 10)
      : null,
  };
}
async function profile(symbol) {
  const q = await yahoo(symbol);
  const p = required(q.summaryProfile || q.assetProfile, 'Company profile');
  const {
    industry,
    sector,
    website,
    country,
    fullTimeEmployees,
    longBusinessSummary,
  } = p;
  return {
    symbol,
    name: q.price.longName,
    source: q.source,
    ...required(
      {
        industry,
        sector,
        website,
        country,
        fullTimeEmployees,
        longBusinessSummary,
      },
      'Profile fields',
    ),
  };
}
async function analysis(symbol) {
  return yahoo(symbol, 'analysis/');
}
async function estimates(symbol) {
  // Some analysis pages have no quote data, even when the main quote has targets.
  let q;
  try {
    q = await analysis(symbol);
  } catch {
    q = await yahoo(symbol);
  }
  const estimates =
    q.earningsTrend?.trend?.filter(
      (row) =>
        row?.earningsEstimate?.avg != null || row?.revenueEstimate?.avg != null,
    ) ?? [];
  const { targetMeanPrice, targetLowPrice, targetHighPrice } =
    q.financialData ?? {};
  if (
    !estimates.length &&
    !q.financialData?.recommendationKey &&
    !Number.isFinite(q.financialData?.recommendationMean) &&
    ![targetMeanPrice, targetLowPrice, targetHighPrice].some(Number.isFinite)
  ) {
    throw new Error('No estimates, price targets or recommendations available');
  }
  return {
    symbol,
    source: q.source,
    priceCurrency: q.price.currency,
    financialCurrency: q.financialData?.financialCurrency,
    recommendationKey: q.financialData?.recommendationKey,
    recommendationMean: q.financialData?.recommendationMean,
    numberOfAnalysts: q.financialData?.numberOfAnalystOpinions,
    targetMeanPrice,
    targetLowPrice,
    targetHighPrice,
    estimates,
    warnings: estimates.length ? [] : ['No EPS or revenue estimates available'],
  };
}
async function earnings(symbol) {
  const q = await analysis(symbol);
  const rows = required(q.earningsHistory?.history, 'Earnings history');
  const complete = rows.filter(
    (row) => Number.isFinite(row?.quarter) && Number.isFinite(row?.epsActual),
  );
  required(complete, 'Reported earnings');
  const skipped = rows.length - complete.length;
  return {
    symbol,
    source: q.source,
    warnings: skipped ? [`Skipped ${skipped} incomplete earnings periods`] : [],
    history: complete.map((row) => ({
      quarterEnd: new Date(row.quarter * 1000).toISOString().slice(0, 10),
      currency: row.currency,
      actual: row.epsActual,
      estimate: row.epsEstimate,
      difference: row.epsDifference,
      surprisePct: percent(row.surprisePercent),
    })),
  };
}
async function dividends(symbol) {
  const q = await yahoo(symbol);
  const d = q.summaryDetail ?? {};
  const result = {
    symbol,
    source: q.source,
    currency: q.price.currency,
    dividendRate: d.dividendRate,
    dividendYieldPct: percent(d.dividendYield),
    payoutPct: percent(d.payoutRatio),
    exDividendDate: d.exDividendDate
      ? new Date(d.exDividendDate * 1000).toISOString().slice(0, 10)
      : null,
  };
  try {
    result.history = await table(symbol, 'dividend/', /^Ex-Dividend Date$/);
  } catch (error) {
    if (
      result.dividendRate == null &&
      result.dividendYieldPct == null &&
      !result.exDividendDate
    )
      throw error;
    result.warnings = [`Dividend history unavailable: ${error.message}`];
  }
  return result;
}
async function revenue(symbol) {
  const { rows, warnings } = await collect(
    ['segment', 'geography'],
    async (group) => {
      const data = await table(
        symbol,
        `metrics/revenue-by-${group}/`,
        /^Date$/,
      );
      return { group, ...data };
    },
  );
  return { symbol, breakdowns: rows, warnings };
}
async function peers(symbol) {
  const q = await yahoo(symbol);
  const list = [...new Set(q.peers.map((p) => ticker(p.symbol)))]
    .filter((s) => s !== symbol)
    .slice(0, 5);
  if (!list.length)
    throw new Error('No related symbols reported by Yahoo Finance');
  return {
    symbol,
    source: q.source,
    target: summaryFields(q),
    basis: 'Yahoo recommended symbols, not necessarily industry peers',
    ...(await collect(list, summary)),
  };
}
async function news(input, searchType = 'stock') {
  const items = [];
  const sentiment = new Sentiment();
  function add(title, url, published) {
    if (
      !title ||
      !/^https?:\/\//i.test(url) ||
      items.some((item) => item.url === url) ||
      items.length >= 10
    )
      return;
    items.push({
      title,
      url,
      published,
      headlineSentiment: sentiment.analyze(title).score,
    });
  }
  let source;
  if (searchType === 'general') {
    source = 'https://news.google.com/rss/search';
    const xml = await get(source, {
      q: input,
      hl: 'en-US',
      gl: 'US',
      ceid: 'US:en',
    });
    const $ = cheerio.load(xml, { xml: true });
    $('item').each((_, el) =>
      add(
        $(el).find('title').text().trim(),
        $(el).find('link').text().trim(),
        $(el).find('pubDate').text(),
      ),
    );
  } else {
    const page = await stockPage(ticker(input), '');
    source = page.source;
    const $ = page.$;
    $('main h3 a[href]').each((_, el) =>
      add($(el).text().trim(), $(el).attr('href')),
    );
  }
  return { query: input, source, items: required(items, 'News headlines') };
}
const stocks = {
  stock_summary: summary,
  stock_pricing: async (symbol) => pricing(await yahoo(symbol)),
  stock_profile: profile,
  stock_financials: async (symbol) => {
    const q = await yahoo(symbol);
    return {
      symbol,
      source: q.source,
      financials: required(q.financialData, 'Financial ratios and cash flow'),
      revenueAndEarnings: q.earnings?.financialsChart,
    };
  },
  stock_estimates: estimates,
  stock_earnings_history: earnings,
  stock_recommendations: async (symbol) => {
    const q = await yahoo(symbol);
    return {
      symbol,
      source: q.source,
      ratings: required(q.recommendationTrend?.trend, 'Analyst ratings'),
    };
  },
  stock_esg: async (symbol) => {
    const q = await yahoo(symbol);
    const scores = q.esgScores;
    if (!Number.isFinite(scores?.totalEsg))
      throw new Error('Yahoo ESG scores unavailable for this symbol');
    return { symbol, source: q.source, scores };
  },
  stock_dividends: dividends,
  stock_technicals: technicals,
  stock_news: news,
  stock_peers: peers,
  stock_screener: (input) => screen(input, summary),
  stock_correlation: correlation,
  stock_revenue_breakdown: revenue,
  market_indices: () =>
    collect(
      [
        '^GSPC',
        '^IXIC',
        '^DJI',
        '^VIX',
        '^RUT',
        'XLK',
        'XLF',
        'XLV',
        'XLE',
        'XLY',
      ],
      async (symbol) => pricing(await yahoo(symbol)),
    ),
};
module.exports = { stocks };
