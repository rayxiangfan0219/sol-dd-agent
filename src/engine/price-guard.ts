import type { z } from 'zod';
import type { CoinGeckoClient } from '../clients/coingecko.js';
import { PriceGuardRequestSchema, type PriceGuardResult } from '../types/contracts.js';
import { marketSource, poolSource } from './market-sources.js';

const guardInputSchema = PriceGuardRequestSchema.extend({
  quotedPriceUsd: PriceGuardRequestSchema.shape.quotedPriceUsd.finite(),
  tradeSizeUsd: PriceGuardRequestSchema.shape.tradeSizeUsd.finite(),
});

export async function checkSwapPriceGuard(
  input: z.input<typeof PriceGuardRequestSchema>,
  deps: { coingecko: Pick<CoinGeckoClient, 'resolveSolanaToken' | 'getTokenMarketSnapshot'> },
): Promise<PriceGuardResult> {
  const request = guardInputSchema.parse(input);
  const { quotedPriceUsd, tradeSizeUsd, maxDeviationPct, maxPriceImpactPct } = request;
  const resolved = await deps.coingecko.resolveSolanaToken(request.mintAddress);
  const { snapshot, sources } = await deps.coingecko.getTokenMarketSnapshot(resolved.mintAddress);
  const reserves = snapshot.topPools.flatMap(pool => pool.reserveUsd === null ? [] : [pool.reserveUsd]);
  const deepestPoolReserveUsd = reserves.length ? Math.max(...reserves) : null;
  const reserve = deepestPoolReserveUsd ?? snapshot.totalLiquidityUsd;
  const depth = reserve === null ? null : reserve * 0.5;
  const referencePriceUsd = snapshot.priceUsd !== null && snapshot.priceUsd > 0 ? snapshot.priceUsd : null;
  const rawDeviation = referencePriceUsd === null ? null : ((quotedPriceUsd - referencePriceUsd) / referencePriceUsd) * 100;
  const deviationPct = Number.isFinite(rawDeviation) ? rawDeviation : null;
  const estimatedPriceImpactPct = depth === null ? null : 100 / (1 + depth / tradeSizeUsd);
  const recommendedMaxTradeUsd = depth === null ? null : depth * (maxPriceImpactPct / (100 - maxPriceImpactPct));
  const priceSource = marketSource(sources, 'priceUsd');
  const liquiditySource = deepestPoolReserveUsd === null ? marketSource(sources) : poolSource(sources);
  const liquidityBasis = deepestPoolReserveUsd === null ? 'Total DEX liquidity fallback' : 'Deepest pool reserve';
  const blocks: string[] = [];
  const warnings: string[] = [];
  if (referencePriceUsd === null) {
    blocks.push(`A positive reference price is unavailable. [Source: ${priceSource}]`);
  } else if (deviationPct === null) {
    blocks.push(`Quote $${quotedPriceUsd} vs reference $${referencePriceUsd} exceeds the ${maxDeviationPct * 2}% block threshold. [Source: ${priceSource}]`);
  } else {
    const absolute = Math.abs(deviationPct);
    const deviation = `Quote $${quotedPriceUsd} vs reference $${referencePriceUsd} gives ${deviationPct.toFixed(4)}% deviation`;
    if (absolute >= maxDeviationPct * 2) {
      blocks.push(`${deviation}; absolute deviation reaches the ${maxDeviationPct * 2}% block threshold. [Source: ${priceSource}]`);
    } else if (deviationPct > maxDeviationPct * 1.5) {
      blocks.push(`${deviation}; overpay exceeds the ${maxDeviationPct * 1.5}% block threshold. [Source: ${priceSource}]`);
    } else if (absolute > maxDeviationPct) {
      warnings.push(`${deviation}; absolute deviation exceeds ${maxDeviationPct}%. [Source: ${priceSource}]`);
    }
  }
  if (estimatedPriceImpactPct !== null) {
    const impact = `Estimated impact for $${tradeSizeUsd} at $${depth} single-side depth is ${estimatedPriceImpactPct.toFixed(4)}%`;
    if (estimatedPriceImpactPct >= maxPriceImpactPct * 2) {
      blocks.push(`${impact}; it reaches the ${maxPriceImpactPct * 2}% block threshold. [Source: ${liquiditySource}]`);
    } else if (estimatedPriceImpactPct > maxPriceImpactPct) {
      warnings.push(`${impact}; it exceeds ${maxPriceImpactPct}%. [Source: ${liquiditySource}]`);
    }
  }
  if (reserve === null) {
    warnings.push(`Liquidity is unavailable; price impact cannot be estimated. [Source: ${liquiditySource}]`);
  } else if (reserve < 5_000) {
    blocks.push(`${liquidityBasis} is $${reserve}, below $5,000. [Source: ${liquiditySource}]`);
  } else if (reserve < 25_000) {
    warnings.push(`${liquidityBasis} is $${reserve}, below $25,000. [Source: ${liquiditySource}]`);
  }

  const decision = blocks.length ? 'BLOCK' : warnings.length ? 'WARN' : 'ALLOW';
  const reasons = decision === 'ALLOW' ? [
    `Quote $${quotedPriceUsd} vs reference $${referencePriceUsd} gives ${deviationPct?.toFixed(4)}% deviation within ±${maxDeviationPct}%. [Source: ${priceSource}]`,
    `Estimated impact ${estimatedPriceImpactPct?.toFixed(4)}% is within ${maxPriceImpactPct}% with $${reserve} in liquidity. [Source: ${liquiditySource}]`,
  ] : [...blocks, ...warnings];
  return {
    decision, mintAddress: resolved.mintAddress, symbol: snapshot.symbol, quotedPriceUsd, referencePriceUsd,
    deviationPct, tradeSizeUsd, deepestPoolReserveUsd, totalLiquidityUsd: snapshot.totalLiquidityUsd,
    estimatedPriceImpactPct, thresholds: { maxDeviationPct, maxPriceImpactPct }, reasons, recommendedMaxTradeUsd,
    generatedAt: new Date().toISOString(), provenance: [...resolved.sources, ...sources],
  };
}
