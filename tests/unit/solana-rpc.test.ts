import { PublicKey, type Connection } from '@solana/web3.js';
import { describe, expect, it, vi } from 'vitest';
import { SolanaRpcVerifier } from '../../src/clients/solana-rpc.js';

const MINT = 'So11111111111111111111111111111111111111112';
const RPC = 'https://api.mainnet-beta.solana.com';
const context = { slot: 420 };
const key = new PublicKey(MINT);

function connection(info: Record<string, unknown> = {}, program = 'spl-token') {
  return {
    getParsedAccountInfo: vi.fn<Connection['getParsedAccountInfo']>().mockResolvedValue({
      context,
      value: { executable: false, owner: key, lamports: 1, data: { program, space: 82, parsed: {
        type: 'mint', info: { supply: '120000', decimals: 2, mintAuthority: null, freezeAuthority: null, ...info },
      } } },
    }),
    getTokenSupply: vi.fn<Connection['getTokenSupply']>().mockResolvedValue({
      context: { slot: 421 }, value: { amount: '100000', decimals: 2, uiAmount: 1000 },
    }),
    getTokenLargestAccounts: vi.fn<Connection['getTokenLargestAccounts']>().mockResolvedValue({
      context: { slot: 422 }, value: Array.from({ length: 20 }, (_, i) => {
        const amount = i === 0 ? 40000 : 2000;
        return { address: key, amount: String(amount), decimals: 2, uiAmount: amount / 100 };
      }),
    }),
  };
}

describe('Solana RPC verifier', () => {
  it('verifies revoked authorities, authoritative supply, concentration and per-call slots', async () => {
    const mock = connection();
    const { report, sources } = await new SolanaRpcVerifier(RPC, mock).inspectMint(MINT);
    expect(report).toMatchObject({
      mintAuthorityRevoked: true, freezeAuthorityRevoked: true, isToken2022: false, supplyUi: 1000,
      supplyRaw: '100000', decimals: 2, slot: 420, top1HolderPct: 40, top5HoldersPct: 48,
      top10HoldersPct: 58, top20HoldersPct: 78,
    });
    expect(report.topHolders).toHaveLength(20);
    expect(report.warnings[0]).toContain('58.00%');
    expect(mock.getTokenSupply).toHaveBeenCalledWith(key);
    expect(sources).toEqual(['getParsedAccountInfo', 'getTokenSupply', 'getTokenLargestAccounts'].map((endpoint, i) =>
      expect.objectContaining({ provider: 'solana-rpc', endpoint, sourceUrl: RPC, tier: 'rpc', cached: false, note: `Solana RPC slot #${420 + i}` })));
  });

  it('reports active authorities and Token-2022 extension state', async () => {
    const mock = connection({
      mintAuthority: MINT, freezeAuthority: MINT,
      extensions: [
        { extension: 'permanentDelegate' }, { extension: 'transferFeeConfig' }, { extension: 'transferHook' },
        { extension: 'defaultAccountState', state: { accountState: 'frozen' } },
      ],
    }, 'spl-token-2022');
    const { report } = await new SolanaRpcVerifier(RPC, mock).inspectMint(MINT);
    expect(report).toMatchObject({
      mintAuthorityRevoked: false, freezeAuthorityRevoked: false, isToken2022: true,
      token2022Extensions: ['permanentDelegate', 'transferFeeConfig', 'transferHook', 'defaultAccountState'],
    });
    expect(report.warnings).toEqual(expect.arrayContaining([
      expect.stringContaining('Mint authority'), expect.stringContaining('Freeze authority'),
      expect.stringContaining('defaultAccountState is frozen'),
    ]));
  });

  it('retains parsed supply and authority evidence when optional RPC methods fail', async () => {
    const mock = connection();
    mock.getTokenSupply.mockRejectedValue(new Error('429'));
    mock.getTokenLargestAccounts.mockRejectedValue(new Error('Timeout'));
    const { report, sources } = await new SolanaRpcVerifier(RPC, mock).inspectMint(MINT);
    expect(report).toMatchObject({
      supplyRaw: '120000', supplyUi: 1200, mintAuthorityRevoked: true,
      topHolders: [], top1HolderPct: null, top5HoldersPct: null, top10HoldersPct: null, top20HoldersPct: null,
      holderConcentrationUnavailableReason: expect.stringContaining('largest token accounts'),
    });
    expect(sources[1].note).toContain('used parsed mint supply');
    expect(sources[2].note).toContain('largest token accounts');
  });

  it('rejects invalid public keys before calling RPC', async () => {
    const mock = connection();
    await expect(new SolanaRpcVerifier(RPC, mock).inspectMint('invalid')).rejects.toThrow();
    expect(mock.getParsedAccountInfo).not.toHaveBeenCalled();
  });

  it('rejects a parsed account that is not an SPL mint', async () => {
    const mock = connection({}, 'system');
    await expect(new SolanaRpcVerifier(RPC, mock).inspectMint(MINT)).rejects.toThrow('SPL Token mint');
    expect(mock.getTokenSupply).not.toHaveBeenCalled();
  });
});
