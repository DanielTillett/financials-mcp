const https = require('node:https');
const axios = require('axios');
const cheerio = require('cheerio');

async function get(url, params = {}, options = {}) {
  try {
    const { data } = await axios.get(url, {
      timeout: 12000,
      maxContentLength: 8 * 1024 * 1024,
      params,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; Financial-MCP/0.2.0)',
      },
      ...options,
    });
    return data;
  } catch (error) {
    // Never return a request URL, response body or Axios config containing a key.
    const status = error.response?.status;
    throw new Error(
      `${new URL(url).hostname} ${status ? 'HTTP ' + status : 'request failed or timed out'}`,
    );
  }
}

function raw(value) {
  if (Array.isArray(value)) return value.map(raw);
  if (!value || typeof value !== 'object') return value;
  if ('raw' in value) return value.raw;
  if (!Object.keys(value).length) return null;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([k]) => k !== 'maxAge')
      .map(([k, v]) => [k, raw(v)]),
  );
}

async function yahoo(symbol, section = '') {
  const url = `https://finance.yahoo.com/quote/${encodeURIComponent(symbol)}/${section}`;
  // Yahoo response headers can exceed Node's default 16 KiB.
  const html = await get(
    url,
    {},
    {
      transport: {
        request(options, callback) {
          return https.request({ ...options, maxHeaderSize: 65536 }, callback);
        },
      },
    },
  );
  if (typeof html !== 'string') throw new Error('Invalid Yahoo Finance page');
  const $ = cheerio.load(html);
  // A single page embeds responses for the target, related stocks and market indices.
  let quote;
  let peers = [];
  for (const script of $('script[data-url]').toArray()) {
    const path = $(script).attr('data-url');
    if (!/\/(quoteSummary|recommendationsbysymbol)\//.test(path)) continue;
    let body;
    try {
      const envelope = JSON.parse($(script).text());
      if (envelope.status !== 200) continue;
      body = JSON.parse(envelope.body);
    } catch {
      continue;
    }
    if (path.includes('/quoteSummary/') && !body.quoteSummary?.error) {
      quote =
        body.quoteSummary?.result?.find(
          (item) => item.price?.symbol === symbol,
        ) ?? quote;
    } else if (path.includes('/recommendationsbysymbol/')) {
      peers =
        body.finance?.result?.find((item) => item.symbol === symbol)
          ?.recommendedSymbols ?? [];
    }
  }
  if (!quote) throw new Error(`No matching Yahoo Finance data for ${symbol}`);
  const data = raw(quote);
  return { ...data, peers, source: url };
}

async function stockPage(symbol, section) {
  symbol = symbol.replace(/-(A|B)$/, '.$1');
  const url = `https://stockanalysis.com/stocks/${encodeURIComponent(symbol.toLowerCase())}/${section}`;
  const html = await get(url);
  if (typeof html !== 'string') throw new Error('Invalid Stock Analysis page');
  const $ = cheerio.load(html);
  if (!$('title').text().toUpperCase().includes(`(${symbol})`))
    throw new Error(`No matching Stock Analysis data for ${symbol}`);
  return { $, source: url };
}

async function table(symbol, section, firstHeading) {
  const { $, source } = await stockPage(symbol, section);
  for (const el of $('table').toArray()) {
    const cells = (row) =>
      $(row)
        .find('th,td')
        .toArray()
        .map((cell) => $(cell).text().trim());
    const [headers, ...rows] = $(el).find('tr').toArray().map(cells);
    if (!headers || !firstHeading.test(headers[0])) continue;
    if (
      headers.length < 2 ||
      !rows.length ||
      rows.some((row) => row.length !== headers.length)
    )
      throw new Error(`Incomplete table for ${symbol}`);
    const period = $('button.active')
      .toArray()
      .map((button) => $(button).text().trim())
      .find((text) => ['TTM', 'Quarterly', 'Annual'].includes(text));
    // A US listing may report in another currency. Do not infer it from the quote.
    const currencies = $('script')
      .text()
      .match(/\bcurr:\{[^{}]*\}/)?.[0];
    const field = section.includes('metrics/')
      ? 'financial'
      : section.includes('dividend/')
        ? 'dividend'
        : 'price';
    const currency =
      currencies?.match(new RegExp(`\\b${field}:"([A-Z]{3})"`))?.[1] ?? null;
    return { source, period, currency, headers, rows };
  }
  throw new Error(`Table unavailable for ${symbol}`);
}

async function collect(items, fetchOne, concurrency = 4) {
  const results = new Array(items.length);
  const warnings = [];
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const index = next++;
      try {
        results[index] = await fetchOne(items[index]);
      } catch (error) {
        warnings.push(`${items[index]}: ${error.message}`);
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, items.length) }, worker),
  );
  const rows = results.filter(Boolean);
  if (!rows.length) throw new Error(warnings[0] || 'No data available');
  return { rows, warnings };
}
module.exports = { get, yahoo, table, stockPage, collect };
