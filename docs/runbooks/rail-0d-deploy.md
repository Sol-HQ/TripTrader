# Rail 0.D — Auto-Deploy Pipeline

**Status:** Code-complete. Awaiting first manual deploy on Optimus + GitHub webhook registration.

## What it does

Commits pushed to `main` on `Sol-HQ/TripTrader` automatically deploy to Optimus (the TEO trading host).
Three independent triggers, all converging on the same gateway runner:

1. **GitHub webhook** (primary) — `https://knightrader.space/api/github/webhook` → ops-console verifies HMAC → forwards to gateway
2. **Manual button** — `DeployButton` in the ops-console header, with live SSE log overlay
3. **Watchdog timer** (insurance) — opt-in, jittered 18-22min, fires only if `git ls-remote` shows local HEAD ≠ remote HEAD

All three call `runDeploy()` in `services/agent-gateway/src/lib/deploy-runner.ts`. An in-process mutex
(`deploy-lock.ts`) ensures only one deploy runs at a time across all triggers.

## What a deploy does

1. `git fetch --prune origin`
2. `git reset --hard <sha>` (target sha from webhook payload, slash arg, or watchdog ls-remote)
3. **Conditional** `pnpm install --frozen-lockfile` — only if `pnpm-lock.yaml` or `package.json` changed
4. `pnpm --filter ops-console build`
5. **Migration check** — counts pending Supabase migrations and reports them. **NEVER auto-applies.**
6. Restart Windows scheduled task `KnighTrader-OpsConsole` (`schtasks /End` → 1.5s wait → `/Run`)
7. Health probe `:3100` (15 retries × 3s) and `:4400` (single check)
8. Write audit row to Supabase `deploy_history` table
9. Send Telegram notification (no-op if not configured)

If HEAD already equals target AND `:3100` is healthy: status `skipped` without restart.

## Operator setup (one-time, on Optimus)

1. **Pull this commit** (chicken-and-egg: the auto-deploy code itself needs to land via manual pull):
   ```powershell
   cd C:\SOLANA2026\TRADINGASSIST\solana-trading-agent-stack
   git pull --ff-only
   pnpm install --frozen-lockfile
   pnpm --filter ops-console build
   pnpm --filter @trading/agent-gateway build
   ```

2. **Apply Supabase migration 020:**
   ```powershell
   supabase db push --linked
   ```

3. **Set env vars** in `services\agent-gateway\.env.local`:
   ```env
   # Required for webhook + manual deploys to work end-to-end:
   SUPABASE_URL=<from ops-console env>
   SUPABASE_SERVICE_KEY=<service role key from supabase dashboard>

   # Optional — turn on the insurance timer:
   DEPLOY_WATCHDOG_ENABLED=1

   # Optional — Telegram notifications:
   TELEGRAM_BOT_TOKEN=<from @BotFather>
   TELEGRAM_CHAT_ID=<from @userinfobot>
   ```

4. **Set webhook secret** in `apps\ops-console\.env.local`:
   ```env
   # Generate a strong random value, e.g.: [Convert]::ToBase64String([byte[]](1..32 | %{Get-Random -Max 256}))
   GITHUB_WEBHOOK_SECRET=<paste here>
   ```

5. **Restart both scheduled tasks:**
   ```powershell
   schtasks /End /TN KnighTrader-OpsConsole; Start-Sleep 2; schtasks /Run /TN KnighTrader-OpsConsole
   schtasks /End /TN KnighTrader-AgentGateway; Start-Sleep 2; schtasks /Run /TN KnighTrader-AgentGateway
   ```

## Operator setup (one-time, on GitHub)

Repo Settings → Webhooks → Add webhook:

- **Payload URL:** `https://knightrader.space/api/github/webhook`
- **Content type:** `application/json`
- **Secret:** the same value as `GITHUB_WEBHOOK_SECRET` above
- **SSL verification:** enabled
- **Events:** Just the `push` event
- **Active:** ✅

Click **Add webhook**, then click into the new hook → **Recent Deliveries** tab → trigger a redelivery
of the ping event. Should return `200 OK` with `{ok:true, pong:true}`.

## Verifying it works

After setup, push any small change to `main`. Within ~10s you should see:

- Webhook delivery shows `200 OK`
- Optimus ops-console DeployButton shows pulsing yellow dot, log overlay streams steps
- Within ~30-90s (depending on whether install is needed), DeployButton goes green, summary shows
  `SUCCESS · <prev-sha> → <new-sha> · <N>s`
- New row in `deploy_history` table
- (If configured) Telegram message in your chat

## Slash commands

In the ops-console agent chat (PIN-gated):

- `/deploy` — manual trigger, no LLM, returns JSON result
- `/deploy <sha>` — deploy a specific commit (e.g., to roll back)
- `/deploy-status` — show currently running deploy, if any
- `/db-push` — apply pending migrations
- `/db-push --dry-run` — preview without applying

## Failure modes

| Symptom | Cause | Fix |
|---|---|---|
| Webhook returns 503 | `GITHUB_WEBHOOK_SECRET` unset on Optimus | Set env var, restart ops-console task |
| Webhook returns 401 | Secret mismatch GitHub ↔ Optimus | Re-paste same value to both, save webhook |
| DeployButton 502 | Gateway not reachable on `:4400` | Restart `KnighTrader-AgentGateway` task |
| Build step fails | TS error or dep mismatch | Read SSE log, fix on dev box, push again |
| Restart probe fails | ops-console didn't bind `:3100` in 45s | Check Task Scheduler history, run task manually |
| Migrations pending | New SQL files in `supabase/migrations/` | Run `/db-push` slash from chat (one-time per migration batch) |
| Two deploys queued | Mutex held by prior run | Wait — second one returns 409 with `{busy}` and skips |

## Files of interest

- `services/agent-gateway/src/lib/deploy-runner.ts` — the heart
- `services/agent-gateway/src/lib/deploy-lock.ts` — mutex
- `services/agent-gateway/src/lib/deploy-watchdog.ts` — insurance timer
- `services/agent-gateway/src/lib/telegram.ts` — graceful no-op notifier
- `services/agent-gateway/src/routes/deploy.ts` — `/api/deploy` (SSE) + `/api/db-push`
- `apps/ops-console/app/api/github/webhook/route.ts` — HMAC verify + forward
- `apps/ops-console/app/api/deploy/route.ts` — PIN-gated SSE proxy
- `apps/ops-console/app/api/db-push/route.ts` — PIN-gated proxy
- `apps/ops-console/components/DeployButton.tsx` — header pill + log overlay
- `supabase/migrations/020_deploy_history.sql` — audit table
