import { setTimeout as sleep } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';
import {
  analyzeSolanaToken, checkSwapPriceGuard, CoinGeckoClient, loadConfig, SolanaRpcVerifier,
  TokenDueDiligenceReportSchema, TrendingPoolsReportSchema, type FetchLike,
} from '../../src/index.js';

const config = loadConfig({});
let nextOnchainRequest = 0;
const pacedFetch: FetchLike = async (url, init) => {
  if (new URL(url).hostname === 'api.geckoterminal.com') {
    // Pace cache misses and retries so parallel snapshot requests do not burst the public tier.
    const now = performance.now();
    const start = Math.max(now, nextOnchainRequest);
    nextOnchainRequest = start + 3_000;
    if (start > now) await sleep(start - now);
  }
  return fetch(url, init);
};
const coingecko = new CoinGeckoClient({ ...config, cacheTtlMs: 300_000 }, pacedFetch);
const deps = { coingecko, solana: new SolanaRpcVerifier(config.solanaRpcUrl), apiTier: config.coingeckoApiTier };

async function inspect(symbol: string) {
  const report = TokenDueDiligenceReportSchema.parse(await analyzeSolanaToken(symbol, deps));
  console.info(symbol, {
    priceUsd: report.market.priceUsd,
    pools: report.market.topPools.length,
    mintAuthorityRevoked: report.solanaSecurity.mintAuthorityRevoked,
    freezeAuthorityRevoked: report.solanaSecurity.freezeAuthorityRevoked,
    providers: [...new Set(report.provenance.map(source => source.provider))],
  });
  return report;
}

describe('keyless Solana mainnet smoke tests', () => {
  it('analyzes JUP with live market data, revoked authorities, and source citations', async () => {
    const jup = await inspect('JUP');
    expect(jup.resolvedMint).toBe('JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN');
    expect(jup.market.priceUsd).toBeGreaterThan(0);
    expect(jup.market.topPools.length).toBeGreaterThan(0);
    expect(jup.solanaSecurity.mintAuthorityRevoked).toBe(true);
    expect(jup.solanaSecurity.freezeAuthorityRevoked).toBe(true);
    const providers = jup.provenance.map(source => source.provider);
    expect(providers.some(provider => provider === 'coingecko' || provider === 'geckoterminal')).toBe(true);
    expect(providers).toContain('solana-rpc');
    expect(jup.memoMarkdown).toContain('[Source:');
    expect(jup.memoMarkdown).toContain('https://www.coingecko.com/en/api');
  }, 30_000);

  it('analyzes BONK with a live price and revoked mint authority', async () => {
    const bonk = await inspect('BONK');
    expect(bonk.resolvedMint).toBe('DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263');
    expect(bonk.market.priceUsd).toBeGreaterThan(0);
    expect(bonk.solanaSecurity.mintAuthorityRevoked).toBe(true);
  }, 30_000);

  it('allows a normal JUP quote and blocks a 15% overpay', async () => {
    const mintAddress = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
    const { snapshot: { priceUsd: livePrice } } = await coingecko.getTokenMarketSnapshot(mintAddress);
    if (livePrice === null || livePrice <= 0) throw new Error('JUP live price is unavailable');
    const normal = await checkSwapPriceGuard({ mintAddress, quotedPriceUsd: livePrice, tradeSizeUsd: 250 }, deps);
    const inflated = await checkSwapPriceGuard({ mintAddress, quotedPriceUsd: livePrice * 1.15, tradeSizeUsd: 1000 }, deps);
    console.info('JUP price guard', { normal: normal.decision, inflated: inflated.decision });
    expect(normal.decision).toBe('ALLOW');
    expect(inflated.decision).toBe('BLOCK');
  }, 30_000);

  it('retrieves up to five real Solana pools with provenance', async () => {
    const { pools, sources } = await coingecko.getTrendingSolanaPools(5);
    const report = TrendingPoolsReportSchema.parse({
      generatedAt: new Date().toISOString(), apiTier: deps.apiTier, pools, provenance: sources,
    });
    console.info('Trending Solana pools', report.pools.length);
    expect(report.pools.length).toBeGreaterThan(0);
    expect(report.pools.length).toBeLessThanOrEqual(5);
    expect(report.provenance.some(source => source.provider === 'geckoterminal')).toBe(true);
    for (const pool of report.pools) {
      expect(pool.poolAddress).toBeTruthy();
      expect(pool.name).toBeTruthy();
      expect(pool.sourceUrl).toContain('https://www.geckoterminal.com/solana/pools/');
    }
  }, 30_000);
});
