#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CoinGeckoClient } from '../clients/coingecko.js';
import { SolanaRpcVerifier } from '../clients/solana-rpc.js';
import { loadConfig } from '../config/env.js';
import { createSolanaDdMcpServer } from './create-server.js';

async function main() {
  const config = loadConfig();
  const server = createSolanaDdMcpServer({
    coingecko: new CoinGeckoClient(config),
    solana: new SolanaRpcVerifier(config.solanaRpcUrl),
    apiTier: config.coingeckoApiTier,
  });
  await server.connect(new StdioServerTransport());
  console.error('sol-dd-agent MCP server listening on stdio');
}

main().catch(() => {
  console.error('sol-dd-agent MCP server could not start');
  process.exitCode = 1;
});
