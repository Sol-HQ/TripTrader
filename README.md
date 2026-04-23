# KnighTrader by I.o.

A **private Solana trading terminal** for a small, trusted group — real-time charts, manual swaps, AI-assisted autopilot, and server-signed execution.

> **Architecture v2 (2026-04-21):** TEO is the 24/7 trader (runs ops-console + agent-gateway + signs live trades). Laptop and phone are viewers. Vercel is a read-only mirror. Canonical reference: [`docs/ARCHITECTURE-V2.md`](docs/ARCHITECTURE-V2.md).
>
> **Optimus / handoff (2026-04-22):** If you work on the **headless** machine or resume after a long break, `git pull` and read [`docs/Optimist-Transition.md`](docs/Optimist-Transition.md) + [`docs/TEO-CURSOR-LIVE-FOLDER.md`](docs/TEO-CURSOR-LIVE-FOLDER.md) before asking the chat to re-derive context.

## Stack

- **Frontend**: Next.js 15 served from **TEO (`:3100`)** under v2. Vercel remains deployed as a read-only mirror with no wallet keys.
- **AI**: Groq (cloud primary) · Ollama (local fallback on TEO) · multi-provider failover ladder planned (Rail 0.D)
- **Swap**: Jupiter API V2 (server-signed from TEO + browser wallet via Jupiter widget)
- **Data**: Helius RPC/WebSocket, Birdeye/GeckoTerminal charts, SSE price stream
- **State**: Supabase (positions, rules, watchlist, settings) — TEO writes, viewers read
- **Wallets**: Trading + Funding keypairs **on TEO only**, Cold (address-only), Browser (Phantom/Backpack via widget)
- **DevOps**: Cursor (laptop) + GitHub · pnpm workspaces · deploy pipeline TEO-side (Rail 0.D)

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

# Dev (laptop)
pnpm --filter ops-console dev

# Production build (TEO only — serves :3100 24/7)
pnpm --filter ops-console build && pnpm --filter ops-console start
```

## Env Vars (Required)

> Keys tagged **[TEO]** live only on the TEO machine. **[LAPTOP]** values are
> safe on the dev workstation. **[VERCEL]** values are safe in the read-only
> mirror. Never put `[TEO]` keys on Vercel. Full map in
> [`docs/CONFIG-MAP.md`](docs/CONFIG-MAP.md) (auto-generated) and human-friendly
> single-source-of-truth in [`docs/MASTER-CONFIG.md`](docs/MASTER-CONFIG.md).

| Variable | Where | Purpose |
|----------|-------|---------|
| `SITE_PIN` | **[TEO] [LAPTOP] [VERCEL]** server | PIN gate for UI access (same value everywhere) |
| `TRADING_WALLET_PRIVATE_KEY` | **[TEO]** server only | Bot execution keypair (base58) — never on Vercel |
| `TRADING_WALLET_ADDRESS` | **[TEO]** server | Trading wallet public key |
| `FUNDING_WALLET_PRIVATE_KEY` | **[TEO]** server only | Reserves keypair (base58) — never on Vercel |
| `FUNDING_WALLET_ADDRESS` | **[TEO]** server | Funding wallet public key |
| `COLD_WALLET_ADDRESS` | **[TEO] [VERCEL]** | Cold wallet receive address |
| `HELIUS_RPC_URL` | **[TEO]** server | Helius RPC (with API key) |
| `NEXT_PUBLIC_HELIUS_RPC_URL` | **[TEO] [VERCEL]** client | Helius RPC for Jupiter widget |
| `NEXT_PUBLIC_NETWORK_MODE` | **[TEO] [VERCEL]** client | `devnet` or `mainnet` |
| `GROQ_API_KEY` | **[TEO]** server | Groq inference (primary provider until failover ships) |
| `NEXT_PUBLIC_SUPABASE_URL` | **[TEO] [VERCEL]** client | Supabase project URL |
| `SUPABASE_SERVICE_KEY` | **[TEO]** server only | Supabase admin key |
| `AGENT_GATEWAY_KEY` | **[TEO]** server · **[LAPTOP]** client | Bearer key for `/api/agent/teo/*` proxy → agent-gateway |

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

- PIN gate on every page load (`SITE_PIN` — UI screen-lock)
- **All private keys on TEO only** — never in client bundle, never in Vercel env
- Server-side signing gated by `SITE_PIN` (`requireAuth()`) and `assertCanSign()` which fails-closed on Vercel
- Browser wallet handled by Jupiter widget (no key exposure)
- External sends restricted to devnet
- Full security audit log: [`docs/SECURITY-FINDINGS-2026-04-20.md`](docs/SECURITY-FINDINGS-2026-04-20.md)

## Design Rules

1. Do not use Jupiter as the live signal source
2. Do not put AI inside the latency-critical execution loop
3. Use Helius streams for signal intake
4. Use Jupiter only for route/build/execute
5. Keep bot wallets tightly constrained with risk limits
6. Groq is primary AI provider today; multi-provider failover ladder is in design (Rail 0.D)
