import type { CoinGeckoClient } from '../clients/coingecko.js';
import type { SolanaRpcVerifier } from '../clients/solana-rpc.js';
import type { ApiTier, TokenDueDiligenceReport } from '../types/contracts.js';
import { marketSource, poolSource } from './market-sources.js';
import { assessTokenRisk } from './risk-scorer.js';

const NA = 'N/A (unavailable from source)';
const usd = (value: number | null) => value === null ? NA : `$${value.toLocaleString('en-US', { maximumSignificantDigits: 8 })}`;
const pct = (value: number | null) => value === null ? NA : `${value.toFixed(2)}%`;
const escape = (value: string) => value.replace(/[\\`*_{}[\]()#!|<>]/g, '\\$&').replace(/\s+/g, ' ');
const authority = (revoked: boolean | null, address: string | null) =>
  revoked === null ? NA : revoked ? 'Revoked' : `Active (${address ?? NA})`;

export async function analyzeSolanaToken(
  query: string,
  deps: {
    coingecko: Pick<CoinGeckoClient, 'resolveSolanaToken' | 'getTokenMarketSnapshot'>;
    solana: Pick<SolanaRpcVerifier, 'inspectMint'>;
    apiTier: ApiTier;
  },
): Promise<TokenDueDiligenceReport> {
  const resolved = await deps.coingecko.resolveSolanaToken(query);
  const resolvedMint = resolved.mintAddress;
  const [marketResult, securityResult] = await Promise.all([
    deps.coingecko.getTokenMarketSnapshot(resolvedMint),
    deps.solana.inspectMint(resolvedMint),
  ]);
  const market = marketResult.snapshot;
  const solanaSecurity = securityResult.report;
  const risk = assessTokenRisk(market, solanaSecurity);
  const provenance = [...resolved.sources, ...marketResult.sources, ...securityResult.sources];
  const attribution = {
    coingeckoText: 'Market data by CoinGecko', coingeckoUrl: 'https://www.coingecko.com/en/api',
    geckoTerminalText: 'Onchain data by GeckoTerminal', geckoTerminalUrl: 'https://www.geckoterminal.com',
  };
  const rpc = solanaSecurity.slot === null ? 'Solana RPC' : `Solana RPC slot #${solanaSecurity.slot}`;
  const holders = securityResult.sources.find(item => item.endpoint === 'getTokenLargestAccounts');
  const holderRpc = holders?.note?.startsWith('Solana RPC slot #') ? holders.note : 'Solana RPC';
  const onchain = marketSource(marketResult.sources);
  const pools = poolSource(marketResult.sources);
  const cite = (source: string) => `[Source: ${source}]`;
  const price = cite(marketSource(marketResult.sources, 'priceUsd'));
  const cap = cite(marketSource(marketResult.sources, 'marketCapUsd'));
  const volumeSource = marketSource(marketResult.sources, 'volume24hUsd');
  const { liquidityToFdvRatio, volumeToLiquidityRatio, activePoolCount, deepestPoolUsd } = risk.metrics;
  const memoMarkdown = [
    `# ${escape(market.name)} (${escape(market.symbol)})`,
    '',
    `Mint: \`${resolvedMint}\``,
    '',
    '## Executive Summary',
    '',
    `- Risk Score: **${risk.score}/100** [Source: Risk factors below]`,
    `- Risk Level: **${risk.level}** [Source: Risk factors below]`,
    `- Price: ${usd(market.priceUsd)} ${price}`,
    `- Market Cap: ${usd(market.marketCapUsd)} ${cap}`,
    `- FDV: ${usd(market.fdvUsd)} ${cite(onchain)}`,
    `- 24h Volume: ${usd(market.volume24hUsd)} ${cite(volumeSource)}`,
    `- Total DEX Liquidity: ${usd(market.totalLiquidityUsd)} ${cite(onchain)}`,
    '',
    '## Onchain Security Checklist',
    '',
    `- Mint Authority: ${authority(solanaSecurity.mintAuthorityRevoked, solanaSecurity.mintAuthority)} ${cite(rpc)}`,
    `- Freeze Authority: ${authority(solanaSecurity.freezeAuthorityRevoked, solanaSecurity.freezeAuthority)} ${cite(rpc)}`,
    `- Token Program: ${solanaSecurity.tokenProgram ?? NA} ${cite(rpc)}`,
    `- Extensions: ${solanaSecurity.token2022Extensions.map(escape).join(', ') || (solanaSecurity.tokenProgram ? 'None reported' : NA)} ${cite(rpc)}`,
    ...([['Top 1', solanaSecurity.top1HolderPct], ['Top 10', solanaSecurity.top10HoldersPct], ['Top 20', solanaSecurity.top20HoldersPct]] as const)
      .map(([label, value]) => `- ${label} token account concentration: ${pct(value)} ${cite(holderRpc)}`),
    ...(solanaSecurity.holderConcentrationUnavailableReason ? [`- ${solanaSecurity.holderConcentrationUnavailableReason}`] : []),
    '',
    '## Risk Factors & Liquidity Diagnostics',
    '',
    ...risk.factors.map(factor => {
      let source = factor.sourceRef;
      if (factor.category === 'concentration') source = holderRpc;
      if (factor.category === 'liquidity') source = onchain;
      if (factor.code === 'volume-to-liquidity') source = [...new Set([volumeSource, onchain])].join(' / ');
      return `- **−${factor.penalty} ${factor.title}** — ${escape(factor.detail)} ${cite(source)}`;
    }),
    ...(risk.factors.length ? [] : ['- No deductions from the available data.']),
    `- Liquidity to FDV: ${pct(liquidityToFdvRatio === null ? null : liquidityToFdvRatio * 100)} ${cite(onchain)}`,
    `- Volume to liquidity: ${volumeToLiquidityRatio === null ? NA : `${volumeToLiquidityRatio.toFixed(2)}×`} ${cite([...new Set([volumeSource, onchain])].join(' / '))}`,
    `- Active pools in the top-pools response: ${deepestPoolUsd === null && !marketResult.sources.some(source => source.endpoint.endsWith('/pools')) ? NA : activePoolCount} ${cite(pools)}`,
    `- Deepest reported pool: ${usd(deepestPoolUsd)} ${cite(pools)}`,
    '',
    '## Top Active Solana DEX Pools',
    '',
    '| Pool | DEX | Reserve | 24h Volume | Source |',
    '| --- | --- | ---: | ---: | --- |',
    ...market.topPools.map(pool => `| ${escape(pool.name)} | ${escape(pool.dex)} | ${usd(pool.reserveUsd)} | ${usd(pool.volume24hUsd)} | ${cite(pools)} |`),
    ...(market.topPools.length ? [] : [`| ${NA} | | | | ${cite(pools)} |`]),
    '',
    '## Complete Data Provenance & Attribution',
    '',
    ...provenance.map(source => `- ${source.provider} · ${escape(source.endpoint)} · ${source.tier} · ${source.fetchedAt}${source.cached ? ' (cached)' : ''} · <${source.sourceUrl}>${source.note ? ` · ${escape(source.note)}` : ''}`),
    `- [${attribution.coingeckoText}](${attribution.coingeckoUrl})`,
    `- [${attribution.geckoTerminalText}](${attribution.geckoTerminalUrl})`,
  ].join('\n');
  return { query, resolvedMint, generatedAt: new Date().toISOString(), apiTier: deps.apiTier,
    market, solanaSecurity, risk, memoMarkdown, provenance, attribution };
}
