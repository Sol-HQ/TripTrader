# KnighTrader by I.o.

A **private Solana trading terminal** for a small, trusted group — real-time charts, manual swaps, AI-assisted autopilot, and server-signed execution.

## Stack

- **Frontend**: Next.js 15 on Vercel (PIN-gated)
- **AI**: Ollama (local-first) / Groq (cloud fallback) with project knowledge base
- **Swap**: Jupiter API V2 (server-signed + browser wallet via Jupiter widget)
- **Data**: Helius RPC/WebSocket, Birdeye/GeckoTerminal charts, SSE price stream
- **State**: Supabase (positions, rules, watchlist, settings)
- **Wallets**: Trading + Funding (server keypairs), Cold (address-only), Browser (Phantom/Backpack)
- **DevOps**: VS Code + GitHub Copilot, pnpm workspaces

## UI Layout

| Zone | Components | Purpose |
|------|-----------|---------|
| **Top** | Chart, WalletPanel, JupiterTerminal, ServerSwapPanel, Positions | Manual trading — human decides |
| **Bottom** | AutopilotPanel, AgentChat, RuleBuilder, EventLog, Alerts | Agent/autopilot — AI assists |

## Quick Start

```bash
# Install
pnpm install

# Set env vars (copy .env.example → .env.local in apps/ops-console/)
# Required: SITE_PIN, TRADING_WALLET_PRIVATE_KEY, HELIUS_RPC_URL, GROQ_API_KEY
# See apps/ops-console/.env.example for full list

# Dev
pnpm --filter ops-console dev

# Build
pnpm build
```

## Env Vars (Required)

| Variable | Where | Purpose |
|----------|-------|---------|
| `SITE_PIN` | Server | PIN gate for UI access |
| `TRADING_WALLET_PRIVATE_KEY` | Server | Bot execution keypair (base58) |
| `TRADING_WALLET_ADDRESS` | Server | Trading wallet public key |
| `FUNDING_WALLET_PRIVATE_KEY` | Server | Reserves keypair (base58) |
| `FUNDING_WALLET_ADDRESS` | Server | Funding wallet public key |
| `COLD_WALLET_ADDRESS` | Server | Cold wallet receive address |
| `HELIUS_RPC_URL` | Server | Helius RPC (with API key) |
| `NEXT_PUBLIC_HELIUS_RPC_URL` | Client | Helius RPC for Jupiter widget |
| `NEXT_PUBLIC_NETWORK_MODE` | Client | `devnet` or `mainnet` |
| `GROQ_API_KEY` | Server | Groq inference fallback |
| `NEXT_PUBLIC_SUPABASE_URL` | Client | Supabase project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | Server | Supabase admin key |

## API Routes

| Route | Method | Purpose |
|-------|--------|---------|
| `/api/agent/chat` | POST | AI chat (Ollama → Groq fallback) |
| `/api/chart/spot` | GET | Current token price |
| `/api/chart/stream` | GET | SSE live price stream |
| `/api/jupiter/quote` | GET | Jupiter V2 quote + route |
| `/api/trade/execute` | POST | Server-signed Jupiter swap |
| `/api/wallet/balances` | GET | Wallet config + balances |
| `/api/wallet/transfer` | POST | Internal wallet transfers |
| `/api/wallet/send` | POST | External send (devnet only) |
| `/api/positions` | GET/POST | Position tracking |
| `/api/rules` | GET/POST | Trigger rule CRUD |
| `/api/settings` | GET/POST | User settings |
| `/api/watchlist` | GET/POST | Token watchlist |

## Repository Map

- `AGENTS.md` — agent operating contract + architecture docs
- `apps/ops-console/` — the Next.js trading terminal
- `services/` — ingest, market engine, execution engine (skeletons)
- `packages/shared-types/` — shared TypeScript contracts
- `supabase/` — schema migrations
- `docs/skills/` — domain knowledge (13 skill files)
- `docs/runbooks/` — setup, go-live, incident response
- `docs/architecture/` — latency budget, service boundaries
- `docs/llm/` — AI assistant prompts + tool policies
- `scripts/` — dev helpers

## Security

- PIN gate on every page load
- Private keys server-side only (never in client bundle)
- Browser wallet handled by Jupiter widget (no key exposure)
- External sends restricted to devnet
- All env secrets in locked secret dashboard (never committed)

## Design Rules

1. Do not use Jupiter as the live signal source
2. Do not put AI inside the latency-critical execution loop
3. Use Helius streams for signal intake
4. Use Jupiter only for route/build/execute
5. Keep bot wallets tightly constrained with risk limits
6. Ollama-first for AI inference, Groq as fallback only
