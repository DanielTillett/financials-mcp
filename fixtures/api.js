const axios = require('axios');

function script(path, body) {
  return `<script data-url="https://example.org/${path}">${JSON.stringify({ status: 200, body: JSON.stringify(body) })}</script>`;
}
function quote(symbol) {
  const row = {
    price: {
      symbol,
      longName: 'Example company',
      currency: 'USD',
      regularMarketTime: 1700000000,
      regularMarketPrice: { raw: 100 },
      regularMarketChangePercent: { raw: -0.01 },
      marketCap: { raw: 2000000000 },
    },
    summaryProfile: {
      industry: 'Medicine',
      sector: symbol === 'MSFT' ? 'Technology' : 'Healthcare',
      fullTimeEmployees: 100,
    },
    summaryDetail: {
      trailingPE: symbol === 'NONE' ? {} : { raw: symbol === 'ZERO' ? 0 : 20 },
      dividendYield: { raw: 0.02 },
      beta: { raw: 0 },
    },
    defaultKeyStatistics: {
      sharesOutstanding: { raw: 123 },
      forwardEps: { raw: 2 },
      enterpriseToRevenue: { raw: 2 },
      priceToBook: { raw: 3 },
    },
    financialData: {
      financialCurrency: symbol === 'NVO' ? 'DKK' : 'USD',
      targetMeanPrice: { raw: 110 },
      totalRevenue: { raw: 1000 },
      returnOnEquity: { raw: 0.1 },
      debtToEquity: { raw: 14 },
    },
    earningsTrend: {
      trend: [
        { period: '0q', earningsEstimate: { avg: { raw: 1.1 } } },
        {
          period: '+1q',
          earningsEstimate: {
            avg: { raw: 0 },
            earningsCurrency: symbol === 'NVO' ? 'DKK' : 'USD',
          },
          revenueEstimate: { avg: { raw: 1200 } },
        },
      ],
    },
    earningsHistory: {
      history: [
        { quarter: { raw: 1703989900 }, epsActual: {} },
        {
          quarter: { raw: 1703980800 },
          epsActual: { raw: 0 },
          epsEstimate: { raw: 1 },
          surprisePercent: { raw: -1 },
        },
      ],
    },
    recommendationTrend: { trend: [{ period: '0m', buy: 2 }] },
    esgScores: symbol === 'NONE' ? {} : { totalEsg: { raw: 0 } },
  };
  if (symbol === 'TARGET') row.earningsTrend.trend = [];
  const data = script('quoteSummary/' + symbol, {
    quoteSummary: { result: [{ price: { symbol: 'DISTRACTOR' } }, row] },
  });
  return (
    data +
    script('recommendationsbysymbol/' + symbol, {
      finance: {
        result: [{ symbol, recommendedSymbols: [{ symbol: 'OTHER' }] }],
      },
    })
  );
}
function table(rows) {
  return (
    '<table>' +
    rows
      .map((row) => '<tr>' + row.map((c) => `<td>${c}</td>`).join('') + '</tr>')
      .join('') +
    '</table>'
  );
}
function stockPage(symbol, path) {
  const title = `<title>Example (${symbol === 'BRK-B' ? 'BRK.B' : symbol})</title>`;
  if (path.includes('history/')) {
    const values =
      {
        AAA: [100, 110, 99, 99, 108.9],
        BBB: [100, 90, 99, 99, 89.1],
        FLAT: [5, 5, 5, 5],
        SHORT: [3, 4],
        GAP: [100, 110, '-', 99, 108.9],
      }[symbol] ?? Array.from({ length: 21 }, (_, i) => 100 + i);
    return (
      title +
      table([
        ['Date', 'Close', 'Adj. Close'],
        ...values.map((v, i) => [`Jan ${i + 1}, 2026`, 1, v]).reverse(),
      ])
    );
  }
  if (path.includes('dividend'))
    return (
      title +
      table([
        ['Ex-Dividend Date', 'Cash Amount'],
        ['Jan 3, 2026', '$0.20'],
      ])
    );
  if (path.includes('metrics'))
    return (
      title +
      `<script>curr:{price:"USD",financial:"${symbol === 'NVO' ? 'DKK' : 'USD'}"}</script>` +
      `<button class="active">${symbol === 'QTR' ? 'Quarterly' : 'TTM'}</button>` +
      table([
        ['Date', 'Product A', 'Product B'],
        ['Jan 1, 2026', '1.5B', '500M'],
        ['Jan 1, 2025', '1B', '100M'],
      ])
    );
  return (
    title +
    '<main><h3><a href="https://example.org/story">Good results</a></h3></main>'
  );
}
function fred(path, p) {
  if (path === '/fred/series/tags' && p.limit)
    throw new Error('Unexpected tag limit');
  if (p.api_key !== 'fixture-only' || p.file_type !== 'json')
    throw new Error('Unexpected key');
  if (p.series_id === 'FAIL')
    throw new axios.AxiosError('private ' + p.api_key, 'ERR', {}, null, {
      status: 429,
    });
  if (p.series_id === 'BAD')
    return { error_code: 400, error_message: 'private ' + p.api_key };
  if (p.series_id === 'EMPTY') return {};
  const series = {
    id: p.series_id ?? 'UNRATE',
    units: 'Percent',
    title: 'Unemployment',
  };
  switch (path) {
    case '/fred/series':
      return { seriess: [series] };
    case '/fred/series/search':
      return { seriess: p.search_text === 'nothing' ? [] : [series] };
    case '/fred/series/updates':
    case '/fred/tags/series':
      return { seriess: [series] };
    case '/fred/series/observations': {
      const previous = p.realtime_start === '2026-01-01';
      return {
        observations: [
          ...(previous ? [] : [{ date: '2026-01-01', value: '0' }]),
          { date: '2025-12-01', value: previous ? '2' : '3' },
          { date: '2025-11-01', value: '.' },
        ],
      };
    }
    case '/fred/series/vintagedates':
      return { vintage_dates: ['2026-01-01', '2026-02-01'] };
    case '/fred/category/children':
      return { categories: [{ id: 1, parent_id: p.category_id }] };
    case '/fred/series/categories':
      return { categories: [{ id: 1 }] };
    case '/fred/series/release':
      return { releases: [{ id: 2 }] };
    case '/fred/releases/dates':
      return { release_dates: [{ release_name: 'Jobs', date: '2026-03-01' }] };
    case '/fred/tags':
    case '/fred/series/tags':
      return { tags: [{ name: 'labour' }] };
    case '/fred/sources':
    case '/fred/source':
      return { sources: [{ id: p.source_id ?? '1' }] };
    case '/geofred/series/data':
      return {
        meta: {
          date: '2026-02-01',
          data: [{ region: 'Alabama', code: '01', value: '0' }],
        },
      };
    default:
      throw new Error('Unknown FRED path');
  }
}
axios.defaults.adapter = async (config) => {
  const { hostname, pathname } = new URL(config.url);
  const symbol = decodeURIComponent(pathname.split('/')[2]).toUpperCase();
  const params = config.params || {};
  if (hostname !== 'api.stlouisfed.org' && params.api_key)
    throw new Error('Unexpected FRED credentials');
  let data;
  if (hostname === 'finance.yahoo.com')
    data =
      symbol === 'BROKEN' ? '<html>Consent required</html>' : quote(symbol);
  else if (hostname === 'stockanalysis.com') data = stockPage(symbol, pathname);
  else if (hostname === 'news.google.com')
    data =
      '<rss><channel><item><title>Good news</title><link>https://example.org/story</link></item></channel></rss>';
  else if (hostname === 'api.stlouisfed.org') data = fred(pathname, params);
  else if (hostname === 'fred.stlouisfed.org')
    data = {
      status: 'true',
      items: [{ series_id: 'UNRATE', title: 'Unemployment' }],
    };
  else throw new Error('Unexpected network request');
  return { config, data, status: 200, headers: {}, statusText: 'OK' };
};
