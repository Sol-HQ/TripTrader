# 10 Security and Hot Wallets

## Wallet Architecture

```
┌─────────────────────────────────────────────────┐
│                WALLET TOPOLOGY                  │
├─────────────────────────────────────────────────┤
│                                                 │
│  COLD WALLET (Ledger / air-gapped)              │
│  └── Treasury storage, never connected to bot   │
│                                                 │
│  FUNDING WALLET (warm)                          │
│  └── Intermediate — funds transfers to trading  │
│  └── Never signs trade transactions             │
│                                                 │
│  TRADING WALLET (hot)                           │
│  └── Bot-controlled, auto-signs trades          │
│  └── Limited balance (daily top-up only)        │
│  └── Keypair loaded from env var on startup     │
│                                                 │
│  BROWSER WALLET (Phantom/Backpack)              │
│  └── User-controlled, manual trades only        │
│  └── Passthrough to Jupiter widget              │
│  └── No server access to this key               │
│                                                 │
└─────────────────────────────────────────────────┘
```

## Mandatory Controls

| Control | Implementation | Enforcement |
|---------|---------------|-------------|
| Dedicated bot wallet | Separate keypair from treasury | Startup check |
| Per-token allowlist | `watchlists` table with `auto_trade_allowed` | Rule evaluator |
| Max notional per trade | `max_trade_size_sol` in `bot_settings` | Pre-flight check |
| Daily loss cap | `daily_loss_limit_pct` in `bot_settings` | Drawdown cascade |
| Max slippage by tier | Tier A: 10-50bps, B: 50-200, C: 200-500 | Jupiter quote params |
| Cooldowns | `buy_cooldown_ms`, `sell_cooldown_ms` per rule | Rule evaluator |
| Kill switch | `kill_switch_active` in `bot_settings` | Global pre-flight |
| Disable-on-failure | 3 consecutive failures → suspend token | Post-execution |
| SOL reserve | `min_sol_reserve` — never trade below this | Pre-flight check |
| Max open positions | `max_open_positions` cap | Pre-flight check |

## Key Management

### Trading Wallet Key

```
TRADING_WALLET_PRIVATE_KEY (env var)
  │
  ├── Loaded ONCE on bot startup
  ├── Cached as Keypair in memory
  ├── NEVER serialized after initial load
  ├── NEVER logged (not even partially)
  ├── NEVER sent to any external service
  └── If load fails → bot refuses to start
```

### What Must Never Happen

- Private key in git history (even if later deleted)
- Private key in error messages or stack traces
- Private key sent to LLM providers (even in system prompts)
- Private key in Supabase (even encrypted)
- Same keypair used for trading AND treasury
- Browser-side code accessing server wallet

## API Route Security

| Route Pattern | Auth Method | Purpose |
|--------------|-------------|---------|
| `/api/watchlist/*` | PIN header | CRUD watchlist |
| `/api/rules/*` | PIN header | CRUD strategy rules |
| `/api/settings/*` | PIN header | Read/write bot settings |
| `/api/trade/*` | PIN header | Execute trades |
| `/api/agent/*` | PIN header | Agent interactions |
| `/api/alerts/*` | PIN header | Alert management |
| `/api/positions/*` | PIN header | Position queries |

### PIN Auth Pattern

```typescript
const pin = req.headers.get('x-pin');
if (!pin || pin !== process.env.OPS_PIN) {
  return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
}
```

## Threat Model

| Threat | Mitigation |
|--------|-----------|
| Leaked env vars | Rotate immediately, Vercel env never in git |
| RPC endpoint compromise | Use authenticated Helius endpoints only |
| Supabase credential leak | service_role key server-only, anon key has RLS |
| Browser XSS | No private keys in browser, CSP headers |
| Supply chain attack | Minimal dependencies, lockfile pinned |
| Operator impersonation | PIN auth on all write APIs |
| Runaway bot | Kill switch + daily loss cascade + max position cap |

## Operational Rules

1. A wallet capable of autonomous execution must never also function as the main treasury wallet.
2. The trading wallet balance should be kept at the minimum needed for planned trades.
3. Cold wallet sweep should run on schedule (funding → cold for excess).
4. All wallet balance changes are logged to `wallet_snapshots`.
5. Any unexplained balance decrease triggers an incident alert.
