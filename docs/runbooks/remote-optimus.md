# Remote Optimus — What the agent can do without the box

**Created:** 2026-04-21
**Companion to:** [rail-0d-deploy.md](rail-0d-deploy.md)

The user's question: *"Can't we do all this from right here?"* — meaning, can Optimus
(the agent identity) execute the full ops loop remotely, without anyone touching the
Windows ops box.

This document is the **honest map** of what is wired today, and what is still missing.

---

## ✅ Already remote-capable (Rail 0.D and earlier)

All of the below run end-to-end from a phone, a different PC, or a Telegram thread —
nobody needs to be at the ops box.

| Capability | Surface | Trigger | Who can fire |
|---|---|---|---|
| **Pull + build + restart ops-console** | `POST /api/deploy` (ops-console) → agent-gateway `/deploy/run` | Deploy button, GitHub webhook, watchdog, manual curl | HMAC cookie OR Bearer SITE_PIN |
| **Apply Supabase migrations** | `POST /api/db-push` (ops-console) → agent-gateway `/db/push` | Manual click in ops-console | Same auth |
| **GitHub push → auto-deploy** | `POST /api/github/webhook` | `git push` to main | GitHub HMAC SHA-256 |
| **Watchdog auto-recovery** | agent-gateway watchdog loop | Health check fails 3× in a row | Internal |
| **Telegram alert + ack flow** | agent-gateway → Telegram bot | Deploy outcome, watchdog trip | TELEGRAM_CHAT_ID |
| **Kill switch clear** | `KillSwitchBanner` (Issue #1, this commit) | Hold-to-clear button on top of UI | Same auth |
| **Strategy create / lock / arm / GO** | `AutopilotPanel` UI | Operator clicks | Same auth |
| **Override global trade caps per strategy** | `override_global_caps` toggle (Issue #2, this commit) | 3-lock + arm + GO + chip on Live Status | Same auth |
| **Read live bot logs / settings / positions / wallet balances** | Existing `/api/*` GETs | Polled by UI | Same auth |
| **Manual trade fire** | `POST /api/trade/execute` | UI button | Same auth + execution-gate |
| **Settings PATCH (slippage, max trade, dry-run, kill switch, etc.)** | `PATCH /api/settings` | UI / curl | Same auth, allowlisted keys |

**Net:** the entire trading loop — code change → push → deploy → migrate → trade → halt
→ recover — is already remote-driveable. Optimus does not need the ops box for normal ops.

---

## ⚠️ Still requires hands on the ops box

These are the gaps. Each one is a small agent-gateway route away from being remote.

| Gap | Why it matters | Suggested fix |
|---|---|---|
| **Edit `.env.local` values** (rotate API keys, change RPC URL, swap hot wallet keypair path) | Currently requires editing the file by hand and restarting the service. | Add `POST /system/env-set` to agent-gateway, allowlist a fixed set of keys (`HELIUS_API_KEY`, `RPC_URL`, etc.). Write atomically, then trigger restart. **Never** allow arbitrary keys — that becomes RCE. |
| **Restart Windows scheduled tasks** (agent-gateway itself, ingest-worker, market-engine) | If a process wedges, someone has to RDP in and `Restart-ScheduledTask`. | `POST /system/restart-task` with allowlisted task names (`AgentGatewayWatchdog`, `OpsConsoleAutoStart`, etc.). Run `schtasks /End /TN x; schtasks /Run /TN x` under the same agent-gateway service account. |
| **Tail Windows event logs / service logs without RDP** | Diagnosing a crash today means RDP. | `GET /system/logs?source=ops-console&tail=200` — read from the logs already written to disk by the launcher scripts. Read-only, no shell. |
| **Auto-register the GitHub webhook** | Webhook URL has to be pasted into GitHub UI by hand whenever the public ops URL changes. | One-time `POST /system/github-webhook-register` that uses `GH_TOKEN` to PUT the webhook config. Idempotent. |
| **Rotate the agent-gateway shared secret** | Currently a manual env edit + restart on both ends (gateway + ops-console). | Combine env-set + restart-task above, then ops-console reloads on next deploy. |
| **Rotate the hot wallet keypair** | High-value op — should *not* be fully automated. | Keep manual on purpose. Document the steps in this runbook instead. See [Hot wallet rotation](#hot-wallet-rotation-manual-on-purpose) below. |

---

## Auth posture for any new remote-system route

If/when we add `/system/env-set` and `/system/restart-task`, every one of these
**must** require all three of:

1. Bearer SITE_PIN (already enforced for all agent-gateway routes).
2. Allowlist of the exact key/task name being touched — no wildcards, no path
   traversal, no shell expansion. Reject unknown names with `400`.
3. Telegram alert on every fire, with `key=…` or `task=…` and the caller IP. The alert
   is the audit log.

`/system/env-set` should additionally:
- Validate the value (regex per key — e.g. `RPC_URL` must start with `https://`).
- Refuse to write empty strings unless explicitly `null`-allowed.
- Snapshot the prior value to a timestamped backup file before overwrite.
- Never echo the value back in the HTTP response (it's a secret).

---

## Hot wallet rotation (manual on purpose)

This stays manual. The agent should never have a remote path to swap the signing key.

1. Generate the new keypair on an air-gapped or otherwise trusted machine.
2. Fund it from cold storage with the working float only.
3. Set `trading_halted=true` via the kill switch banner.
4. Confirm zero open positions and zero unsettled landings via `/api/positions`.
5. Swap the keypair file on the ops box (manual SSH/RDP).
6. Restart ops-console (this part **can** be remote via Rail 0.D restart task once that
   route ships).
7. Clear the kill switch via the banner.
8. Fire one tiny `dry_run=false` test trade and verify landing.

---

## Decision: ship which of the gaps?

Recommend in this order:

- **Now:** nothing else this session. Issues #1 and #2 already shipped today are the
  real unblockers (stuck kill switch + silent amount clamp).
- **Next session:** `/system/restart-task` (lowest risk, highest "remote me" value).
- **Session after:** `/system/env-set` (medium risk — needs the allowlist + audit
  pattern carefully).
- **Backlog:** `/system/logs` tail and GitHub webhook auto-register.

Until those three ship, "Remote Optimus" = everything in the green table above. That is
already enough to run the bot for days without touching the ops box, *as long as the
ops box itself stays up*.
