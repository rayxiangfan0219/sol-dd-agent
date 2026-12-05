# sol-dd-agent — 3-Minute Hackathon Demo Script

**Target Duration:** 2:45–3:00 (~400 spoken words)  
**Setup before recording:**
- Terminal running `npm run dev` with zero API keys configured (`public` tier).
- Browser open to `http://localhost:3080`.
- Optional: Claude Desktop or Cursor open with `sol-dd-agent` MCP connected for the `[1:50–2:25]` segment.

---

### `[0:00–0:25]` Hook & Problem

| On-Screen Action | Voiceover |
| :--- | :--- |
| Show `http://localhost:3080` landing view with terminal running `npm run dev` in the background. | "Long-tail tokens on Solana move fast, and both human traders and autonomous agents keep hitting the same three traps: active Mint or Freeze authorities, shallow liquidity that wrecks execution, and LLMs hallucinating market numbers. This is **sol-dd-agent**—a deterministic due-diligence and swap price-guard agent powered by CoinGecko, GeckoTerminal, and Solana Mainnet RPC. Best of all, it runs out of the box with zero API keys." |

---

### `[0:25–1:05]` Live Token Due-Diligence & Data Grounding

| On-Screen Action | Voiceover |
| :--- | :--- |
| Click the `JUP` quick-query button. Wait for the dashboard to populate: risk gauge, 24h SVG OHLCV chart, and Solana Mainnet security panel. | "Let's run a live check on `JUP`. In a few seconds, the agent pulls spot pricing from CoinGecko, pool depth and 24-hour OHLCV candles from GeckoTerminal, and live mint state from Solana Mainnet." |
| Scroll down to the Solana Mainnet Security panel, the grounded Markdown Memo, and the Source Provenance audit table. | "On-chain, it verifies Mint and Freeze authorities, scans for risky Token-2022 extensions like `permanentDelegate`, and calculates top-holder concentration with the exact RPC slot. Every metric in the generated Markdown memo carries a `[Source: ...]` tag, and any unavailable field is marked `N/A`—never fabricated." |

---

### `[1:05–1:50]` Swap Price-Guard Blocking Bad Trades

| On-Screen Action | Voiceover |
| :--- | :--- |
| Scroll to the **Swap Price-Guard** simulator. Click **Safe Retail**, then click **+8% Bad Quote** to trigger a `BLOCK` verdict. | "Knowing a token is safe isn't enough if your execution quote is bad. Before an agent submits a swap, Price-Guard compares the quoted price against CoinGecko's reference price and the deepest Solana pool's liquidity. A normal retail order returns `ALLOW`. Watch what happens when we simulate an 8% inflated quote: Price-Guard flags the deviation and returns `BLOCK`." |
| Click **$250k Whale** to show AMM price impact and recommended max safe order size. | "Same thing for a $250k whale order—it estimates constant-product AMM price impact, calculates the maximum safe order size, and blocks the trade before capital is lost." |

---

### `[1:50–2:25]` Trending Pools Radar + MCP Agent Integration

| On-Screen Action | Voiceover |
| :--- | :--- |
| Scroll to **Trending Pools Radar**, click one trending Solana pool to jump straight into its due-diligence report. | "For discovery, the Trending Pools Radar streams live Solana pools from GeckoTerminal—one click jumps straight into full due diligence." |
| Switch to Claude Desktop / Cursor (or show `POST /mcp` / `npm run mcp`) and invoke `analyze_solana_token` or `check_swap_price_guard`. | "And because autonomous agents need programmatic access, `sol-dd-agent` ships as an MCP server over both Stdio and Streamable HTTP, exposing `analyze_solana_token`, `check_swap_price_guard`, and `scout_solana_trending_pools`." |

---

### `[2:25–2:55]` Dual-Tier CoinGecko Architecture & Closing

| On-Screen Action | Voiceover |
| :--- | :--- |
| Briefly show `.env.example` (`COINGECKO_API_TIER=public|demo|pro`) and run `npm test` passing in the terminal. | "Under the hood, `src/clients/coingecko.ts` supports three tiers: zero-key Public by default, or Demo and Pro Analyst via `COINGECKO_API_KEY` with automatic fallback to GeckoTerminal, TTL caching, and 429 backoff. Clone the repo, run `npm run dev`, and keep your Solana agents grounded. Thanks for watching." |
