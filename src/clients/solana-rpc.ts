import { Connection, PublicKey } from '@solana/web3.js';
import type { SolanaSecurityReport, SourceRecord, TopHolder } from '../types/contracts.js';

type MintConnection = Pick<Connection, 'getParsedAccountInfo' | 'getTokenSupply' | 'getTokenLargestAccounts'>;
const TOKEN_PROGRAMS = new Set(['spl-token', 'spl-token-2022']);
const RISKY_EXTENSIONS = new Set(['transferFeeConfig', 'permanentDelegate', 'transferHook']);
const RPC_TIMEOUT_MS = 8_000;

async function withDeadline<T>(request: Promise<T>): Promise<T> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      request,
      new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('Request timed out')), RPC_TIMEOUT_MS);
      }),
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

export class SolanaRpcVerifier {
  private readonly connection: MintConnection;

  constructor(private readonly rpcUrl: string, connection?: MintConnection) {
    this.connection = connection ?? new Connection(rpcUrl, {
      commitment: 'confirmed',
      disableRetryOnRateLimit: true,
      fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(RPC_TIMEOUT_MS) }),
    });
  }

  async inspectMint(mintAddress: string): Promise<{ report: SolanaSecurityReport; sources: SourceRecord[] }> {
    const key = new PublicKey(mintAddress);
    const sources: SourceRecord[] = [];
    const sourceUrl = new URL(this.rpcUrl);
    const originalUrl = sourceUrl.href;
    sourceUrl.username = '';
    sourceUrl.password = '';
    sourceUrl.search = '';
    sourceUrl.hash = '';
    const rpcUrl = sourceUrl.href === originalUrl ? this.rpcUrl : sourceUrl.href;

    const record = (endpoint: keyof MintConnection, slot?: number, note?: string) => {
      sources.push({
        id: `solana-rpc:${endpoint}`, provider: 'solana-rpc', endpoint, sourceUrl: rpcUrl,
        fetchedAt: new Date().toISOString(), tier: 'rpc', cached: false,
        note: [slot === undefined ? undefined : `Solana RPC slot #${slot}`, note].filter(Boolean).join('. '),
      });
    };
    const account = await withDeadline(this.connection.getParsedAccountInfo(key)).catch(() => {
      throw new Error('Solana RPC could not read the mint account.');
    });
    record('getParsedAccountInfo', account.context.slot);
    const data = account.value?.data;
    if (!data || !('parsed' in data) || !TOKEN_PROGRAMS.has(data.program) || data.parsed?.type !== 'mint') {
      throw new Error('The address does not identify a parsed SPL Token mint.');
    }
    const info = data.parsed.info ?? {};
    const decimals = typeof info.decimals === 'number' && Number.isInteger(info.decimals) && info.decimals >= 0 && info.decimals <= 255
      ? info.decimals : null;
    let supplyRaw = typeof info.supply === 'string' && /^\d+$/.test(info.supply) ? info.supply : null;
    let supplyUi = decimals !== null && supplyRaw !== null ? Number(supplyRaw) / 10 ** decimals : null;
    const warnings: string[] = [];
    const mintAuthority = typeof info.mintAuthority === 'string' ? info.mintAuthority : null;
    const freezeAuthority = typeof info.freezeAuthority === 'string' ? info.freezeAuthority : null;
    if (mintAuthority) warnings.push('Mint authority is active and can issue more tokens.');
    if (freezeAuthority) warnings.push('Freeze authority is active and can freeze token accounts.');
    const isToken2022 = data.program === 'spl-token-2022';
    const extensions: Array<{ extension?: unknown; state?: { accountState?: unknown } }> =
      isToken2022 && Array.isArray(info.extensions) ? info.extensions : [];
    const token2022Extensions = extensions.flatMap(item => typeof item?.extension === 'string' ? [item.extension] : []);
    for (const name of token2022Extensions) {
      if (RISKY_EXTENSIONS.has(name)) warnings.push(`Token-2022 extension may affect token transfers: ${name}.`);
    }
    if (extensions.some(item => item?.extension === 'defaultAccountState' && item.state?.accountState === 'frozen')) {
      warnings.push('Token-2022 defaultAccountState is frozen.');
    }

    const [supply, largest] = await Promise.allSettled([
      withDeadline(Promise.resolve().then(() => this.connection.getTokenSupply(key))),
      withDeadline(Promise.resolve().then(() => this.connection.getTokenLargestAccounts(key))),
    ]);
    let supplyDecimals = decimals;
    if (supply.status === 'fulfilled') {
      const { value, context } = supply.value;
      supplyRaw = value.amount;
      supplyDecimals = value.decimals;
      supplyUi = value.uiAmount ?? Number(value.amount) / 10 ** value.decimals;
      record('getTokenSupply', context.slot);
    } else {
      record('getTokenSupply', undefined, 'Unavailable; used parsed mint supply.');
    }

    let topHolders: TopHolder[] = [];
    let holderConcentrationUnavailableReason: string | null = null;
    if (largest.status === 'rejected') {
      holderConcentrationUnavailableReason = 'Solana RPC could not return the largest token accounts.';
      record('getTokenLargestAccounts', undefined, holderConcentrationUnavailableReason);
    } else {
      record('getTokenLargestAccounts', largest.value.context.slot);
      const total = supplyRaw === null ? 0n : BigInt(supplyRaw);
      if (total === 0n || supplyDecimals === null) {
        holderConcentrationUnavailableReason = 'Total supply is zero or unavailable, so concentration cannot be calculated.';
      } else {
        topHolders = largest.value.value.slice(0, 20).map(account => ({
          address: account.address.toBase58(),
          amount: account.amount,
          uiAmount: account.uiAmount ?? Number(account.amount) / 10 ** supplyDecimals,
          percentageOfSupply: (Number(BigInt(account.amount)) / Number(total)) * 100,
        }));
      }
    }
    if (holderConcentrationUnavailableReason) warnings.push(holderConcentrationUnavailableReason);

    const concentration = (count: number) => holderConcentrationUnavailableReason
      ? null
      : topHolders.slice(0, count).reduce((sum, holder) => sum + holder.percentageOfSupply, 0);
    const top10HoldersPct = concentration(10);
    if (top10HoldersPct !== null && top10HoldersPct > 30) {
      warnings.push(`The top 10 token accounts hold ${top10HoldersPct.toFixed(2)}% of supply.`);
    }
    const report: SolanaSecurityReport = {
      mintAddress, rpcUrl, slot: account.context.slot, tokenProgram: data.program, isToken2022,
      decimals: supplyDecimals, supplyRaw, supplyUi,
      mintAuthority, mintAuthorityRevoked: mintAuthority ? false : info.mintAuthority === null ? true : null,
      freezeAuthority, freezeAuthorityRevoked: freezeAuthority ? false : info.freezeAuthority === null ? true : null,
      token2022Extensions, topHolders, top1HolderPct: concentration(1), top5HoldersPct: concentration(5),
      top10HoldersPct, top20HoldersPct: concentration(20), warnings, holderConcentrationUnavailableReason,
    };
    return { report, sources };
  }
}
