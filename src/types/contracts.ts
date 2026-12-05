import { z } from 'zod';

export const ApiTierSchema = z.enum(['public', 'demo', 'pro']);
export type ApiTier = z.infer<typeof ApiTierSchema>;

export const SourceProviderSchema = z.enum([
  'coingecko',
  'geckoterminal',
  'coingecko-onchain-pro',
  'solana-rpc',
]);
export type SourceProvider = z.infer<typeof SourceProviderSchema>;

export const SourceRecordSchema = z.object({
  id: z.string(),
  provider: SourceProviderSchema,
  endpoint: z.string(),
  sourceUrl: z.string(),
  fetchedAt: z.string(),
  tier: ApiTierSchema.or(z.literal('rpc')),
  cached: z.boolean(),
  note: z.string().optional(),
});
export type SourceRecord = z.infer<typeof SourceRecordSchema>;

export const OhlcvCandleSchema = z.object({
  timestamp: z.number(),
  open: z.number(),
  high: z.number(),
  low: z.number(),
  close: z.number(),
  volumeUsd: z.number(),
});
export type OhlcvCandle = z.infer<typeof OhlcvCandleSchema>;

export const PoolSummarySchema = z.object({
  poolAddress: z.string(),
  name: z.string(),
  dex: z.string(),
  baseTokenAddress: z.string().nullable(),
  quoteTokenAddress: z.string().nullable(),
  priceUsd: z.number().nullable(),
  reserveUsd: z.number().nullable(),
  volume24hUsd: z.number().nullable(),
  priceChange24hPct: z.number().nullable(),
  txns24hBuys: z.number().nullable(),
  txns24hSells: z.number().nullable(),
  poolCreatedAt: z.string().nullable(),
  sourceUrl: z.string(),
});
export type PoolSummary = z.infer<typeof PoolSummarySchema>;

export const MarketSnapshotSchema = z.object({
  mintAddress: z.string(),
  symbol: z.string(),
  name: z.string(),
  decimals: z.number().nullable(),
  imageUrl: z.string().nullable(),
  coingeckoCoinId: z.string().nullable(),
  priceUsd: z.number().nullable(),
  marketCapUsd: z.number().nullable(),
  fdvUsd: z.number().nullable(),
  volume24hUsd: z.number().nullable(),
  priceChange24hPct: z.number().nullable(),
  totalLiquidityUsd: z.number().nullable(),
  coingeckoRank: z.number().nullable(),
  categories: z.array(z.string()),
  topPools: z.array(PoolSummarySchema),
  ohlcv24h: z.array(OhlcvCandleSchema),
});
export type MarketSnapshot = z.infer<typeof MarketSnapshotSchema>;

export const TopHolderSchema = z.object({
  address: z.string(),
  amount: z.string(),
  uiAmount: z.number(),
  percentageOfSupply: z.number(),
});
export type TopHolder = z.infer<typeof TopHolderSchema>;

export const SolanaSecurityReportSchema = z.object({
  mintAddress: z.string(),
  rpcUrl: z.string(),
  slot: z.number().nullable(),
  tokenProgram: z.string().nullable(),
  isToken2022: z.boolean(),
  decimals: z.number().nullable(),
  supplyRaw: z.string().nullable(),
  supplyUi: z.number().nullable(),
  mintAuthority: z.string().nullable(),
  mintAuthorityRevoked: z.boolean().nullable(),
  freezeAuthority: z.string().nullable(),
  freezeAuthorityRevoked: z.boolean().nullable(),
  token2022Extensions: z.array(z.string()),
  topHolders: z.array(TopHolderSchema),
  top1HolderPct: z.number().nullable(),
  top5HoldersPct: z.number().nullable(),
  top10HoldersPct: z.number().nullable(),
  top20HoldersPct: z.number().nullable(),
  warnings: z.array(z.string()),
  holderConcentrationUnavailableReason: z.string().nullable(),
});
export type SolanaSecurityReport = z.infer<typeof SolanaSecurityReportSchema>;

export const RiskLevelSchema = z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']);
export type RiskLevel = z.infer<typeof RiskLevelSchema>;

export const RiskFactorSchema = z.object({
  code: z.string(),
  category: z.enum(['authority', 'concentration', 'liquidity', 'market', 'data-quality']),
  severity: z.enum(['info', 'low', 'medium', 'high', 'critical']),
  penalty: z.number(),
  title: z.string(),
  detail: z.string(),
  sourceRef: z.string(),
});
export type RiskFactor = z.infer<typeof RiskFactorSchema>;

export const RiskAssessmentSchema = z.object({
  score: z.number().min(0).max(100),
  level: RiskLevelSchema,
  summary: z.string(),
  factors: z.array(RiskFactorSchema),
  metrics: z.object({
    liquidityToFdvRatio: z.number().nullable(),
    volumeToLiquidityRatio: z.number().nullable(),
    activePoolCount: z.number(),
    deepestPoolUsd: z.number().nullable(),
  }),
});
export type RiskAssessment = z.infer<typeof RiskAssessmentSchema>;

export const TokenDueDiligenceReportSchema = z.object({
  query: z.string(),
  resolvedMint: z.string(),
  generatedAt: z.string(),
  apiTier: ApiTierSchema,
  market: MarketSnapshotSchema,
  solanaSecurity: SolanaSecurityReportSchema,
  risk: RiskAssessmentSchema,
  memoMarkdown: z.string(),
  provenance: z.array(SourceRecordSchema),
  attribution: z.object({
    coingeckoText: z.string(),
    coingeckoUrl: z.string(),
    geckoTerminalText: z.string(),
    geckoTerminalUrl: z.string(),
  }),
});
export type TokenDueDiligenceReport = z.infer<typeof TokenDueDiligenceReportSchema>;

export const PriceGuardDecisionSchema = z.enum(['ALLOW', 'WARN', 'BLOCK']);
export type PriceGuardDecision = z.infer<typeof PriceGuardDecisionSchema>;

export const PriceGuardRequestSchema = z.object({
  mintAddress: z.string().min(1),
  quotedPriceUsd: z.number().positive(),
  tradeSizeUsd: z.number().positive(),
  maxDeviationPct: z.number().positive().max(50).optional().default(2.0),
  maxPriceImpactPct: z.number().positive().max(50).optional().default(3.0),
});
export type PriceGuardRequest = z.infer<typeof PriceGuardRequestSchema>;

export const PriceGuardResultSchema = z.object({
  decision: PriceGuardDecisionSchema,
  mintAddress: z.string(),
  symbol: z.string(),
  quotedPriceUsd: z.number(),
  referencePriceUsd: z.number().nullable(),
  deviationPct: z.number().nullable(),
  tradeSizeUsd: z.number(),
  deepestPoolReserveUsd: z.number().nullable(),
  totalLiquidityUsd: z.number().nullable(),
  estimatedPriceImpactPct: z.number().nullable(),
  thresholds: z.object({
    maxDeviationPct: z.number(),
    maxPriceImpactPct: z.number(),
  }),
  reasons: z.array(z.string()),
  recommendedMaxTradeUsd: z.number().nullable(),
  generatedAt: z.string(),
  provenance: z.array(SourceRecordSchema),
});
export type PriceGuardResult = z.infer<typeof PriceGuardResultSchema>;

export const TrendingPoolsReportSchema = z.object({
  generatedAt: z.string(),
  apiTier: ApiTierSchema,
  pools: z.array(PoolSummarySchema),
  provenance: z.array(SourceRecordSchema),
});
export type TrendingPoolsReport = z.infer<typeof TrendingPoolsReportSchema>;
