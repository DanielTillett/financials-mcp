const assert = require('node:assert/strict');
const { test, before, after } = require('node:test');
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const {
  StdioClientTransport,
} = require('@modelcontextprotocol/sdk/client/stdio.js');
const tool = 'financial-intelligence';
async function connect(env) {
  const session = new Client({ name: 'test', version: '1' });
  await session.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ['--require', './fixtures/api.js', 'build/index.js'],
      env,
    }),
  );
  return session;
}
let client;
before(async () => {
  client = await connect({ FRED_API_KEY: 'fixture-only' });
});
after(() => client.close());
async function call(method, symbol, extra = {}, session = client) {
  const response = await session.callTool({
    name: tool,
    arguments: { method, symbol, ...extra },
  });
  const data = JSON.parse(response.content[0].text);
  if (response.isError) throw new Error(data.error);
  assert.deepEqual(data, response.structuredContent);
  assert.equal(data.method, method);
  return data;
}
test('offers all 28 supported methods through one tool', async () => {
  const { tools } = await client.listTools();
  assert.equal(tools.length, 1);
  assert.equal(tools[0].name, tool);
  assert.equal(tools[0].inputSchema.properties.method.enum.length, 28);
  const error = await client.callTool({ name: 'unknown', arguments: {} });
  assert.equal(error.isError, true);
});
test('rejects unknown, missing and conflicting arguments', async () => {
  for (const args of [
    ['bad'],
    ['stock_summary'],
    ['stock_summary', ' '],
    ['stock_summary', 3],
    ['stock_profile', 'PFE,MRK'],
    ['stock_news', 'msft', { search_type: 'fail' }],
    ['stock_summary', 'aapl', { search_type: 'general' }],
    ['stock_summary', 'aapl', { typo: true }],
    ['market_indices', 'PFE'],
    ['fred_sources', 'xx'],
    ['stock_correlation', 'AAA,aaa'],
    ['stock_correlation', 'AAA,'],
    ['stock_screener', '{'],
    ['stock_screener', '{"x":1}'],
    ['stock_screener', '{"maxPE":0,"minPE":1}'],
  ])
    await assert.rejects(call(...args));
});
test('selects the matching quote, preserves zeros and treats percentages consistently', async () => {
  const q = await call('stock_summary', ' zero ');
  assert.equal(q.symbol, 'ZERO');
  assert.equal(q.trailingPE, 0);
  assert.equal(q.dividendYieldPct, 2);
  assert.equal(q.debtToEquityPct, 14);
  assert.equal((await call('stock_pricing', 'PFE')).changePct, -1);
  assert.equal((await call('stock_profile', 'PFE')).sector, 'Healthcare');
  assert.equal(
    (await call('stock_financials', 'PFE')).financials.totalRevenue,
    1000,
  );
  await assert.rejects(call('stock_profile', 'BROKEN'), /matching/);
});
test('uses actual earnings, estimates, ratings and reported ESG scores', async () => {
  const [q] = (await call('stock_earnings_history', 'PFE')).history;
  assert.equal(q.actual, 0);
  assert.equal(q.surprisePct, -100);
  assert.equal(
    (await call('stock_estimates', 'PFE')).estimates[0].earningsEstimate.avg,
    1.1,
  );
  assert.equal((await call('stock_recommendations', 'PFE')).ratings[0].buy, 2);
  assert.equal((await call('stock_esg', 'PFE')).scores.totalEsg, 0);
  await assert.rejects(call('stock_esg', 'NONE'), /unavailable/);
});
test('extracts labelled tables, headlines, peer and index data', async () => {
  assert.equal(
    (await call('stock_revenue_breakdown', 'PFE')).breakdowns.length,
    2,
  );
  assert.equal(
    (await call('stock_dividends', 'PFE')).history.rows[0][1],
    '$0.20',
  );
  assert.equal(
    (await call('stock_news', 'PFE')).items[0].title,
    'Good results',
  );
  assert.equal(
    (await call('stock_news', 'rate cuts', { search_type: 'general' })).items[0]
      .title,
    'Good news',
  );
  assert.equal((await call('stock_peers', 'PFE')).rows[0].symbol, 'OTHER');
  assert.equal((await call('market_indices')).rows.length, 10);
});
test('screens the entire requested set before applying the result cap', async () => {
  const data = await call(
    'stock_screener',
    JSON.stringify({
      symbols: ['MSFT', 'NONE', 'ZERO', 'PFE', 'BROKEN'],
      minDividendYield: 2,
      maxPE: 0,
      minBeta: 0,
      sectors: ['healthcare'],
      maxResults: 1,
    }),
  );
  assert.deepEqual(
    data.results.map((r) => r.symbol),
    ['ZERO'],
  );
  assert.equal(data.warnings.length, 1);
  assert.equal(
    (await call('stock_screener', '{"symbols":["PFE"],"minDividendYield":3}'))
      .matched,
    0,
  );
  assert.equal(
    (
      await call(
        'stock_screener',
        '{"symbols":["MSFT"],"sectors":["healthcare"]}',
      )
    ).matched,
    0,
  );
});
test('uses aligned adjusted close returns and rejects undefined correlations', async () => {
  const { correlationMatrix: m, observations } = await call(
    'stock_correlation',
    'AAA,BBB',
  );
  assert.equal(observations, 4);
  assert.ok(Math.abs(m.AAA.BBB + 1) < 1e-10);
  assert.equal(m.BBB.AAA, m.AAA.BBB);
  const gap = await call('stock_correlation', 'AAA,GAP');
  assert.equal(gap.observations, 3);
  assert.equal(gap.correlationMatrix.AAA.GAP, 1);
  await assert.rejects(call('stock_correlation', 'AAA,FLAT'), /constant/);
  await assert.rejects(call('stock_correlation', 'AAA,SHORT'), /common/);
  const technicals = await call('stock_technicals', 'PFE');
  assert.equal(technicals.rsi14, 100);
  assert.equal(technicals.sma20, 110.5);
});
test('handles no-key search and rejects missing keys or upstream errors without disclosure', async (t) => {
  const session = await connect({});
  t.after(() => session.close());
  assert.equal(
    (await call('fred_series_search', 'unemployment rate', {}, session))
      .results[0].id,
    'UNRATE',
  );
  await assert.rejects(
    call('fred_series_data', 'UNRATE', {}, session),
    /FRED_API_KEY/,
  );
  await assert.rejects(
    call('fred_series_data', 'FAIL'),
    /^Error: api.stlouisfed.org HTTP 429$/,
  );
  await assert.rejects(
    call('fred_series_data', 'BAD'),
    /^Error: FRED request failed$/,
  );
  await assert.rejects(call('fred_series_data', 'EMPTY'), /Invalid FRED/);
});
test('keeps missing observations distinct from zero and compares matching vintage dates', async () => {
  const data = await call('fred_series_data', 'unrate');
  assert.deepEqual(
    data.observations.map((v) => v.value),
    [0, 3, null],
  );
  assert.deepEqual((await call('fred_series_search', 'nothing')).results, []);
  const v = await call('fred_vintage_data', 'UNRATE');
  assert.equal(v.window_limit, 20);
  assert.deepEqual(v.latest_only, ['2026-01-01']);
  assert.deepEqual(v.previous_only, []);
  assert.deepEqual(
    v.comparisons.map((r) => r.revision),
    [1, null],
  );
  assert.equal((await call('economic_indicators')).rows.length, 34);
});
test('uses FRED category, calendar, tag, source and relationship endpoints', async () => {
  assert.equal((await call('fred_categories')).categories[0].parent_id, '0');
  assert.equal((await call('fred_releases')).dates[0].release_name, 'Jobs');
  assert.equal((await call('fred_tags', 'labour')).tags[0].name, 'labour');
  assert.equal((await call('fred_sources', '3')).sources[0].id, '3');
  assert.equal((await call('fred_series_updates')).series[0].id, 'UNRATE');
  assert.equal(
    (await call('fred_series_relationships', 'UNRATE')).releases[0].id,
    2,
  );
});
test('distinguishes tag searches from geographic series', async () => {
  assert.equal(
    (await call('fred_maps_data', 'state')).tag_names,
    'state;regional',
  );
  assert.equal((await call('fred_regional_data', 'state')).rows[0].value, 0);
  assert.equal((await call('fred_maps_data', 'WIPCPI')).data[0].value, 0);
});
test('handles share classes, multiple currencies and incomplete earnings', async () => {
  assert.equal((await call('stock_summary', 'BRK.B')).symbol, 'BRK-B');
  assert.equal((await call('stock_technicals', 'BRK-B')).sma20, 110.5);
  const nvo = await call('stock_estimates', 'NVO');
  assert.equal(nvo.priceCurrency, 'USD');
  assert.equal(nvo.financialCurrency, 'DKK');
  const history = await call('stock_earnings_history', 'PFE');
  assert.equal(history.history.length, 1);
  assert.equal(history.warnings.length, 1);
  assert.equal(
    (await call('stock_revenue_breakdown', 'LLY')).breakdowns[0].period,
    'TTM',
  );
});
test('FRED calendar starts on the St Louis day', () => {
  const { releaseDay } = require('../build/fred.js');
  assert.equal(releaseDay(new Date('2026-12-27T01:00:00Z')), '2026-12-26');
  assert.equal(releaseDay(new Date('2026-07-05T05:30:00Z')), '2026-07-05');
});

test('keeps analyst targets even when consensus estimates are absent', async () => {
  const value = await call('stock_estimates', 'TARGET');
  assert.deepEqual(value.estimates, []);
  assert.equal(value.targetMeanPrice, 110);
  assert.equal(value.warnings.length, 1);
});
test('distinguishes financial from listing currency on revenue tables', async () => {
  const value = await call('stock_revenue_breakdown', 'NVO');
  assert.equal(value.breakdowns[0].currency, 'DKK');
  assert.equal(value.breakdowns[0].period, 'TTM');
});
