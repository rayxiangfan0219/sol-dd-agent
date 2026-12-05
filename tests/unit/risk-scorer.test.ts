import { describe, expect, it } from 'vitest';
import { assessTokenRisk } from '../../src/engine/risk-scorer.js';
import type { MarketSnapshot, PoolSummary, SolanaSecurityReport } from '../../src/types/contracts.js';

const pool: PoolSummary = {
  poolAddress: 'pool', name: 'TOKEN / SOL', dex: 'orca', baseTokenAddress: 'token',
  quoteTokenAddress: null, priceUsd: 1, reserveUsd: 600_000, volume24hUsd: null,
  priceChange24hPct: null, txns24hBuys: null, txns24hSells: null, poolCreatedAt: null, sourceUrl: '',
};
const market: MarketSnapshot = {
  mintAddress: 'token', symbol: 'TOKEN', name: 'Token', decimals: 6, imageUrl: null, coingeckoCoinId: null,
  priceUsd: 1, marketCapUsd: null, fdvUsd: 10_000_000, volume24hUsd: 800_000, priceChange24hPct: null,
  totalLiquidityUsd: 1_000_000, coingeckoRank: null, categories: [],
  topPools: [pool, { ...pool, reserveUsd: 400_000 }, { ...pool, reserveUsd: null }], ohlcv24h: [],
};
const security: SolanaSecurityReport = {
  mintAddress: 'token', rpcUrl: '', slot: 420, tokenProgram: 'spl-token', isToken2022: false, decimals: 6,
  supplyRaw: '1000000', supplyUi: 1, mintAuthority: null, mintAuthorityRevoked: true,
  freezeAuthority: null, freezeAuthorityRevoked: true, token2022Extensions: [], topHolders: [],
  top1HolderPct: 2, top5HoldersPct: 10, top10HoldersPct: 20, top20HoldersPct: 25, warnings: [],
  holderConcentrationUnavailableReason: null,
};

describe('risk scorer', () => {
  it.each([
    [{}, 100, 'LOW'],
    [{ mintAuthorityRevoked: false }, 70, 'MEDIUM'],
    [{ mintAuthorityRevoked: false, freezeAuthorityRevoked: false }, 45, 'HIGH'],
    [{ mintAuthorityRevoked: false, freezeAuthorityRevoked: false, top10HoldersPct: 90 }, 20, 'CRITICAL'],
  ] as const)('scores %j as %i (%s)', (overrides, score, level) => {
    const assessment = assessTokenRisk(market, { ...security, ...overrides });
    expect(assessment).toMatchObject({
      score, level, metrics: { liquidityToFdvRatio: 0.1, volumeToLiquidityRatio: 0.8, activePoolCount: 2, deepestPoolUsd: 600_000 },
    });
    expect(assessment.factors.every(factor => factor.sourceRef === 'Solana RPC slot #420')).toBe(true);
  });

  it.each([
    [10_000, 2_000_000, 200_000, [20, 8]],
    [50_000, 10_000_000, 1_000_001, [10, 8, 10]],
    [250_000, null, null, []],
    [5_000, 1_000_001, 110_000, [30, 15, 10]],
  ] as const)('applies the specified strict liquidity thresholds for %i', (totalLiquidityUsd, fdvUsd, volume24hUsd, penalties) => {
    const result = assessTokenRisk({ ...market, totalLiquidityUsd, fdvUsd, volume24hUsd }, security);
    expect(result.factors.map(factor => factor.penalty)).toEqual(penalties);
  });

  it('penalizes transfer hooks and frozen defaults and clamps the score to zero', () => {
    const withExtensions = {
      ...security, isToken2022: true, token2022Extensions: ['transferHook', 'defaultAccountState'],
    };
    expect(assessTokenRisk(market, withExtensions).factors[0].penalty).toBe(10);
    const frozen = { ...withExtensions, warnings: ['Token-2022 defaultAccountState is frozen.'] };
    expect(assessTokenRisk(market, frozen).factors[0].penalty).toBe(20);
    expect(assessTokenRisk({ ...market, totalLiquidityUsd: 1 }, {
      ...frozen, mintAuthorityRevoked: false, freezeAuthorityRevoked: false, top10HoldersPct: 100,
    }).score).toBe(0);
  });

  it('leaves missing ratios and pool depth unavailable', () => {
    const result = assessTokenRisk({ ...market, totalLiquidityUsd: null, topPools: [] }, { ...security, top10HoldersPct: null });
    expect(result.metrics).toEqual({ liquidityToFdvRatio: null, volumeToLiquidityRatio: null, activePoolCount: 0, deepestPoolUsd: null });
    expect(result.factors).toEqual([]);
  });
});
