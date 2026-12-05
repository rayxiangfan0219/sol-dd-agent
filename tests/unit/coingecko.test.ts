import { describe, expect, it, vi } from 'vitest';
import { CoinGeckoClient } from '../../src/clients/coingecko.js';
import { HttpClient, type FetchLike } from '../../src/clients/http.js';
import type { ApiTier } from '../../src/types/contracts.js';

const JUP = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
const SOL = 'So11111111111111111111111111111111111111112';
const TEST_KEY = 'mock-header-value';
const pool = {
  attributes: { address: SOL, name: 'JUP / SOL', reserve_in_usd: '55000', base_token_price_usd: '1.1',
    transactions: { h24: { buys: 12, sells: 20 } } },
  relationships: { base_token: { data: { id: `solana_${JUP}` } }, dex: { data: { id: 'orca' } } },
};

function client(tier: ApiTier, fetch: FetchLike, cacheTtlMs = 60_000) {
  return new CoinGeckoClient({ coingeckoApiTier: tier, coingeckoApiKey: TEST_KEY, cacheTtlMs }, fetch);
}

function responseFor(url: string) {
  if (url.includes('/ohlcv/')) return Response.json({ data: { attributes: { ohlcv_list: [[200, 1, 2, 0.9, 1.3, 20], [100, 1, 2, 0.8, 1.2, 10]] } } });
  if (url.includes('/simple/')) return Response.json({ [JUP]: { usd: 1.2, usd_market_cap: 100_000 } });
  if (url.includes('/coins/')) return Response.json({ market_cap_rank: 32, categories: ['DeFi'] });
  if (url.includes('/pools')) return Response.json({ data: [pool] });
  return Response.json({ data: { attributes: {
    symbol: 'JUP', name: 'Jupiter', price_usd: '1.1', fdv_usd: '450000', total_reserve_in_usd: '80000',
    market_cap_usd: null, volume_usd: { h24: 'not a number' }, coingecko_coin_id: 'jupiter-exchange-solana',
  } } });
}

describe('CoinGecko client', () => {
  it.each(['public', 'demo', 'pro'] as const)('routes %s credentials and records provenance per API', async tier => {
    const fetch = vi.fn<FetchLike>(async url => responseFor(url));
    const result = await client(tier, fetch).getTokenMarketSnapshot(JUP);
    const market = fetch.mock.calls.find(([url]) => url.includes('/simple/'))!;
    const token = fetch.mock.calls.find(([url]) => url.includes(`/tokens/${JUP}`) && !url.includes('/pools'))!;
    const headers = new Headers(market[1]?.headers);
    expect(new URL(market[0]).hostname).toBe(tier === 'pro' ? 'pro-api.coingecko.com' : 'api.coingecko.com');
    expect(headers.get('x-cg-demo-api-key')).toBe(tier === 'demo' ? TEST_KEY : null);
    expect(headers.get('x-cg-pro-api-key')).toBe(tier === 'pro' ? TEST_KEY : null);
    expect(token[0]).toBe(tier === 'pro'
      ? `https://pro-api.coingecko.com/api/v3/onchain/networks/solana/tokens/${JUP}`
      : `https://api.geckoterminal.com/api/v2/networks/solana/tokens/${JUP}`);
    expect(new Headers(token[1]?.headers).get('x-cg-pro-api-key')).toBe(tier === 'pro' ? TEST_KEY : null);
    expect(new Headers(token[1]?.headers).get('accept')).toBe('application/json');
    expect(result.sources).toHaveLength(5);
    expect(result.sources).toContainEqual(expect.objectContaining({
      provider: 'coingecko', endpoint: '/simple/token_price/solana', sourceUrl: market[0], tier, cached: false,
      fetchedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
    }));
    expect(JSON.stringify(result.sources)).not.toContain(TEST_KEY);
    expect(result.snapshot).toMatchObject({ priceUsd: 1.2, marketCapUsd: 100_000, fdvUsd: 450_000,
      volume24hUsd: null, totalLiquidityUsd: 80_000, coingeckoRank: 32, categories: ['DeFi'] });
    expect(result.snapshot.ohlcv24h.map(candle => candle.timestamp)).toEqual([100, 200]);
    expect(result.snapshot.topPools[0]).toMatchObject({ baseTokenAddress: JUP, reserveUsd: 55_000, txns24hBuys: 12 });
  });

  it.each([401, 403, 404])('falls back from Pro onchain HTTP %i without forwarding credentials', async status => {
    const fetch = vi.fn<FetchLike>(async url => url.includes('/onchain/')
      ? new Response(TEST_KEY, { status }) : Response.json({ data: [pool] }));
    const { pools, sources } = await client('pro', fetch).getTrendingSolanaPools();
    expect(pools).toHaveLength(1);
    expect(sources[0]).toMatchObject({ provider: 'geckoterminal', tier: 'public', note: expect.stringContaining(`HTTP ${status}`) });
    expect(new Headers(fetch.mock.calls[1][1]?.headers).get('x-cg-pro-api-key')).toBeNull();
  });

  it('uses cached fetch timestamps and returns cached provenance', async () => {
    const fetch = vi.fn<FetchLike>(async () => Response.json({ data: [pool] }));
    const cg = client('public', fetch);
    const first = await cg.getTrendingSolanaPools();
    const second = await cg.getTrendingSolanaPools();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(second.sources[0]).toEqual({ ...first.sources[0], cached: true });
  });

  it('refreshes an expired cache entry', async () => {
    vi.useFakeTimers();
    try {
      const fetch = vi.fn<FetchLike>(async () => Response.json({ data: [pool] }));
      const cg = client('public', fetch, 10);
      await cg.getTrendingSolanaPools();
      vi.setSystemTime(Date.now() + 11);
      const refreshed = await cg.getTrendingSolanaPools();
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(refreshed.sources[0].cached).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it('retries 429 and 503 and records the successful call', async () => {
    const fetch = vi.fn<FetchLike>()
      .mockResolvedValueOnce(new Response(null, { status: 429, headers: { 'Retry-After': '0' } }))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ data: [pool] }));
    const { sources } = await client('public', fetch).getTrendingSolanaPools();
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(sources[0]).toMatchObject({ endpoint: '/networks/solana/trending_pools', cached: false });
  });

  it('caps retries and omits response bodies from errors', async () => {
    const fetch = vi.fn<FetchLike>(async () => new Response(TEST_KEY, { status: 429 }));
    const http = new HttpClient(0, fetch);
    const pending = http.get({ provider: 'coingecko', tier: 'public', endpoint: '/test', sourceUrl: 'https://api.coingecko.com/test' });
    await expect(pending).rejects.toThrow(/^coingecko returned HTTP 429$/);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it('resolves known symbols and valid mints without I/O', async () => {
    const fetch = vi.fn<FetchLike>();
    const cg = client('public', fetch);
    expect(await cg.resolveSolanaToken(' jup ')).toEqual({ mintAddress: JUP, symbolHint: 'JUP', sources: [] });
    expect(await cg.resolveSolanaToken(JUP)).toEqual({ mintAddress: JUP, sources: [] });
    for (const symbol of ['BONK', 'WIF', 'SOL', 'USDC', 'RAY', 'PYTH', 'JTO', 'ORCA', 'POPCAT', 'PENGU', 'FARTCOIN']) {
      const result = await cg.resolveSolanaToken(symbol);
      expect(await cg.resolveSolanaToken(result.mintAddress)).toEqual({ mintAddress: result.mintAddress, sources: [] });
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it('restricts symbol search to a matching Solana base token', async () => {
    const fetch = vi.fn<FetchLike>(async () => Response.json({ data: [
      { ...pool, attributes: { ...pool.attributes, name: 'OTHER / NEW' } },
      { ...pool, attributes: { ...pool.attributes, name: 'NEW / SOL' } },
    ] }));
    const result = await client('public', fetch).resolveSolanaToken('new');
    expect(result).toMatchObject({ mintAddress: JUP, symbolHint: 'NEW', sources: [
      { sourceUrl: 'https://api.geckoterminal.com/api/v2/search/pools?query=new&network=solana&include=base_token' },
    ] });
  });

  it('preserves core market fields when secondary endpoints fail', async () => {
    const fetch = vi.fn<FetchLike>(async url => url.includes('/simple/')
      ? new Response(null, { status: 429 }) : url.includes('/coins/') || url.includes('/ohlcv/')
        ? new Response(null, { status: 403 }) : responseFor(url));
    const { snapshot, sources } = await client('demo', fetch).getTokenMarketSnapshot(JUP);
    expect(snapshot).toMatchObject({ priceUsd: 1.1, marketCapUsd: null, coingeckoRank: null, ohlcv24h: [] });
    expect(sources).toHaveLength(2);
  });

  it('falls back to the top pools and applies the requested limit', async () => {
    const fetch = vi.fn<FetchLike>(async url => url.includes('trending_pools')
      ? new Response(null, { status: 404 }) : Response.json({ data: [pool, pool] }));
    const result = await client('public', fetch).getTrendingSolanaPools(1);
    expect(result.pools).toHaveLength(1);
    expect(result.sources[0]).toMatchObject({ endpoint: '/networks/solana/pools', note: expect.stringContaining('top-pools') });
  });
});
