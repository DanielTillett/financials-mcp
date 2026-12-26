# Financials MCP server

This unofficial server exposes `financial-intelligence` over standard input and output. It supports 28 market and economic data methods. Yahoo Finance, Stock Analysis and Google News provide public market information. The Federal Reserve Bank of St. Louis provides FRED and GeoFRED data.

## Installation

```sh
git clone https://github.com/DanielTillett/financials-mcp.git
cd financials-mcp
nvm use
npm ci
npm test
```

Use Node.js 26. The tests build the server and run offline. Configure your client to launch the compiled entry point.

```json
{
  "mcpServers": {
    "financials": {
      "command": "node",
      "args": ["/absolute/path/to/financials-mcp/build/index.js"]
    }
  }
}
```

For economic data, set [FRED_API_KEY](https://fred.stlouisfed.org/docs/api/api_key.html) in the server environment. Keep the key out of prompts and source control. Only `fred_series_search` has a public, best-effort alternative if no key is set. Market data does not require a FRED key.

## Calling the tool

Supply `method` and, where indicated, `symbol`. From version 0.2.0, successful calls return JSON in both MCP `structuredContent` and the text block. Clients that parsed the old Markdown reports should read the named fields. Failures set `isError`. Check `warnings` for missing providers or tickers in partial results. Coverage varies by listing, and quotes can be delayed. Check timestamps, currency and units before comparing values.

| Market method | Input and result |
| --- | --- |
| `stock_profile` | Ticker. Company description, industry and employment |
| `stock_summary` | Ticker. Price, valuation, ratios and sector |
| `stock_pricing` | Ticker. Regular trading price, timestamp, volume and range |
| `stock_financials` | Ticker. Yahoo financial highlights, cash flow and earnings where available. Consult filings for full statements |
| `stock_estimates` | Ticker. Analyst EPS and revenue estimates. Use each estimate’s currency. Price targets use the trading currency and may remain available without forecasts |
| `stock_earnings_history` | Ticker. Quarterly reported EPS, estimates and surprises |
| `stock_recommendations` | Ticker. Counts of analyst ratings by period |
| `stock_esg` | Ticker. Reported ESG scores only. Yahoo may redirect sustainability pages to quotes without any scores. The method returns an error in that case |
| `stock_dividends` | Ticker. Yield, payout ratio and available dividend history |
| `stock_revenue_breakdown` | Ticker. Stock Analysis segment and geography tables with date, period, reporting currency and scale labels when available. The BioClaw sales forecast requires annual or trailing 12-month USD figures |
| `stock_technicals` | US ticker, including share classes such as `BRK-B` and `BRK.B`. 20-session average, Wilder RSI over 14 sessions and 10-session momentum on adjusted closes |
| `stock_news` | Ticker or keywords. Optional `search_type` is `stock` for Stock Analysis or `general` for Google News. Sentiment scores use headline words only |
| `stock_peers` | Ticker. Up to five related Yahoo symbols. Verify comparability independently |
| `stock_screener` | JSON criteria string. Returns matching stocks and counts for attempted and completed lookups |
| `stock_correlation` | Two to ten distinct comma-separated tickers. Returns a Pearson correlation matrix and common dates |
| `market_indices` | Omit `symbol`. Five US indices and five sector ETFs |

Percentage fields ending in `Pct` and percentage filters use percentage points. Underlying Yahoo financial highlights and estimates preserve the provider’s raw units. Price histories, dividends and segment tables depend on Stock Analysis coverage of US listings. Correlations use simple returns between successive common dates in the displayed adjusted close history. The server requires at least four matching dates and rejects constant returns.

```json
{"method":"stock_correlation","symbol":"AAPL,MSFT"}
```

The screener uses the existing 70-stock US sample, or a custom `symbols` list of up to ten tickers. It applies the requested filters before `maxResults` (1–70, default 20). A missing metric cannot satisfy a filter. Optional `sectors` is a list of names. Use `min` or `max` before `MarketCap`, `PE`, `DividendYield`, `DebtToEquity`, `ROE`, `RevenueGrowth` or `Beta`. A yield of `2` means 2%. Market capitalisation uses the listing’s currency. No currency conversion is applied.

```json
{"method":"stock_screener","symbol":"{\"symbols\":[\"PFE\",\"MRK\"],\"minDividendYield\":2,\"maxPE\":30}"}
```

| Economic method | Input and result |
| --- | --- |
| `economic_indicators` | Omit `symbol`. Up to five recent observations for each of 34 series. CPI is an index level |
| `fred_series_search` | Keywords. Up to ten series |
| `fred_series_data` | Series ID. Metadata and ten most recent [observations](https://fred.stlouisfed.org/docs/api/fred/series_observations.html) |
| `fred_categories` | Numeric category ID, default 0. Child categories |
| `fred_releases` | Omit `symbol`. Up to 20 scheduled [release dates](https://fred.stlouisfed.org/docs/api/fred/releases_dates.html) starting on the current St Louis date |
| `fred_vintage_data` | Series ID. Compare the two most recent [vintages](https://fred.stlouisfed.org/docs/api/fred/series_vintagedates.html) by common observation date, using up to 20 observations per vintage |
| `fred_tags` | Optional search text. FRED tags |
| `fred_regional_data` | Series ID or lower-case regional tags separated by semicolons. Defaults to `regional` |
| `fred_sources` | Optional numeric source ID. Source information |
| `fred_series_updates` | Omit `symbol`. Recently updated series |
| `fred_series_relationships` | Series ID. Metadata, release, categories and tags |
| `fred_maps_data` | [GeoFRED series ID](https://fred.stlouisfed.org/docs/api/geofred/series_data.html) for geographic observations, or `state` (default), `msa` or `county` for tag discovery |

Use uppercase series IDs to distinguish them from lower-case tag names. FRED missing markers become JSON `null`. Zero is a measured value. Tag discovery can return unrelated indicators with different units and periods. Use one geographic series to compare regions.

```json
{"method":"fred_series_data","symbol":"UNRATE"}
```

## Licence

MIT. See [LICENSE](LICENSE).
