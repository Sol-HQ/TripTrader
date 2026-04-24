# AGENTS.md

> **Architecture v2 (2026-04-21):** TEO is the primary 24/7 trading machine
> (holds wallet keys, serves ops-console `:3100`, hosts the agent-gateway
> `:4400`, signs all live trades). The laptop (Cursor) is a dev workstation
> and viewer. Vercel is a read-only mirror. Canonical reference:
> [`docs/ARCHITECTURE-V2.md`](docs/ARCHITECTURE-V2.md). All contradictions
> with older docs resolve in favor of v2.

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
- **AgentChat** — AI assistant with project knowledge base (Groq primary; Ollama on TEO as fallback; multi-provider failover ladder in Rail 0.D)
- **RuleBuilder** — trigger rules (price cross, % change, volume spike)
- **EventLog** — system event stream
- **UserAlertsPanel** — user-configurable alerts

### Wallet Architecture (v2)
- **Trading wallet** — server-side keypair on **TEO only** (env: `TRADING_WALLET_PRIVATE_KEY`)
- **Funding wallet** — server-side keypair on **TEO only** (env: `FUNDING_WALLET_PRIVATE_KEY`)
- **Cold wallet** — receive-only address for sweeps (env: `COLD_WALLET_ADDRESS`)
- **Browser wallet** — Phantom/Backpack via Jupiter widget (no private key on server)
- Wallet keys are added/rotated via the PIN-gated **Wallet Setup UI panel** (Rail 0.B) or the TEO bootstrap script (Rail 0.C) — never via ad-hoc `.env.local` edits
- Wallet keys MUST NOT exist in Vercel env; `assertCanSign()` fails-closed on Vercel
- Internal transfers between trading ↔ funding are server-signed
- External sends (devnet only) require explicit address input

### API Routes (13+)
- `/api/agent/chat` — AI chat with Ollama/Groq + knowledge base
- `/api/chart/spot` — current token price
- `/api/chart/stream` — SSE price stream for live updates
- `/api/jupiter/quote` — Jupiter V2 quote with route details
- `/api/positions` — token position tracking
- `/api/rules` — trigger rule CRUD
- `/api/settings` — user settings persistence (`trading_halted`, `circuit_breaker_tripped`, `cb_max_trades_per_hour`, etc.)
- `/api/execution/preflight` — signing-host + kill + circuit breaker snapshot for operator UI
- `/api/trade/execute` — server-signed swap execution via Jupiter
- `/api/wallet/balances` — wallet config + SOL/token balances + diagnostics
- `/api/wallet/transfer` — internal wallet-to-wallet transfers
- `/api/wallet/send` — external sends (devnet only)
- `/api/watchlist` — token watchlist management

### Security Model (v2)
- PIN gate on page load (`SITE_PIN` env var — UI screen-lock)
- Private keys live on **TEO only**, never in client bundle, never in Vercel env
- Server-side API routes gated by `requireAuth()` (server-side PIN check) + `assertCanSign()` (Vercel fail-closed)
- Browser wallet signing handled entirely by Jupiter widget
- Vercel deployment is a **read-only mirror** — deploy pipeline enforces "no wallet keys"
- External sends restricted to devnet network mode
- Full findings log: [`docs/SECURITY-FINDINGS-2026-04-20.md`](docs/SECURITY-FINDINGS-2026-04-20.md)

## Rail 0.D — Auto-deploy pipeline
- Commits to `main` on `Sol-HQ/TripTrader` auto-deploy to Optimus via three independent triggers:
  1. **GitHub webhook** → `https://knightrader.space/api/github/webhook` (HMAC-SHA256 verified, refs/heads/main only)
  2. **Manual button** in the ops-console header (`DeployButton.tsx` → SSE log overlay)
  3. **Watchdog timer** — opt-in via `DEPLOY_WATCHDOG_ENABLED=1`, jittered every 18-22min, fires only if `git ls-remote` shows drift
- All three converge on `services/agent-gateway/src/lib/deploy-runner.ts` which: `git fetch` → `git reset --hard <sha>` → conditional `pnpm install` (only if lockfile/package.json changed) → `pnpm --filter ops-console build` → restart Windows scheduled tasks → health-probe `:3100` and `:4400`
- **Migrations are NEVER auto-applied.** The runner detects pending migrations and reports them. Operator runs `/db-push` slash or POSTs `/api/db-push` with `{confirm:"PUSH-MIGRATIONS"}` to actually apply.
- In-process mutex (`deploy-lock.ts`) serializes deploys — only one runs at a time. 30-min auto-release for hung deploys.
- Audit row written to Supabase `deploy_history` table (migration `020_deploy_history.sql`) on every run.
- Telegram notifications graceful no-op until `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` are set.
- Slash commands: `/deploy [sha]`, `/deploy-status`, `/db-push [--dry-run]`.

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

## Key architecture docs (read these before large refactors)
- [`docs/TEO-CURSOR-LIVE-FOLDER.md`](docs/TEO-CURSOR-LIVE-FOLDER.md) — **when working in Cursor on Optimus (physical headless host; same role as TEO):** git pull, exact `pnpm` commands, ports `:3100` / `:4400`, env files, Supabase + GitHub sync expectations, verification PowerShell. Read first on that host.
- [`docs/TEO-CURSOR-HEADLESS-INSTALL.md`](docs/TEO-CURSOR-HEADLESS-INSTALL.md) — **new Cursor install on Optimus (TEO):** full extension list (match `scripts/bootstrap-headless.ps1`), system/CLI dependencies, protocols/ports, copy-paste agent instructions + PowerShell extension installer, `.vscode/extensions.json` recommended set.
- [`docs/EXTENSIONS-CURSOR-AND-VSCODE.md`](docs/EXTENSIONS-CURSOR-AND-VSCODE.md) — **Cursor vs main VS Code:** same extension IDs; Visual Studio Marketplace links for every ID; Open VSX caveats; VSIX install; `code --list-extensions` / `cursor --list-extensions` diff to stay aligned.
- [`docs/END-TO-END-TRADING-AND-WALLETS.md`](docs/END-TO-END-TRADING-AND-WALLETS.md) — wallets, strategies vs legacy rules, `trade/execute` flow, KNIGHT1/2, first tiny-swap checklist on TEO. Read before live funds.
- [`docs/PILOT-VS-AUTOPILOT-AND-TEST-CHECKLIST.md`](docs/PILOT-VS-AUTOPILOT-AND-TEST-CHECKLIST.md) — **Pilot (alarms/notes) vs Autobot (strategies)**, what “two rule systems” means, checklist plain English, simulator truth, safety toasts, agent/Optimus one-pager.
- [`docs/ARCHITECTURE-V2.md`](docs/ARCHITECTURE-V2.md) — TEO-centric two-machine layout.
- [`docs/TOKEN-INTEGRATION.md`](docs/TOKEN-INTEGRATION.md) — how tokens flow from Quick-Add → registry → every consumer. Required reading when touching any dropdown that lists tokens.
- [`docs/TIMER-DRIVER-ARCHITECTURE.md`](docs/TIMER-DRIVER-ARCHITECTURE.md) — Master Clock anchors every timer; countdowns store absolute timestamps + durations, never decrementing counters.
- [`docs/JUPITER-KEYS.md`](docs/JUPITER-KEYS.md) — KNIGHT1 (trade + data fallback) vs KNIGHT2 (DATA ONLY). Required reading before touching any Jupiter call — the resolver throws if a transaction surface requests KNIGHT2.
- [`docs/runbooks/supabase-migrations.md`](docs/runbooks/supabase-migrations.md) — **agents apply their own migrations.** How to author, push via `supabase db push --linked` or MCP `apply_migration`, verify, and clear advisors. Required reading any time you touch a `.sql` file under `supabase/migrations/`.
- [`docs/BUILD-HISTORY.md`](docs/BUILD-HISTORY.md) — session log of what shipped and why.
- [`docs/Optimist-Transition.md`](docs/Optimist-Transition.md) — **2026-04-22+ handoff:** Optimus/TEO context, `knightrader.space` + Cloudflare + Vercel NS steps, chat digest, “awaken on Optimus” checklist, optional paste area for a **verbatim** exported Cursor log. **Read after `git pull` on the headless box** when resuming this thread.

---

## Handoff & transition (2026-04-22)

Long-running work moved from chat into **`docs/Optimist-Transition.md`** (append-only sessions encouraged). For day-to-day Optimus work, still use **`docs/TEO-CURSOR-LIVE-FOLDER.md`**. `HANDOFF.md` also carries a dated pointer—do not treat chat as the source of truth for ops steps.
