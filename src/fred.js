const { get, collect } = require('./providers.js');
const key = process.env.FRED_API_KEY?.trim();
const hasKey = key && key !== 'demo';
const base = 'https://api.stlouisfed.org/';
function id(value) {
  if (typeof value !== 'string' || !/^[A-Z0-9._-]+$/i.test(value))
    throw new Error('Expected a FRED series ID');
  return value.toUpperCase();
}
function numeric(value) {
  if (!/^\d+$/.test(value)) throw new Error('Expected a numeric ID');
  return value;
}
async function request(path, params) {
  if (!hasKey) throw new Error('Set FRED_API_KEY to use this method');
  const body = await get(
    base + path,
    { ...params, api_key: key, file_type: 'json' },
    { maxRedirects: 0 },
  );
  if (
    !body ||
    typeof body !== 'object' ||
    body.error_code ||
    body.error_message
  )
    throw new Error('FRED request failed');
  return body;
}
async function list(path, field, params = {}) {
  const data = await request('fred/' + path, params);
  const rows = data[field];
  if (
    !Array.isArray(rows) ||
    rows.some((row) => !row || typeof row !== 'object' || Array.isArray(row)) ||
    (!rows.length && Number(data.count) > 0)
  )
    throw new Error(`Invalid FRED ${path} response`);
  return rows;
}
function valueOfObservation(value) {
  if (value === '.') return null;
  if (Number.isFinite(value)) return value;
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    !Number.isFinite(Number(value))
  )
    throw new Error('Invalid FRED observation');
  return Number(value);
}
function date(value) {
  if (
    typeof value !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(Date.parse(value)) ||
    new Date(value).toISOString().slice(0, 10) !== value
  )
    throw new Error('Invalid FRED date');
  return value;
}
async function observations(series_id, limit, vintage) {
  const rows = await list('series/observations', 'observations', {
    series_id,
    limit,
    sort_order: 'desc',
    ...(vintage && { realtime_start: vintage, realtime_end: vintage }),
  });
  if (!rows.length) throw new Error('No FRED observations for ' + series_id);
  const data = rows
    .map((row) => ({
      date: date(row.date),
      value: valueOfObservation(row.value),
    }))
    .sort((a, b) => b.date.localeCompare(a.date));
  if (new Set(data.map((r) => r.date)).size !== data.length)
    throw new Error('Duplicate observation dates');
  return data;
}
async function metadata(series_id) {
  const series = await list('series', 'seriess', { series_id });
  if (series.length !== 1 || series[0].id !== series_id)
    throw new Error('Missing or mismatched FRED series');
  return series[0];
}
async function search(term) {
  if (!hasKey) {
    const source =
      'https://fred.stlouisfed.org/graph/api/series/sitesearch/' +
      encodeURIComponent(term.toLowerCase());
    const body = await get(source);
    if (
      !['true', true].includes(body?.status) ||
      !Array.isArray(body.items) ||
      body.items.some((item) => !item.series_id)
    )
      throw new Error(
        'Public search unavailable. Configure FRED_API_KEY for API search.',
      );
    return {
      results: body.items.slice(0, 10).map((row) => ({
        id: row.series_id,
        title: row.title || row.label,
        frequency: row.frequency,
        units: row.units,
      })),
    };
  }
  return {
    results: await list('series/search', 'seriess', {
      search_text: term,
      limit: 10,
      order_by: 'search_rank',
      sort_order: 'desc',
    }),
  };
}
async function vintage(input) {
  const series_id = id(input);
  const data = await request('fred/series/vintagedates', {
    series_id,
    limit: 2,
    sort_order: 'desc',
  });
  if (!Array.isArray(data.vintage_dates) || data.vintage_dates.length < 2)
    throw new Error('Two vintages required');
  const [latest, previous] = data.vintage_dates.map(date).sort().reverse();
  if (latest === previous) throw new Error('Duplicate FRED vintages');
  const [a, b] = await Promise.all(
    [latest, previous].map((v) => observations(series_id, 20, v)),
  );
  const prior = new Map(b.map((row) => [row.date, row.value]));
  const comparisons = a
    .filter((row) => prior.has(row.date))
    .map((row) => {
      const old = prior.get(row.date);
      return {
        date: row.date,
        previous: old,
        latest: row.value,
        revision: old === null || row.value === null ? null : row.value - old,
      };
    });
  if (!comparisons.length) throw new Error('No matching dates across vintages');
  const current = new Set(a.map((row) => row.date));
  return {
    series_id, latest, previous, comparisons,
    window_limit: 20,
    latest_dates: [...current],
    previous_dates: [...prior.keys()],
    latest_only: [...current].filter((day) => !prior.has(day)),
    previous_only: [...prior.keys()].filter((day) => !current.has(day)),
  };
}
async function geography(input, maps = false) {
  const region = input.toLowerCase();
  const group = ['state', 'msa', 'county', 'regional'].includes(region);
  if (
    group ||
    input.includes(';') ||
    (!maps && input === region && !/\d/.test(input))
  ) {
    const tag_names =
      maps && group && region !== 'regional' ? region + ';regional' : region;
    const series = await list('tags/series', 'seriess', {
      tag_names,
      limit: 20,
      order_by: 'popularity',
      sort_order: 'desc',
    });
    if (!series.length) return { tag_names, rows: [] };
    const results = await collect(
      series.map((row) => id(row.id)),
      async (code) => {
        const [latest] = await observations(code, 1);
        const { title, units, frequency } = series.find(
          (row) => row.id === code,
        );
        return { id: code, title, units, frequency, ...latest };
      },
    );
    return { tag_names, ...results };
  }
  const data = await request('geofred/series/data', { series_id: id(input) });
  const meta = data.meta;
  if (!Array.isArray(meta?.data) || !meta.data.length)
    throw new Error('No GeoFRED observations');
  return {
    ...meta,
    date: date(meta.date),
    data: meta.data.map((row) => {
      if (!row.region || !row.code) throw new Error('Invalid GeoFRED region');
      return { ...row, value: valueOfObservation(row.value) };
    }),
  };
}
const indicators = {
  gdp: 'GDP',
  realGdp: 'GDPC1',
  gdpGrowth: 'A191RL1Q225SBEA',
  unemployment: 'UNRATE',
  employment: 'PAYEMS',
  laborForce: 'CIVPART',
  jobsOpenings: 'JTSJOL',
  cpi: 'CPIAUCSL',
  coreCpi: 'CPILFESL',
  pce: 'PCEPI',
  corePce: 'PCEPILFE',
  producerPrices: 'PPIACO',
  federalFunds: 'FEDFUNDS',
  treasury1m: 'DGS1MO',
  treasury3m: 'DGS3MO',
  treasury6m: 'DGS6MO',
  treasury1y: 'DGS1',
  treasury2y: 'DGS2',
  treasury5y: 'DGS5',
  treasury10y: 'DGS10',
  treasury30y: 'DGS30',
  m1Money: 'M1SL',
  m2Money: 'M2SL',
  retailSales: 'RSAFS',
  consumerSentiment: 'UMCSENT',
  industrialProduction: 'INDPRO',
  housingStarts: 'HOUST',
  newHomeSales: 'HSN1F',
  existingHomeSales: 'EXHOSLUSM495S',
  vix: 'VIXCLS',
  sp500: 'SP500',
  tradeBalance: 'BOPGSTB',
  federalDebt: 'GFDEBTN',
  debtToGdp: 'GFDEGDQ188S',
};
async function dashboard() {
  return collect(Object.keys(indicators), async (indicator) => {
    const series_id = indicators[indicator];
    const { title, units, frequency } = await metadata(series_id);
    const data = await observations(series_id, 5);
    return {
      indicator,
      series_id,
      title,
      units,
      frequency,
      observations: data,
    };
  });
}

function releaseDay(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Chicago',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}
const fred = {
  economic_indicators: dashboard,
  fred_series_search: search,
  fred_series_data: async (input) => {
    const code = id(input);
    const [series, values] = await Promise.all([
      metadata(code),
      observations(code, 10),
    ]);
    return { series, observations: values };
  },
  fred_categories: async (input) => ({
    categories: await list('category/children', 'categories', {
      category_id: numeric(input || '0'),
    }),
  }),
  fred_releases: async () => ({
    dates: await list('releases/dates', 'release_dates', {
      limit: 20,
      sort_order: 'asc',
      realtime_start: releaseDay(),
      realtime_end: '9999-12-31',
      include_release_dates_with_no_data: 'true',
    }),
  }),
  fred_vintage_data: vintage,
  fred_tags: async (term) => ({
    tags: await list('tags', 'tags', {
      limit: 20,
      ...(term && { search_text: term }),
    }),
  }),
  fred_regional_data: (input) => geography(input || 'regional'),
  fred_sources: async (input) => ({
    sources: input
      ? await list('source', 'sources', { source_id: numeric(input) })
      : await list('sources', 'sources', { limit: 20 }),
  }),
  fred_series_updates: async () => ({
    series: await list('series/updates', 'seriess', { limit: 20 }),
  }),
  fred_series_relationships: async (input) => {
    const series_id = id(input);
    const [series, categories, releases, tags] = await Promise.all([
      metadata(series_id),
      list('series/categories', 'categories', { series_id }),
      list('series/release', 'releases', { series_id }),
      list('series/tags', 'tags', { series_id }),
    ]);
    return { series, categories, releases, tags: tags.slice(0, 20) };
  },
  fred_maps_data: (input) => geography(input || 'state', true),
};
module.exports = { fred, releaseDay };
