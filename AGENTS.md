# AGENTS.md

## Mission
Build a modern Solana trading assistant that is fast, deterministic, testable, and safe.
This is a private ops console for a small, trusted group — not a public SaaS.

## Non-negotiables
- The hot path must remain deterministic.
- AI may summarize, review, propose, explain, or approve workflows.
- AI may not independently mutate live trading risk controls without explicit operator approval.
- Every live-trading change must be replay-tested before deployment.
- Wallet signing logic must be isolated from UI code.
- Do not couple Supabase, Vercel, or Copilot flows to the timing-critical execution path.

## Architecture — Dual-Path Trading
The UI is split into two zones:

### Top Half — Manual Trading (Human-Driven)
- **EmbedChart** — live Birdeye/GeckoTerminal charts with timeframe selector
- **JupiterTerminal** — browser wallet swap (Phantom/Backpack connect)
- **ServerSwapPanel** — server-signed swaps using trading/funding wallet keys
- **WalletPanel** — balance display, internal transfers, external sends (devnet)
- **PositionsPanel** — tracked token positions

### Bottom Half — Agent / Autopilot (AI-Driven)
- **AutopilotPanel** — strategy slots, dry-run toggle, execution logs
- **AgentChat** — Ollama-first / Groq-fallback AI assistant with project knowledge base
- **RuleBuilder** — trigger rules (price cross, % change, volume spike)
- **EventLog** — system event stream
- **UserAlertsPanel** — user-configurable alerts
- **BotAlertsPanel** — bot-generated alerts

### Wallet Architecture
- **Trading wallet** — server-side keypair for bot execution (env: TRADING_WALLET_PRIVATE_KEY)
- **Funding wallet** — server-side keypair for reserves (env: FUNDING_WALLET_PRIVATE_KEY)
- **Cold wallet** — receive-only address for sweeps (env: COLD_WALLET_ADDRESS)
- **Browser wallet** — Phantom/Backpack via Jupiter widget (no private key on server)
- Internal transfers between trading ↔ funding are server-signed
- External sends (devnet only) require explicit address input

### API Routes (12)
- `/api/agent/chat` — AI chat with Ollama/Groq + knowledge base
- `/api/chart/spot` — current token price
- `/api/chart/stream` — SSE price stream for live updates
- `/api/jupiter/quote` — Jupiter V2 quote with route details
- `/api/positions` — token position tracking
- `/api/rules` — trigger rule CRUD
- `/api/settings` — user settings persistence
- `/api/trade/execute` — server-signed swap execution via Jupiter
- `/api/wallet/balances` — wallet config + SOL/token balances + diagnostics
- `/api/wallet/transfer` — internal wallet-to-wallet transfers
- `/api/wallet/send` — external sends (devnet only)
- `/api/watchlist` — token watchlist management

### Security Model
- PIN gate on page load (SITE_PIN env var)
- Private keys never leave server-side API routes
- Browser wallet signing handled entirely by Jupiter widget
- Vercel deployment with secrets in env vars (never in code)
- External sends restricted to devnet network mode

## Agent classes
- **Code agents**: generate and refactor code under repo rules.
- **Ops agents**: read state, summarize incidents, propose mitigations.
- **Research agents**: compare tooling and update docs.
- **Approval agents**: only operate with human confirmation.

## Forbidden behaviors
- Directly broadening slippage in production without approval.
- Modifying token allowlists silently.
- Writing migration SQL without rollback notes.
- Adding new auto-tradable tokens without tier classification.
- Converting alert-only logic into auto-execute by default.
- Exposing private keys in client-side code or logs.
- Enabling external sends on mainnet without explicit approval.
