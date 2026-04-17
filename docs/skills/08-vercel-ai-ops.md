# 08 Vercel AI Ops

## Purpose

Host the operator console and AI-assisted workflows.
The ops console is the human interface to KnighTrader — all manual oversight, configuration, and AI interaction happens here.

## Architecture

```
Vercel Edge Network
  │
  └── Next.js 15 App (apps/ops-console)
        │
        ├── Server Components (RSC)
        │     └── Static pages, layout, metadata
        │
        ├── API Routes (/api/*)
        │     └── 12+ routes: watchlist, rules, settings, trade,
        │         agent, alerts, positions, etc.
        │     └── All authenticated via PIN header
        │
        └── Client Components
              └── Terminal UI: panels, charts, rule builder,
                  wallet dashboard, agent chat, strategy simulator
```

## Good Uses

| Feature | Implementation |
|---------|---------------|
| Dashboard | Real-time prices via SSE, positions, portfolio value |
| Alert inbox | UserAlertsPanel with browser notifications |
| Manual approval queue | SettingsPanel with HoldToConfirm for destructive changes |
| Incident summaries | EventLog panel with severity filtering |
| Strategy explanation | AutopilotPanel with rule visualization |
| Trade review | PositionsPanel with entry/exit, P&L, duration |
| Agent chat | AgentChat with 7 LLM providers, hot-swap, dev mode |
| Wallet management | WalletPanel with multi-wallet view, transfers |
| Rule building | RuleBuilder with trigger type, threshold, mode selection |
| Sequence simulation | SequenceSimulator for backtesting rule chains |

## Bad Uses (Never Do These on Vercel)

- Direct hot-path rule evaluation (runs on trading bot, not Vercel)
- Transaction signing with server wallet (trading bot only)
- Stream parsing (Helius WS runs on persistent server, not serverless)
- Long-running processes (Vercel functions timeout at 10-60s)
- WebSocket servers (use trading bot for persistent connections)

## API Route Security

All API routes follow the same pattern:

```typescript
// 1. Validate PIN
const pin = req.headers.get('x-pin');
if (!pin || pin !== process.env.OPS_PIN) {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}

// 2. Validate input
// 3. Execute operation via Supabase service_role client
// 4. Return result
```

## Environment Variables

| Variable | Purpose | Required |
|----------|---------|----------|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL | Yes |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Browser-safe read access | Yes |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-side full access | Yes |
| `OPS_PIN` | API route authentication | Yes |
| `NEXT_PUBLIC_HELIUS_API_KEY` | Price streaming | Yes |
| `NEXT_PUBLIC_RPC_URL` | Solana RPC for wallet ops | Yes |
| `NEXT_PUBLIC_NETWORK_MODE` | devnet or mainnet | Yes |

## Deployment

- Auto-deploy on push to `main` branch
- Preview deployments on PRs
- Environment variables set in Vercel dashboard (never in git)
- `vercel.json` configures rewrites and headers
- Build command: `cd apps/ops-console && next build`
