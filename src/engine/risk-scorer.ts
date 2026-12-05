import type { MarketSnapshot, RiskAssessment, RiskFactor, SolanaSecurityReport } from '../types/contracts.js';

export function assessTokenRisk(market: MarketSnapshot, security: SolanaSecurityReport): RiskAssessment {
  const { totalLiquidityUsd: liquidity, fdvUsd: fdv, volume24hUsd: volume, topPools } = market;
  const liquidityToFdvRatio = liquidity !== null && fdv !== null && fdv > 0 ? liquidity / fdv : null;
  const volumeToLiquidityRatio = volume !== null && liquidity !== null && liquidity > 0 ? volume / liquidity : null;
  const reserves = topPools.flatMap(pool => pool.reserveUsd === null ? [] : [pool.reserveUsd]);
  const metrics = {
    liquidityToFdvRatio, volumeToLiquidityRatio,
    activePoolCount: reserves.filter(reserve => reserve > 0).length,
    deepestPoolUsd: reserves.length ? Math.max(...reserves) : null,
  };
  const factors: RiskFactor[] = [];
  const rpc = security.slot === null ? 'Solana Mainnet RPC' : `Solana RPC slot #${security.slot}`;
  const onchain = 'GeckoTerminal / CoinGecko Onchain';
  const add = (
    code: string, category: RiskFactor['category'], penalty: number, title: string, detail: string, sourceRef: string,
  ) => factors.push({
    code, category, penalty, title, detail, sourceRef,
    severity: penalty >= 25 ? 'critical' : penalty >= 15 ? 'high' : penalty >= 10 ? 'medium' : 'low',
  });

  if (security.mintAuthorityRevoked === false) {
    add('mint-authority', 'authority', 30, 'Active mint authority', 'The authority can issue more tokens.', rpc);
  }
  if (security.freezeAuthorityRevoked === false) {
    add('freeze-authority', 'authority', 25, 'Active freeze authority', 'The authority can freeze token accounts.', rpc);
  }
  if (security.isToken2022) {
    const risky = security.token2022Extensions.filter(name => ['permanentDelegate', 'transferHook'].includes(name));
    const frozen = security.warnings.includes('Token-2022 defaultAccountState is frozen.');
    if (frozen) risky.push('defaultAccountState (frozen)');
    if (risky.length) {
      const penalty = frozen || risky.includes('permanentDelegate') ? 20 : 10;
      add('token-2022-extensions', 'authority', penalty, 'Token-2022 transfer controls', risky.join(', '), rpc);
    }
  }

  const concentration = security.top10HoldersPct;
  if (concentration !== null && concentration > 30) {
    const penalty = concentration > 80 ? 25 : concentration > 50 ? 15 : 8;
    add('holder-concentration', 'concentration', penalty, 'Top 10 token account concentration',
      `Top 10 token accounts hold ${concentration.toFixed(2)}% of supply.`, rpc);
  }
  if (liquidity !== null && liquidity < 250_000) {
    const penalty = liquidity < 10_000 ? 30 : liquidity < 50_000 ? 20 : 10;
    add('liquidity-depth', 'liquidity', penalty, 'Limited DEX liquidity', `Total DEX liquidity is $${liquidity}.`, onchain);
  }
  if (liquidityToFdvRatio !== null && liquidityToFdvRatio < 0.015) {
    add('liquidity-to-fdv', 'liquidity', liquidityToFdvRatio < 0.005 ? 15 : 8, 'Low liquidity relative to FDV',
      `Liquidity is ${(liquidityToFdvRatio * 100).toFixed(2)}% of FDV.`, onchain);
  }
  if (volumeToLiquidityRatio !== null && volumeToLiquidityRatio > 20) {
    add('volume-to-liquidity', 'market', 10, 'High volume relative to liquidity',
      `24h volume is ${volumeToLiquidityRatio.toFixed(2)} times liquidity.`, `CoinGecko / ${onchain}`);
  }

  const score = Math.max(0, Math.min(100, 100 - factors.reduce((sum, factor) => sum + factor.penalty, 0)));
  const level = score >= 80 ? 'LOW' : score >= 60 ? 'MEDIUM' : score >= 35 ? 'HIGH' : 'CRITICAL';
  return { score, level, summary: `${level} risk based on ${factors.length} scored factors with available data.`, factors, metrics };
}
