# sol-dd-agent

**Solana Token Due-Diligence & Swap Price-Guard AI Agent**

Built for the Superteam × CoinGecko Hackathon (*Long Tail: AI Agents with CoinGecko Data*).

> Powered by [CoinGecko API](https://www.coingecko.com/en/api) · On-chain DEX data by [GeckoTerminal](https://www.geckoterminal.com)

`sol-dd-agent` is an open-source due-diligence and pre-trade safety agent for Solana SPL and Token-2022 assets. Given any Solana token symbol (`JUP`, `BONK`, `WIF`, `PYTH`) or SPL mint address, it combines CoinGecko market data, GeckoTerminal Solana DEX pool metrics, and live Solana Mainnet RPC state into a deterministic `0–100` risk score, a source-grounded Markdown memo, and an actionable `ALLOW / WARN / BLOCK` swap price-guard decision.

It runs out of the box with **zero API keys** using public endpoints, and scales to CoinGecko Demo or Pro Analyst tiers when `COINGECKO_API_KEY` is provided.

---

## Why This Exists

Long-tail tokens on Solana launch and move faster than manual checks can keep up with. Both human traders and autonomous trading agents regularly hit the same three failure modes:

1. **Unrenounced token authorities & risky extensions**: Active Mint or Freeze authorities, or Token-2022 extensions like `permanentDelegate` and `transferHook`, can rug or lock funds after entry.
2. **Thin liquidity & concentrated supply**: A token can look liquid by FDV while top-10 holders control supply or shallow pools cause severe slippage on modest order sizes.
3. **LLM hallucination on market numbers**: Asking a general-purpose model for current price, pool depth, or holder concentration without strict grounding produces plausible-looking but fabricated numbers.

`sol-dd-agent` solves this by computing risk deterministically from live APIs and on-chain RPC calls, attaching a `[Source: ...]` citation to every key metric, and refusing to invent missing fields (`N/A` when unavailable).

---

## How CoinGecko API is Used

All market pricing, token metadata, DEX pool liquidity, and OHLCV data flow through the dual-tier data engine in `src/clients/coingecko.ts`:

- **Zero-Key Public Tier (Default)**:
  - CoinGecko Public API (`https://api.coingecko.com/api/v3/simple/token_price/solana`, `/coins/{id}`) for spot USD price, 24h change, market cap, and metadata.
  - GeckoTerminal Solana Onchain v2 (`https://api.geckoterminal.com/api/v2/networks/solana/tokens/{mint}`, `/tokens/{mint}/pools`, `/pools/{pool}/ohlcv/hour`, `/trending_pools`, `/search/pools`) for DEX pool reserves, volume, FDV, 24h hourly candles, and trending pool discovery.
- **Demo Tier (`COINGECKO_API_TIER=demo`)**:
  - Sends the `x-cg-demo-api-key` header to CoinGecko v3 alongside GeckoTerminal v2.
- **Pro / Analyst Tier (`COINGECKO_API_TIER=pro`)**:
  - Sends the `x-cg-pro-api-key` header and automatically routes requests to `https://pro-api.coingecko.com/api/v3` and `https://pro-api.coingecko.com/api/v3/onchain/networks/solana/...`.
  - If a Pro on-chain endpoint returns `401`, `403`, or `404`, the client falls back to GeckoTerminal public endpoints and records the fallback in the provenance log.

### Reliability & Strict Grounding

- **In-memory TTL cache** (default `60s`, configurable) to reduce redundant upstream calls.
- **HTTP 429 backoff** respecting `Retry-After` headers.
- **Full provenance tracking**: Every external call writes a `SourceRecord` (`provider`, `endpoint`, `sourceUrl`, `fetchedAt`, `tier`, `cached`). Generated reports and Markdown memos tag key metrics with `[Source: ...]`, and any unavailable field is rendered as `N/A`.

### Attribution

- Powered by [CoinGecko API](https://www.coingecko.com/en/api)
- On-chain DEX data by [GeckoTerminal](https://www.geckoterminal.com)

---

## How Solana is Used

`sol-dd-agent` connects directly to Solana Mainnet JSON-RPC via `@solana/web3.js` (`SOLANA_RPC_URL`, defaulting to `https://api.mainnet-beta.solana.com`):

- **`getParsedAccountInfo`**: Inspects SPL Token and Token-2022 mint accounts to verify **Mint Authority** (unlimited minting risk), **Freeze Authority** (wallet freeze risk), and high-risk Token-2022 extensions (`permanentDelegate`, `transferHook`, `transferFeeConfig`, `defaultAccountState`).
- **`getTokenSupply`**: Verifies live on-chain total supply.
- **`getTokenLargestAccounts`**: Computes Top 1 / Top 5 / Top 10 / Top 20 holder concentration percentages alongside the exact RPC `slot` number. If public RPC rate-limits `getTokenLargestAccounts` on high-account tokens, the agent degrades gracefully and notes the reason in the report without aborting the analysis.

On-chain security signals are combined with Solana DEX pool depth (Meteora, Raydium, Orca, etc.) and FDV-to-volume ratios to compute a deterministic `0–100` risk score (`LOW`, `MEDIUM`, `HIGH`, `CRITICAL`) and constant-product AMM slippage estimates.

---

## Swap Price-Guard

Before an agent or trader submits a swap, `check_swap_price_guard` (`POST /api/price-guard`) evaluates:

```
(mintAddress, quotedPriceUsd, tradeSizeUsd, maxDeviationPct = 2.0, maxPriceImpactPct = 3.0)
```

It compares the execution quote against the CoinGecko reference price and the deepest Solana DEX pool's liquidity, calculates quote deviation `%`, estimated AMM price impact `%`, and recommended maximum safe order size, and returns an explicit **`ALLOW`**, **`WARN`**, or **`BLOCK`** verdict with full source citations.

---

## Dual Interface Delivery

### 1. MCP Server (`@modelcontextprotocol/sdk`)

Exposes 3 tools over **Stdio** (`npm run mcp`) and **Streamable HTTP** (`POST /mcp`) for Claude Desktop, Cursor, Codex, or custom autonomous agents:

1. `analyze_solana_token` — Full due-diligence report, `0–100` risk score, on-chain authorities, and grounded Markdown memo.
2. `check_swap_price_guard` — Pre-trade quote deviation and slippage check returning `ALLOW / WARN / BLOCK`.
3. `scout_solana_trending_pools` — Live trending Solana pools from GeckoTerminal for discovery.

### 2. Web Research Terminal (`http://localhost:3080`)

A dark-mode research terminal featuring:
- One-click lookup for `JUP`, `BONK`, `WIF`, `PYTH`, or any SPL mint address.
- Pure SVG 24h OHLCV price chart and `0–100` risk gauge ring.
- Solana Mainnet security panel (Mint/Freeze authority, Token-2022 extensions, top-holder concentration with RPC slot).
- One-click copyable Markdown memo with `[Source: ...]` tags and a full Provenance audit table.
- Interactive Swap Price-Guard simulator with three preset scenarios (**Safe Retail**, **+8% Bad Quote**, **$250k Whale**).
- Solana Trending Pools Radar with one-click token investigation.

---

## Screenshots

| Token Due-Diligence Dashboard | On-Chain Security & Provenance |
| :---: | :---: |
| ![Token Due-Diligence Dashboard](docs/screenshots/01-token-due-diligence.png) | ![On-Chain Security and Provenance](docs/screenshots/02-onchain-security-provenance.png) |
| *Live `JUP` risk gauge, market snapshot, and 24h OHLCV chart* | *Solana Mainnet security checks, grounded Markdown memo, and source audit trail* |

| Swap Price-Guard (`BLOCK`) | Trending Pools Radar |
| :---: | :---: |
| ![Swap Price-Guard Block](docs/screenshots/03-swap-price-guard-block.png) | ![Trending Pools Radar](docs/screenshots/04-trending-pools-radar.png) |
| *Blocking an inflated quote with deviation and price-impact math* | *Live Solana trending pools with one-click due diligence* |

---

## Quick Start

### Prerequisites

- Node.js `>= 20.0.0`

### Install & Run

```bash
git clone <repo-url>
cd solana-dd-agent
npm install
cp .env.example .env   # Optional: works out of the box with zero API keys
npm run dev            # Starts Web Dashboard at http://localhost:3080 + REST API + MCP (/mcp)
```

### MCP Stdio Mode

```bash
npm run build
npm run mcp:dist       # Or `npm run mcp` during development
```

Example configuration for Claude Desktop or Cursor:

```json
{
  "mcpServers": {
    "sol-dd-agent": {
      "command": "npx",
      "args": ["tsx", "src/mcp/stdio.ts"],
      "env": {
        "COINGECKO_API_TIER": "public"
      }
    }
  }
}
```

*(For production builds, replace `"command": "npx", "args": ["tsx", "src/mcp/stdio.ts"]` with `"command": "node", "args": ["dist/mcp/stdio.js"]`.)*

### Testing

```bash
npm run typecheck      # Strict TypeScript check
npm test               # Unit test suite (mocked, zero network dependency)
npm run test:live      # Live end-to-end smoke test (CoinGecko + GeckoTerminal + Solana Mainnet RPC)
```

---

## REST API Endpoints

| Method | Endpoint | Description |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Service health and active CoinGecko tier |
| `GET` | `/api/analyze?query=JUP` | Run full due diligence by symbol or SPL mint address |
| `POST` | `/api/price-guard` | Evaluate a swap quote and return `ALLOW / WARN / BLOCK` |
| `GET` | `/api/trending?limit=12` | Fetch trending Solana DEX pools |
| `POST` | `/mcp` | Streamable HTTP MCP endpoint |

---

## Environment Variables

See `.env.example` for all supported options:

- `COINGECKO_API_TIER` — `public` (default), `demo`, or `pro`
- `COINGECKO_API_KEY` — Optional; required only for `demo` or `pro` tiers
- `SOLANA_RPC_URL` — Defaults to `https://api.mainnet-beta.solana.com`

---

## License

MIT
