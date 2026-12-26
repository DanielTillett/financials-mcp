const { stocks } = require('./stocks.js');
const { fred } = require('./fred.js');
const { ticker } = require('./analytics.js');
const methods = { ...stocks, ...fred };
const noInput = [
  'market_indices',
  'economic_indicators',
  'fred_releases',
  'fred_series_updates',
];
const optional = [
  'fred_tags',
  'fred_categories',
  'fred_sources',
  'fred_maps_data',
  'fred_regional_data',
];
const special = ['stock_news', 'stock_screener', 'stock_correlation'];

async function invoke(args) {
  const { method, search_type } = args;
  if (!Object.hasOwn(methods, method)) throw new Error('Unknown method');
  if (search_type !== undefined && method !== 'stock_news')
    throw new Error('search_type applies only to stock_news');
  let symbol = args.symbol?.trim();
  if (noInput.includes(method)) {
    if (args.symbol !== undefined)
      throw new Error('This method does not take a symbol');
  } else if (!symbol && !optional.includes(method))
    throw new Error('Expected a non-blank symbol or query');
  if (method.startsWith('stock_') && !special.includes(method))
    symbol = ticker(symbol);
  const result = await methods[method](symbol, search_type);
  return {
    method,
    ...(Object.hasOwn(fred, method) && {
      source: 'Federal Reserve Bank of St. Louis (FRED)',
    }),
    ...result,
  };
}
module.exports = { invoke, methods };
