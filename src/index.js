#!/usr/bin/env node
const { Server } = require('@modelcontextprotocol/sdk/server/index.js');
const {
  StdioServerTransport,
} = require('@modelcontextprotocol/sdk/server/stdio.js');
const {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} = require('@modelcontextprotocol/sdk/types.js');
const {
  AjvJsonSchemaValidator,
} = require('@modelcontextprotocol/sdk/validation/ajv');
const { invoke, methods } = require('./financial-api.js');
const server = new Server(
  { name: 'financial-mcp-server', version: '0.2.0' },
  { capabilities: { tools: {} } },
);
const tool = {
  name: 'financial-intelligence',
  description:
    'Market data, economic indicators and FRED. Stock methods use a ticker. For stock_correlation supply comma-separated tickers. For stock_screener use JSON criteria such as {"maxPE":20,"minDividendYield":2,"symbols":["PFE","MRK"]}. Percent filters use percentage points. No symbol for market_indices, economic_indicators, fred_releases or fred_series_updates. Check source dates and warnings.',
  inputSchema: {
    type: 'object',
    properties: {
      method: { type: 'string', enum: Object.keys(methods) },
      symbol: {
        type: 'string',
        minLength: 1,
        maxLength: 1024,
        pattern: '\\S',
        description:
          'Ticker, search terms, JSON criteria, FRED series ID, numeric category/source ID, regional tags or map region (state, msa, county).',
      },
      search_type: {
        type: 'string',
        enum: ['stock', 'general'],
        description: 'Only for stock_news. Default stock.',
      },
    },
    required: ['method'],
    additionalProperties: false,
  },
};
const validate = new AjvJsonSchemaValidator().getValidator(tool.inputSchema);
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [tool],
}));
server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
  try {
    if (params.name !== tool.name) throw new Error('Unknown financial tool');
    const args = params.arguments ?? {};
    const check = validate(args);
    if (!check.valid) throw new Error(check.errorMessage);
    const data = await invoke(args);
    return {
      content: [{ type: 'text', text: JSON.stringify(data) }],
      structuredContent: data,
    };
  } catch (error) {
    return {
      isError: true,
      content: [
        { type: 'text', text: JSON.stringify({ error: error.message }) },
      ],
    };
  }
});
server.connect(new StdioServerTransport()).catch(() => {
  console.error('Failed to start Financials MCP');
  process.exitCode = 1;
});
