# Architecture & Data Provenance Specification — `sol-dd-agent`

## Overview
`sol-dd-agent` (Solana Token Due-Diligence & Swap Price-Guard AI Agent) is an end-to-end, fully grounded agentic system built for the **Superteam x CoinGecko "Long Tail: AI Agents with CoinGecko Data"** hackathon.

Given any Solana SPL token symbol (e.g., `JUP`, `BONK`, `WIF`) or SPL Mint address, `sol-dd-agent` produces:
1. **Grounded Token Due-Diligence Report & Markdown Memo** with 0–100 risk scoring (`LOW / MEDIUM / HIGH / CRITICAL`) where every figure is traceable to a live CoinGecko, GeckoTerminal, or Solana Mainnet RPC source.
2. **Swap Price-Guard Decision (`ALLOW / WARN / BLOCK`)** comparing an agent's quoted execution price and trade size against live CoinGecko reference pricing and Solana DEX liquidity depth.
3. **Solana Trending Pools Radar** surfacing live trending DEX pools on Solana so agents and analysts can jump directly into token due diligence.

## Dual-Tier CoinGecko Data Engine
- **Zero-Key Public Tier (`COINGECKO_API_TIER=public` or empty `COINGECKO_API_KEY`)**:
  - CoinGecko Public API: `https://api.coingecko.com/api/v3/...`
  - GeckoTerminal Solana Onchain Public API: `https://api.geckoterminal.com/api/v2/networks/solana/...`
  - Judges can run the entire stack out of the box without registering an API key.
- **Demo Key Tier (`COINGECKO_API_KEY` + `demo` / `auto`)**:
  - Sends `x-cg-demo-api-key` header to `https://api.coingecko.com/api/v3/...` while pairing with GeckoTerminal Solana Onchain v2.
- **Pro / Hackathon Analyst Tier (`COINGECKO_API_KEY` + `COINGECKO_API_TIER=pro`)**:
  - Sends `x-cg-pro-api-key` header to `https://pro-api.coingecko.com/api/v3/...` and automatically upgrades onchain endpoints to `https://pro-api.coingecko.com/api/v3/onchain/networks/solana/...`.
- **Reliability & Provenance**:
  - In-memory TTL caching (default 60s), HTTP 429 Retry-After exponential backoff, and graceful degradation.
  - Every API call appends a structured `SourceRecord` (`provider`, `endpoint`, `sourceUrl`, `fetchedAt`, `tier`, `cached`) to the final response.

## Real Solana Mainnet Onchain Verification (`@solana/web3.js`)
For any resolved SPL mint address, the engine queries Solana Mainnet JSON-RPC (`SOLANA_RPC_URL`, default `https://api.mainnet-beta.solana.com`):
- `getParsedAccountInfo`: Inspects SPL Token / Token-2022 mint state (`mintAuthority`, `freezeAuthority`, `decimals`, `supply`, and Token-2022 extensions such as Transfer Fee or Permanent Delegate).
- `getTokenSupply`: Confirms total supply directly from onchain state.
- `getTokenLargestAccounts`: Computes Top 1 / Top 5 / Top 10 / Top 20 holder concentration percentages (with graceful degradation if a public RPC rate-limits or rejects large-token queries).

## Deterministic Risk Scoring (0–100, higher = safer)
Starts at 100 and applies transparent, source-cited deductions:
- **Mint Authority active**: -30 (unbounded minting risk)
- **Freeze Authority active**: -25 (wallet freeze / honeypot risk)
- **Token-2022 high-risk extensions** (e.g., `permanentDelegate`, `transferHook`, `defaultAccountState` frozen): -10 to -20
- **Top 10 holder concentration**: >80% (-25), >50% (-15), >30% (-8)
- **Liquidity depth**: Total DEX liquidity <$10k (-30), <$50k (-20), <$250k (-10)
- **Liquidity-to-FDV ratio anomaly**: <0.5% (-15), <1.5% (-8)
- **Volume-to-Liquidity ratio anomaly**: 24h volume > 20x liquidity (-10, potential wash trading / extreme volatility)
- **Risk Levels**: `LOW` (80–100), `MEDIUM` (60–79), `HIGH` (35–59), `CRITICAL` (0–34).

## Swap Price-Guard Algorithm
Inputs: `(mintAddress, quotedPriceUsd, tradeSizeUsd, maxDeviationPct = 2.0, maxPriceImpactPct = 3.0)`
- Fetches live CoinGecko / GeckoTerminal reference price and deepest pool reserve (`reserveUsd`).
- Computes `deviationPct = ((quotedPriceUsd - referencePriceUsd) / referencePriceUsd) * 100`.
- Estimates constant-product AMM price impact against active pool liquidity: `estimatedPriceImpactPct = (tradeSizeUsd / (deepestPoolReserveUsd * 0.5 + tradeSizeUsd)) * 100` (using half of total pool reserve as the single-side quote liquidity).
- **Decision Matrix**:
  - `BLOCK`: Reference price unavailable, or `|deviationPct| >= maxDeviationPct * 2` (or adverse overpay > `maxDeviationPct * 1.5`), or `estimatedPriceImpactPct >= maxPriceImpactPct * 2`, or pool liquidity < $5,000.
  - `WARN`: `|deviationPct| > maxDeviationPct`, or `estimatedPriceImpactPct > maxPriceImpactPct`, or pool liquidity < $25,000.
  - `ALLOW`: Within all deviation, impact, and liquidity guardrails.

## Dual Interfaces
1. **MCP Server (`@modelcontextprotocol/sdk`)**:
   - Exposes `analyze_solana_token`, `check_swap_price_guard`, and `scout_solana_trending_pools`.
   - Available over both **stdio** (`npm run mcp`) for Claude Desktop / Cursor / Codex and **Streamable HTTP** (`POST /mcp`) alongside the web server.
2. **Web Dashboard & REST API (`Express`)**:
   - `GET /api/health`
   - `GET /api/analyze?query=JUP`
   - `POST /api/price-guard`
   - `GET /api/trending`
   - `POST /mcp` (Streamable HTTP MCP)
   - Modern dark-theme single-page dashboard in `public/` with quick preset buttons (`JUP`, `BONK`, `WIF`), live 24h OHLCV chart, risk gauge, onchain security badges, Swap Price-Guard simulator, Trending Pools radar, one-click copy Markdown memo, and CoinGecko / GeckoTerminal attribution.
