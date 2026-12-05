import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/sdk/types.js';
import request from 'supertest';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CoinGeckoClient, createApp, HttpError, loadConfig,
  PriceGuardResultSchema, TokenDueDiligenceReportSchema, TrendingPoolsReportSchema,
  type FetchLike, type SolanaSecurityReport,
} from '../../src/index.js';

const MINT = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
const pool = { attributes: { address: MINT, name: 'JUP / SOL', reserve_in_usd: '50000' } };
const config = loadConfig({});
const report: SolanaSecurityReport = {
  mintAddress: MINT, rpcUrl: config.solanaRpcUrl, slot: 420,
  tokenProgram: 'spl-token', isToken2022: false, decimals: 6, supplyRaw: '100000000', supplyUi: 100,
  mintAuthority: null, mintAuthorityRevoked: true, freezeAuthority: null, freezeAuthorityRevoked: true,
  token2022Extensions: [], topHolders: [], top1HolderPct: null, top5HoldersPct: null, top10HoldersPct: null,
  top20HoldersPct: null, warnings: [], holderConcentrationUnavailableReason: null,
};

const fetchMock: FetchLike = async url => {
  if (url.includes('/simple/')) return Response.json({ [MINT]: { usd: 1.5 } });
  if (url.includes('/ohlcv/')) return Response.json({ data: { attributes: {} } });
  if (url.includes('/search/pools')) return Response.json({ data: [] });
  if (url.includes('/pools') || url.includes('/trending_pools')) return Response.json({ data: [pool] });
  return Response.json({ data: { attributes: { name: 'Jupiter', symbol: 'JUP', total_reserve_in_usd: '300000' } } });
};

describe('Express API', () => {
  let api: ReturnType<typeof request>;
  let resolve: ReturnType<typeof setup>['resolve'];
  let trending: ReturnType<typeof setup>['trending'];

  function setup() {
    const coingecko = new CoinGeckoClient(config, fetchMock);
    return {
      app: createApp({ config, coingecko, solana: { inspectMint: async () => ({ report, sources: [] }) } }),
      resolve: vi.spyOn(coingecko, 'resolveSolanaToken'),
      trending: vi.spyOn(coingecko, 'getTrendingSolanaPools'),
    };
  }

  beforeEach(() => {
    const setupResult = setup();
    api = request(setupResult.app);
    ({ resolve, trending } = setupResult);
  });

  it('serves dashboard HTML with CoinGecko attribution', async () => {
    const res = await api.get('/').expect(200).expect('Content-Type', /html/);
    expect(res.text).toContain('sol-dd-agent');
    expect(res.text).toContain('href="https://www.coingecko.com/en/api"');
  });

  it('serves health, security and CORS headers', async () => {
    const res = await api.get('/api/health').expect(200)
      .expect('X-Content-Type-Options', 'nosniff')
      .expect('X-Frame-Options', 'SAMEORIGIN')
      .expect('Referrer-Policy', 'no-referrer')
      .expect('Access-Control-Allow-Origin', '*');
    expect(res.body).toEqual({
      ok: true, apiTier: 'public', solanaRpcUrl: config.solanaRpcUrl, mcpEndpoint: '/mcp', version: '1.0.0',
    });
  });

  it.each(['/api/analyze', '/api/analyze?query=%20', '/api/analyze?query=JUP&query=BONK'])(
    'returns 400 without a single nonempty query for %s',
    async url => {
      await api.get(url).expect(400, { error: 'Missing query parameter' });
      expect(resolve).not.toHaveBeenCalled();
    },
  );

  it('returns a due diligence report for a trimmed JUP query', async () => {
    const res = await api.get('/api/analyze').query({ query: ' JUP ' }).expect(200);
    expect(TokenDueDiligenceReportSchema.parse(res.body)).toMatchObject({
      query: 'JUP', resolvedMint: MINT, market: { symbol: 'JUP' },
    });
  });

  it('returns 404 for an unresolved symbol', async () => {
    await api.get('/api/analyze?query=UNRESOLVED').expect(404, { error: 'Solana token not found' });
  });

  it('returns a clean 502 for upstream failures', async () => {
    resolve.mockRejectedValueOnce(new HttpError(429, 'provider internal details'));
    await api.get('/api/analyze?query=JUP').expect(502, { error: 'Could not fetch token data from upstream providers' });
  });

  it('returns both validation issues for negative price and size', async () => {
    const res = await api.post('/api/price-guard').send({
      mintAddress: MINT, quotedPriceUsd: -1, tradeSizeUsd: -1,
    }).expect(400);
    expect(res.body).toMatchObject({ error: 'Invalid price guard request' });
    expect(res.body.issues.map((issue: { path: string[] }) => issue.path)).toEqual([
      ['quotedPriceUsd'], ['tradeSizeUsd'],
    ]);
    expect(resolve).not.toHaveBeenCalled();
  });

  it('returns a valid price guard result and uses default thresholds', async () => {
    const res = await api.post('/api/price-guard').send({
      mintAddress: MINT, quotedPriceUsd: 1.5, tradeSizeUsd: 250,
    }).expect(200);
    expect(PriceGuardResultSchema.parse(res.body)).toMatchObject({
      decision: 'ALLOW', thresholds: { maxDeviationPct: 2, maxPriceImpactPct: 3 },
    });
  });

  it.each([['', 12], ['?limit=45', 20], ['?limit=-3', 1], ['?limit=4.9', 4], ['?limit=invalid', 12]])(
    'returns trending pools for query suffix "%s" using limit %i',
    async (suffix, limit) => {
      const res = await api.get(`/api/trending${suffix}`).expect(200);
      const result = TrendingPoolsReportSchema.parse(res.body);
      expect(result.pools).toHaveLength(1);
      expect(result.provenance[0]?.provider).toBe('geckoterminal');
      expect(trending).toHaveBeenCalledWith(limit);
    },
  );

  it('initializes and lists tools over stateless Streamable HTTP', async () => {
    const accept = 'application/json, text/event-stream';
    const initialize = await api.post('/mcp').set('Accept', accept).send({
      jsonrpc: '2.0', id: 1, method: 'initialize',
      params: { protocolVersion: LATEST_PROTOCOL_VERSION, capabilities: {}, clientInfo: { name: 'unit-tests', version: '1.0.0' } },
    }).expect(200);
    expect(initialize.headers['mcp-session-id']).toBeUndefined();
    expect(initialize.body).toMatchObject({
      jsonrpc: '2.0', id: 1, result: { serverInfo: { name: 'sol-dd-agent' }, protocolVersion: LATEST_PROTOCOL_VERSION },
    });
    const listing = await api.post('/mcp').set('Accept', accept)
      .set('MCP-Protocol-Version', initialize.body.result.protocolVersion)
      .send({ jsonrpc: '2.0', id: 2, method: 'tools/list' }).expect(200);
    expect(listing.body.result.tools.map((tool: { name: string }) => tool.name)).toEqual([
      'analyze_solana_token', 'check_swap_price_guard', 'scout_solana_trending_pools',
    ]);
  });

  it.each(['get', 'delete'] as const)('rejects stateless MCP %s requests', async method => {
    await api[method]('/mcp').expect('Allow', 'POST').expect(405, {
      jsonrpc: '2.0', error: { code: -32000, message: 'Method not allowed' }, id: null,
    });
  });
});
