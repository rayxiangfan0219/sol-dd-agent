import type { SourceRecord } from '../types/contracts.js';

export function marketSource(sources: SourceRecord[], field?: string): string {
  const simple = sources.find(item => item.endpoint === '/simple/token_price/solana');
  if (field && simple?.note?.replace('Snapshot fields: ', '').split(', ').includes(field)) return 'CoinGecko';
  return sources.find(item => item.endpoint.includes('/networks/solana/'))?.provider === 'coingecko-onchain-pro'
    ? 'CoinGecko Onchain' : 'GeckoTerminal';
}

export function poolSource(sources: SourceRecord[]): string {
  return sources.find(item => item.endpoint.endsWith('/pools'))?.provider === 'coingecko-onchain-pro'
    ? 'CoinGecko Onchain' : 'GeckoTerminal';
}
