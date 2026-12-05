import { PublicKey } from '@solana/web3.js';
import type { AppConfig } from '../config/env.js';
import type { MarketSnapshot, OhlcvCandle, PoolSummary, SourceRecord } from '../types/contracts.js';
import { HttpClient, HttpError, type FetchLike } from './http.js';

const MINTS = new Map(Object.entries({
  JUP: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
  BONK: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
  WIF: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
  SOL: 'So11111111111111111111111111111111111111112',
  USDC: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  RAY: '4k3Dyjzvzp8eMZWUXbBCjEvwSkkk59S5iCNLY3QrkX6R',
  PYTH: 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3',
  JTO: 'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL',
  ORCA: 'orcaEKTdK7LKz57vaAYr9QeNsVEPfiu6QeMU1kektZE',
  POPCAT: '7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr',
  PENGU: '2zMMhcVQEXDtdE6vsFS7S7D5oUodfJHE8vd1gnBouauv',
  FARTCOIN: '9BB6NFEcjBCtnNLFko2FqVQBq8HHM13kCyYcdQbgpump',
}));

type Fields = Record<string, unknown>;
type Resource = {
  attributes?: Fields;
  relationships?: Record<string, { data?: { id?: string } }>;
};

function fields(value: unknown): Fields {
  return value && typeof value === 'object' ? value as Fields : {};
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null;
}

function num(value: unknown): number | null {
  const parsed = typeof value === 'string' ? Number.parseFloat(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) ? parsed : null;
}

function mint(value: string): string | null {
  try {
    return new PublicKey(value).toBase58();
  } catch {
    return null;
  }
}

function address(id?: string): string | null {
  return id?.startsWith('solana_') ? mint(id.slice(7)) : null;
}

function normalizePool(pool: Resource, token?: string): PoolSummary[] {
  const a = pool.attributes ?? {};
  const poolAddress = mint(str(a.address) ?? '');
  if (!poolAddress) return [];
  const baseTokenAddress = address(pool.relationships?.base_token?.data?.id);
  const quoteTokenAddress = address(pool.relationships?.quote_token?.data?.id);
  const tokenPrice = token && token === quoteTokenAddress ? a.quote_token_price_usd : a.base_token_price_usd;
  const txns = fields(fields(a.transactions).h24);
  return [{
    poolAddress,
    name: str(a.name) ?? poolAddress,
    dex: pool.relationships?.dex?.data?.id ?? 'Unknown',
    baseTokenAddress,
    quoteTokenAddress,
    priceUsd: num(tokenPrice),
    reserveUsd: num(a.reserve_in_usd),
    volume24hUsd: num(fields(a.volume_usd).h24),
    priceChange24hPct: num(fields(a.price_change_percentage).h24),
    txns24hBuys: num(txns.buys),
    txns24hSells: num(txns.sells),
    poolCreatedAt: str(a.pool_created_at),
    sourceUrl: `https://www.geckoterminal.com/solana/pools/${poolAddress}`,
  }];
}

function candles(value: unknown): OhlcvCandle[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((row: unknown) => {
    if (!Array.isArray(row) || row.length < 6) return [];
    const [timestamp, open, high, low, close, volumeUsd] = row.map(num);
    if (timestamp === null || open === null || high === null || low === null || close === null || volumeUsd === null) return [];
    return [{ timestamp, open, high, low, close, volumeUsd }];
  }).sort((a, b) => a.timestamp - b.timestamp);
}

export class CoinGeckoClient {
  private readonly http: HttpClient;

  constructor(private readonly config: Pick<AppConfig, 'coingeckoApiKey' | 'coingeckoApiTier' | 'cacheTtlMs'>, fetch?: FetchLike) {
    this.http = new HttpClient(config.cacheTtlMs, fetch);
  }

  private market<T>(endpoint: string, params: Record<string, string>) {
    const tier = this.config.coingeckoApiTier;
    const domain = tier === 'pro' ? 'pro-api.coingecko.com' : 'api.coingecko.com';
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (tier !== 'public' && this.config.coingeckoApiKey) {
      headers[`x-cg-${tier}-api-key`] = this.config.coingeckoApiKey;
    }
    return this.http.get<T>({
      provider: 'coingecko', tier, endpoint,
      sourceUrl: `https://${domain}/api/v3${endpoint}?${new URLSearchParams(params)}`,
    }, headers);
  }

  private async onchain<T>(endpoint: string, params?: Record<string, string>) {
    const path = endpoint.startsWith('/search/') ? endpoint : `/networks/solana${endpoint}`;
    const query = params ? `?${new URLSearchParams(params)}` : '';
    const headers: Record<string, string> = { Accept: 'application/json' };
    let note: string | undefined;
    if (this.config.coingeckoApiTier === 'pro') {
      if (this.config.coingeckoApiKey) headers['x-cg-pro-api-key'] = this.config.coingeckoApiKey;
      try {
        return await this.http.get<T>({
          provider: 'coingecko-onchain-pro', tier: 'pro', endpoint: `/onchain${path}`,
          sourceUrl: `https://pro-api.coingecko.com/api/v3/onchain${path}${query}`,
        }, headers);
      } catch (error) {
        if (!(error instanceof HttpError) || ![401, 403, 404].includes(error.status)) throw error;
        note = `CoinGecko Pro onchain returned HTTP ${error.status}; used GeckoTerminal public API.`;
      }
    }
    const result = await this.http.get<T>({
      provider: 'geckoterminal', tier: 'public', endpoint: path,
      sourceUrl: `https://api.geckoterminal.com/api/v2${path}${query}`,
    }, { Accept: 'application/json' });
    if (note) result.source.note = note;
    return result;
  }

  async resolveSolanaToken(query: string): Promise<{ mintAddress: string; symbolHint?: string; sources: SourceRecord[] }> {
    const input = query.trim();
    if (!input) throw new Error('Enter a Solana mint address or token symbol.');
    const direct = mint(input);
    if (direct) return { mintAddress: direct, sources: [] };
    const symbol = input.toUpperCase();
    const known = MINTS.get(symbol);
    if (known) return { mintAddress: known, symbolHint: symbol, sources: [] };

    const result = await this.onchain<{ data: Resource[]; included?: Array<Resource & { id: string }> }>(
      '/search/pools', { query: input, network: 'solana', include: 'base_token' },
    );
    for (const pool of result.data.data ?? []) {
      const id = pool.relationships?.base_token?.data?.id;
      const token = result.data.included?.find(item => item.id === id);
      const baseSymbol = str(token?.attributes?.symbol)
        ?? str(pool.attributes?.name)?.split(' / ')[0].trim();
      const mintAddress = address(id);
      if (mintAddress && baseSymbol?.toUpperCase() === symbol) {
        return { mintAddress, symbolHint: baseSymbol, sources: [result.source] };
      }
    }
    throw new Error('No matching Solana base token found. Enter the mint address to analyze it directly.');
  }

  async getTokenMarketSnapshot(mintAddress: string): Promise<{ snapshot: MarketSnapshot; sources: SourceRecord[] }> {
    const tokenPath = `/tokens/${new PublicKey(mintAddress).toBase58()}`;
    const [token, pools, simple] = await Promise.all([
      this.onchain<{ data: Resource }>(tokenPath),
      this.onchain<{ data: Resource[] }>(`${tokenPath}/pools`, { page: '1' }).catch(() => undefined),
      this.market<Record<string, Fields>>('/simple/token_price/solana', {
        contract_addresses: mintAddress, vs_currencies: 'usd', include_market_cap: 'true',
        include_24hr_vol: 'true', include_24hr_change: 'true',
      }).catch(() => undefined),
    ]);
    if (!token.data?.data?.attributes) throw new Error('Onchain API returned no token attributes.');
    const a = token.data.data.attributes;
    const poolList = pools?.data?.data;
    const topPools = Array.isArray(poolList) ? poolList.flatMap(pool => normalizePool(pool, mintAddress)) : [];
    const coingeckoCoinId = str(a.coingecko_coin_id);
    const topPool = topPools[0];
    const [ohlcv, details] = await Promise.all([
      topPool && this.onchain<{ data: Resource }>(`/pools/${topPool.poolAddress}/ohlcv/hour`, {
        aggregate: '1', limit: '24', token: mintAddress,
      }).catch(() => undefined),
      coingeckoCoinId && this.market<Fields>(`/coins/${encodeURIComponent(coingeckoCoinId)}`, {
        localization: 'false', tickers: 'false', market_data: 'false',
        community_data: 'false', developer_data: 'false', sparkline: 'false',
      }).catch(() => undefined),
    ]);
    const quote = fields(simple?.data?.[mintAddress]);
    const info = fields(details ? details.data : null);
    const snapshot: MarketSnapshot = {
      mintAddress,
      symbol: str(a.symbol) ?? 'Unknown',
      name: str(a.name) ?? 'Unknown',
      decimals: num(a.decimals),
      imageUrl: str(a.image_url),
      coingeckoCoinId,
      priceUsd: num(quote.usd) ?? num(a.price_usd),
      marketCapUsd: num(quote.usd_market_cap) ?? num(a.market_cap_usd),
      fdvUsd: num(a.fdv_usd),
      volume24hUsd: num(quote.usd_24h_vol) ?? num(fields(a.volume_usd).h24),
      priceChange24hPct: num(quote.usd_24h_change),
      totalLiquidityUsd: num(a.total_reserve_in_usd),
      coingeckoRank: num(info.market_cap_rank),
      categories: Array.isArray(info.categories) ? info.categories.filter((item): item is string => typeof item === 'string') : [],
      topPools,
      ohlcv24h: candles(ohlcv?.data?.data?.attributes?.ohlcv_list),
    };
    const sources = [token.source, pools?.source, simple?.source, ohlcv?.source, details ? details.source : undefined]
      .filter((source): source is SourceRecord => source !== undefined);
    if (simple) {
      const metrics = Object.entries({
        priceUsd: quote.usd, marketCapUsd: quote.usd_market_cap,
        volume24hUsd: quote.usd_24h_vol, priceChange24hPct: quote.usd_24h_change,
      }).filter(([, value]) => num(value) !== null).map(([metric]) => metric);
      simple.source.note = `Snapshot fields: ${metrics.join(', ') || 'none available'}`;
    }
    return { snapshot, sources };
  }

  async getTrendingSolanaPools(limit = 12): Promise<{ pools: PoolSummary[]; sources: SourceRecord[] }> {
    const result = await this.onchain<{ data: Resource[] }>('/trending_pools', { page: '1' })
      .catch(async () => {
        const fallback = await this.onchain<{ data: Resource[] }>('/pools', { page: '1' });
        fallback.source.note = [fallback.source.note, 'Trending endpoint unavailable; used the top-pools listing.']
          .filter(Boolean).join(' ');
        return fallback;
      });
    return { pools: (result.data.data ?? []).flatMap(pool => normalizePool(pool)).slice(0, limit), sources: [result.source] };
  }
}
