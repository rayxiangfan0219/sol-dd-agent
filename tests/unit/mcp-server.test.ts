import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CoinGeckoClient } from '../../src/clients/coingecko.js';
import type { FetchLike } from '../../src/clients/http.js';
import { createSolanaDdMcpServer } from '../../src/mcp/create-server.js';
import type { SolanaSecurityReport } from '../../src/types/contracts.js';

const MINT = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
const POOL = { attributes: { address: MINT, name: 'JUP / SOL', reserve_in_usd: '50000',
  volume_usd: { h24: '12000' } }, relationships: { dex: { data: { id: 'orca' } } } };
const report: SolanaSecurityReport = {
  mintAddress: MINT, rpcUrl: 'https://api.mainnet-beta.solana.com', slot: 420,
  tokenProgram: 'spl-token', isToken2022: false, decimals: 6, supplyRaw: '100000000', supplyUi: 100,
  mintAuthority: null, mintAuthorityRevoked: true, freezeAuthority: null, freezeAuthorityRevoked: true,
  token2022Extensions: [], topHolders: [], top1HolderPct: null, top5HoldersPct: null, top10HoldersPct: null,
  top20HoldersPct: null, warnings: [], holderConcentrationUnavailableReason: 'Largest accounts unavailable.',
};
const inspectMint = vi.fn(async (_mint: string) => ({ report, sources: [] }));
const fetch = vi.fn<FetchLike>(async url => {
  if (url.includes('/simple/')) return Response.json({ [MINT]: { usd: 1.5 } });
  if (url.includes('/ohlcv/')) return Response.json({ data: { attributes: {} } });
  if (url.includes('/pools') || url.includes('/trending_pools')) return Response.json({ data: [POOL, POOL] });
  return Response.json({ data: { attributes: {
    name: 'Jupiter', symbol: 'JUP', total_reserve_in_usd: 300_000, fdv_usd: '5500000',
  } } });
});

describe('MCP server via linked SDK transports', () => {
  let client: Client;
  let server: ReturnType<typeof createSolanaDdMcpServer>;

  beforeEach(async () => {
    vi.clearAllMocks();
    client = new Client({ name: 'unit-tests', version: '1.0.0' });
    server = createSolanaDdMcpServer({
      coingecko: new CoinGeckoClient({ coingeckoApiKey: null, coingeckoApiTier: 'public', cacheTtlMs: 0 }, fetch),
      solana: { inspectMint },
      apiTier: 'public',
    });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    await client.connect(clientTransport);
  });

  afterEach(async () => {
    await client.close();
    await server.close();
  });

  it('lists the three tools with only the required guard arguments marked mandatory', async () => {
    const { tools } = await client.listTools();
    expect(tools.map(tool => tool.name)).toEqual([
      'analyze_solana_token', 'check_swap_price_guard', 'scout_solana_trending_pools',
    ]);
    expect(tools[1].inputSchema.required).toEqual(['mintAddress', 'quotedPriceUsd', 'tradeSizeUsd']);
  });

  it('returns a grounded due-diligence memo and the structured report', async () => {
    const result = await client.callTool({ name: 'analyze_solana_token', arguments: { query: 'JUP' } });
    expect(result.isError).toBeFalsy();
    const content = result.content as Array<{ text: string }>;
    expect(content[0].text).toContain('## Executive Summary');
    expect(content[0].text).toContain('## Top Active Solana DEX Pools');
    expect(content[0].text).toContain('$1.5 [Source: CoinGecko]');
    expect(content[0].text).toContain('N/A (unavailable from source)');
    expect(content[0].text).toContain('[Source: Solana RPC slot #420]');
    expect(content[0].text).toContain('https://www.coingecko.com/en/api');
    expect(content[0].text).toContain('https://www.geckoterminal.com');
    expect(JSON.parse(content[1].text)).toMatchObject({ resolvedMint: MINT, market: { symbol: 'JUP' } });
    expect(result.structuredContent).toMatchObject({ resolvedMint: MINT });
    expect(inspectMint).toHaveBeenCalledWith(MINT);
  });

  it('invokes the price guard with default thresholds', async () => {
    const result = await client.callTool({
      name: 'check_swap_price_guard', arguments: { mintAddress: 'JUP', quotedPriceUsd: 1.5, tradeSizeUsd: 100 },
    });
    expect(result.structuredContent).toMatchObject({ decision: 'ALLOW', thresholds: { maxDeviationPct: 2, maxPriceImpactPct: 3 } });
    expect(result.content).toEqual(expect.arrayContaining([expect.objectContaining({ text: expect.stringContaining('**ALLOW**') })]));
  });

  it('invokes the trending tool and applies the requested limit', async () => {
    const result = await client.callTool({ name: 'scout_solana_trending_pools', arguments: { limit: 1 } });
    expect(result.content).toEqual(expect.arrayContaining([expect.objectContaining({ text: expect.stringContaining('| JUP / SOL | orca |') })]));
    expect(result.structuredContent).toMatchObject({ pools: [expect.objectContaining({ poolAddress: MINT })] });
  });

  it('rejects out-of-range tool inputs without provider calls', async () => {
    const result = await client.callTool({ name: 'scout_solana_trending_pools', arguments: { limit: 21 } });
    expect(result.isError).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });
});
