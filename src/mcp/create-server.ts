import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { CoinGeckoClient } from '../clients/coingecko.js';
import type { SolanaRpcVerifier } from '../clients/solana-rpc.js';
import { analyzeSolanaToken } from '../engine/due-diligence.js';
import { checkSwapPriceGuard } from '../engine/price-guard.js';
import { PriceGuardRequestSchema, type ApiTier, type TrendingPoolsReport } from '../types/contracts.js';

interface ServerDeps {
  coingecko: Pick<CoinGeckoClient, 'resolveSolanaToken' | 'getTokenMarketSnapshot' | 'getTrendingSolanaPools'>;
  solana: Pick<SolanaRpcVerifier, 'inspectMint'>;
  apiTier: ApiTier;
}

function result(markdown: string, summary: Record<string, unknown>) {
  return {
    content: [
      { type: 'text' as const, text: markdown },
      { type: 'text' as const, text: JSON.stringify(summary) },
    ],
    structuredContent: summary,
  };
}

export function createSolanaDdMcpServer(deps: ServerDeps): McpServer {
  const server = new McpServer({ name: 'sol-dd-agent', version: '1.0.0' });

  server.registerTool('analyze_solana_token', {
    description: 'Analyze a Solana token by mint or symbol and return a risk score, security checks, and cited market data.',
    inputSchema: { query: z.string().trim().min(1) },
  }, async ({ query }) => {
    const { memoMarkdown, ...summary } = await analyzeSolanaToken(query, deps);
    return result(memoMarkdown, summary);
  });

  server.registerTool('check_swap_price_guard', {
    description: 'Compare a quoted Solana token price and trade size with market price and pool liquidity.',
    inputSchema: PriceGuardRequestSchema.shape,
  }, async input => {
    const guard = await checkSwapPriceGuard(input, deps);
    return result([`**${guard.decision}**`, ...guard.reasons.map(reason => `- ${reason}`)].join('\n'), guard);
  });

  server.registerTool('scout_solana_trending_pools', {
    description: 'List trending Solana DEX pools with USD reserves and 24h volume.',
    inputSchema: { limit: z.number().int().min(1).max(20).optional() },
  }, async ({ limit }) => {
    const { pools, sources } = await deps.coingecko.getTrendingSolanaPools(limit);
    const report: TrendingPoolsReport = {
      pools, provenance: sources, apiTier: deps.apiTier, generatedAt: new Date().toISOString(),
    };
    const cell = (value: string) => value.replace(/[\\`*_{}[\]()#!|<>]/g, '\\$&').replace(/\s+/g, ' ');
    const usd = (value: number | null) => value === null ? 'N/A' : `$${value.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
    const table = [
      '## Trending Solana DEX Pools',
      '',
      '| Pool | DEX | Reserve | 24h Volume |',
      '| --- | --- | ---: | ---: |',
      ...pools.map(pool => `| ${cell(pool.name)} | ${cell(pool.dex)} | ${usd(pool.reserveUsd)} | ${usd(pool.volume24hUsd)} |`),
      ...(pools.length ? [] : ['| No pools returned | | | |']),
      '',
      ...sources.map(source => `- [${source.provider}](${source.sourceUrl})${source.note ? ` · ${source.note}` : ''}`),
    ].join('\n');
    return result(table, report);
  });

  return server;
}
