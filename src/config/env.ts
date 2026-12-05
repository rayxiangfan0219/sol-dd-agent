import dotenv from 'dotenv';
import { ApiTier } from '../types/contracts.js';

dotenv.config();

export interface AppConfig {
  coingeckoApiKey: string | null;
  coingeckoApiTier: ApiTier;
  solanaRpcUrl: string;
  port: number;
  cacheTtlMs: number;
}

export function resolveApiTier(
  rawTier: string | undefined,
  apiKey: string | null,
): ApiTier {
  const normalized = (rawTier ?? 'auto').trim().toLowerCase();
  if (normalized === 'pro') {
    return apiKey ? 'pro' : 'public';
  }
  if (normalized === 'demo') {
    return apiKey ? 'demo' : 'public';
  }
  if (normalized === 'public') {
    return 'public';
  }
  // auto
  if (!apiKey) return 'public';
  return 'demo';
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const rawKey = env.COINGECKO_API_KEY?.trim() || null;
  const coingeckoApiTier = resolveApiTier(env.COINGECKO_API_TIER, rawKey);
  const solanaRpcUrl =
    env.SOLANA_RPC_URL?.trim() || 'https://api.mainnet-beta.solana.com';
  const parsedPort = Number.parseInt(env.PORT ?? '3080', 10);
  const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 3080;
  const parsedTtl = Number.parseInt(env.CACHE_TTL_SECONDS ?? '60', 10);
  const cacheTtlMs =
    (Number.isFinite(parsedTtl) && parsedTtl >= 0 ? parsedTtl : 60) * 1000;

  return {
    coingeckoApiKey: rawKey,
    coingeckoApiTier,
    solanaRpcUrl,
    port,
    cacheTtlMs,
  };
}
