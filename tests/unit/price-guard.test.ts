import { describe, expect, it, vi } from 'vitest';
import { CoinGeckoClient } from '../../src/clients/coingecko.js';
import type { FetchLike } from '../../src/clients/http.js';
import { checkSwapPriceGuard } from '../../src/engine/price-guard.js';

const MINT = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';

function setup({ price = 100, reserve = 100_000, liquidity = 200_000 }: {
  price?: number | null; reserve?: number | null; liquidity?: number | null;
} = {}) {
  const fetch = vi.fn<FetchLike>(async url => {
    if (url.includes('/simple/')) return Response.json({ [MINT]: { usd: price } });
    if (url.includes('/ohlcv/')) return Response.json({ data: { attributes: {} } });
    if (url.endsWith('/pools?page=1')) {
      return Response.json({ data: reserve === null ? [] : [
        { attributes: { address: MINT, reserve_in_usd: reserve / 2 } },
        { attributes: { address: 'So11111111111111111111111111111111111111112', reserve_in_usd: reserve } },
      ] });
    }
    return Response.json({ data: { attributes: { symbol: 'JUP', total_reserve_in_usd: liquidity } } });
  });
  return { coingecko: new CoinGeckoClient({
    coingeckoApiKey: null, coingeckoApiTier: 'public', cacheTtlMs: 60_000,
  }, fetch), fetch };
}

const input = { mintAddress: 'JUP', quotedPriceUsd: 100, tradeSizeUsd: 100 };

describe('swap price guard', () => {
  it('allows a normal quote and computes depth and maximum trade size from the deepest pool', async () => {
    const result = await checkSwapPriceGuard(input, setup());
    expect(result).toMatchObject({ decision: 'ALLOW', mintAddress: MINT, deviationPct: 0, deepestPoolReserveUsd: 100_000,
      thresholds: { maxDeviationPct: 2, maxPriceImpactPct: 3 }, referencePriceUsd: 100 });
    expect(result.estimatedPriceImpactPct).toBeCloseTo(100 / 50_100 * 100);
    expect(result.recommendedMaxTradeUsd).toBeCloseTo(50_000 * 3 / 97);
    expect(result.reasons.join(' ')).toContain('[Source: CoinGecko]');
  });

  it.each([
    [103, 'WARN'], [103.01, 'BLOCK'], [96, 'BLOCK'], [102, 'ALLOW'],
  ])('rates a USD %f quote as %s', async (quotedPriceUsd, decision) => {
    expect((await checkSwapPriceGuard({ ...input, quotedPriceUsd }, setup())).decision).toBe(decision);
  });

  it.each([
    [2_500, 'WARN'], [5_000, 'BLOCK'],
  ])('rates a USD %f trade as %s based on impact', async (tradeSizeUsd, decision) => {
    const result = await checkSwapPriceGuard({ ...input, tradeSizeUsd }, setup());
    expect(result.decision).toBe(decision);
    expect(result.reasons.join(' ')).toContain('Estimated impact');
  });

  it.each([
    [4_999, 'BLOCK'], [5_000, 'WARN'], [24_999, 'WARN'], [25_000, 'ALLOW'],
  ])('rates reserve of USD %i as %s with little price impact', async (reserve, decision) => {
    const result = await checkSwapPriceGuard({ ...input, tradeSizeUsd: 1 }, setup({ reserve }));
    expect(result.decision).toBe(decision);
  });

  it('blocks if the reference price is missing', async () => {
    const result = await checkSwapPriceGuard(input, setup({ price: null }));
    expect(result).toMatchObject({ decision: 'BLOCK', deviationPct: null, referencePriceUsd: null });
  });

  it('uses half of total liquidity when pool reserve is unavailable', async () => {
    const result = await checkSwapPriceGuard(input, setup({ reserve: null, liquidity: 100_000 }));
    expect(result).toMatchObject({ decision: 'ALLOW', deepestPoolReserveUsd: null });
    expect(result.estimatedPriceImpactPct).toBeCloseTo(100 / 50_100 * 100);
  });

  it('warns when price impact cannot be assessed', async () => {
    const result = await checkSwapPriceGuard(input, setup({ reserve: null, liquidity: null }));
    expect(result).toMatchObject({ decision: 'WARN', estimatedPriceImpactPct: null, recommendedMaxTradeUsd: null });
  });

  it('rejects invalid arguments before fetching data', async () => {
    const deps = setup();
    await expect(checkSwapPriceGuard({ ...input, maxPriceImpactPct: 51 }, deps)).rejects.toThrow();
    expect(deps.fetch).not.toHaveBeenCalled();
  });
});
