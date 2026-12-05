import { loadConfig } from '../config/env.js';
import { createApp } from './app.js';

const config = loadConfig();
const { port, coingeckoApiTier } = config;
const baseUrl = `http://localhost:${port}`;

createApp({ config }).listen(port, process.env.HOST ?? '127.0.0.1', () => {
  console.log(`Dashboard ${baseUrl} | API tier ${coingeckoApiTier} | MCP ${baseUrl}/mcp`);
});
