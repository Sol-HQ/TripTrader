# Optimus / TEO — Cursor “live folder” runbook

**Where this file lives (read this once):** It is **committed in the repository** on branch `main` and **pushed to GitHub** (`origin`). It is **not** a private note that exists only on one computer. On **Optimus**, after `git clone` or `git pull origin main`, the path `docs/TEO-CURSOR-LIVE-FOLDER.md` **is** the instructions—no separate “cloud copy” to fetch. If your folder is up to date with `main`, you have it.

> **Optimus** = your physical Windows headless trading box. In repo architecture, that host is also **TEO** (primary signing host). **This runbook is meant to be used on Optimus,** not on the dev laptop or other PCs.

**Purpose:** A single first-read when you open this repo in **Cursor on Optimus (TEO)**. It is written for both the **human operator** and **coding agents** so nobody relies on memory or vague “same as always” steps.

**Authority:** Aligned with [`AGENTS.md`](../AGENTS.md) and [`docs/ARCHITECTURE-V2.md`](./ARCHITECTURE-V2.md). If anything here disagrees with those, fix **this** file or the v2 doc — not informal chat.

**Resuming a long handoff (domain, Cloudflare, Vercel, “what we did in chat”)?** Read [`docs/Optimist-Transition.md`](./Optimist-Transition.md) after `git pull`, then this file for daily commands.

**First time Cursor on Optimus?** Use [`docs/TEO-CURSOR-HEADLESS-INSTALL.md`](./TEO-CURSOR-HEADLESS-INSTALL.md) (extensions, winget/Node/pnpm, ports, copy-paste agent rules) and the companion paste files: [`PASTE-TEO-CURSOR-AGENT-INSTRUCTIONS.md`](./PASTE-TEO-CURSOR-AGENT-INSTRUCTIONS.md), [`PASTE-TEO-EXTENSIONS-INSTALL.ps1`](./PASTE-TEO-EXTENSIONS-INSTALL.ps1). The repo also ships [`.vscode/extensions.json`](../.vscode/extensions.json) and [`.cursor/rules/teo-headless-station.mdc`](../.cursor/rules/teo-headless-station.mdc).

---

## 1. What “this machine” is

- **Optimus (TEO)** = the Windows headless host that is allowed to hold **trading / funding keys**, run **ops-console** and **agent-gateway**, and sign live trades. **“TEO”** in `AGENTS.md` / `ARCHITECTURE-V2.md` means this same role.
- The **Vercel** deploy is a **read-only mirror** (no wallet keys in Vercel env). Real **LIVE** control-plane traffic must hit the **Next.js app on Optimus** (LAN, Cloudflare Tunnel, or Tailscale) — see [`OPERATOR-REMOTE-TEO-SETUP.md`](./OPERATOR-REMOTE-TEO-SETUP.md).

**Repo path:** Your clone may differ from the laptop. Examples:

- `F:\SOLANA2026\TRADINGASSIST\Asolana-trading-agent-stack\solana-trading-agent-stack` (common)
- Another drive/path is fine; **always `cd` to the directory that contains the root `package.json` and `pnpm-workspace.yaml`.**

---

## 2. Session start (do this every time you sit down in Cursor on Optimus)

1. **Open a terminal (PowerShell 7+ preferred)** in the **repo root** (folder with `package.json` at the top of the monorepo).
2. **Sync git with GitHub** (assumes `origin` is set and you have push rights):

   ```powershell
   git fetch origin
   git pull --ff-only origin main
   ```

3. If `pnpm-lock.yaml` changed, refresh deps:

   ```powershell
   pnpm install
   ```

4. **Do not** rely on “I already have it running” — if you need the UI, **prove** the port (§5).

---

## 3. What to run, exact ports (source: `package.json` / code)

| Surface | Port | How to start (from repo root) | Notes |
|--------|------|--------------------------------|--------|
| **ops-console** (Next.js) | **3100** | `pnpm dev` | Root script = `pnpm --filter ops-console dev` → `next dev --port 3100` — see `apps/ops-console/package.json`. |
| **ops-console** (production build) | **3100** | `pnpm --filter ops-console start` (after `pnpm --filter ops-console build`) | `next start --port 3100`. |
| **agent-gateway** | **4400** (default) | `pnpm --filter @trading/agent-gateway dev` | Port from `AGENT_GATEWAY_PORT` in `services/agent-gateway/.env`; default **4400** in `src/index.ts`. |
| **trading-bot** | (service-specific) | `pnpm bot` | Root maps to `pnpm --filter @trading/bot dev`. |

Ollama (if used for local LLM) is a **separate** install/service — not in this table; see [`headless-bootstrap.md`](./runbooks/headless-bootstrap.md) for tooling.

**Cloudflare Tunnel (if used for HTTPS ingress):** Public hostname in Zero Trust should forward to **`http://127.0.0.1:3100`** for the dashboard (same port as `next dev`). see [`CLOUDFLARE-ZERO-TRUST-ADD-ROUTE.md`](./CLOUDFLARE-ZERO-TRUST-ADD-ROUTE.md).

---

## 4. Environment files (never committed — must exist on Optimus)

**Optimus** must have the real secrets on disk. Canonical split is in [`docs/runbooks/env-setup-2026-04-21.md`](./runbooks/env-setup-2026-04-21.md). Minimum awareness:

- **Root** `.env` — shared backend / Supabase / Helius (as applicable).
- **`apps/ops-console/.env.local`** — site PIN, Jupiter, wallet key material for signing, `HEADLESS_URL` / `HEADLESS_KEY` when this UI talks to the gateway, RPC URLs, AI keys, etc. Copy from **`.env.example`** only as a template; real values are operator-supplied.
- **`services/agent-gateway/.env`** — `AGENT_GATEWAY_KEY`, port, model config.
- **`services/trading-bot/.env`** — if the bot runs on this box.

If a route 503s on “can’t sign” or “preflight” fails, the first check is: **am I actually running the app on Optimus** and **is `.env.local` present and loaded** — not Vercel.

---

## 5. Prove something is listening (no guessing)

**Next on 3100**

```powershell
Get-NetTCPConnection -LocalPort 3100 -State Listen -ErrorAction SilentlyContinue
```

**HTTP response**

```powershell
Invoke-WebRequest -Uri "http://127.0.0.1:3100/" -UseBasicParsing -Method Head
```

**Gateway on 4400**

```powershell
Get-NetTCPConnection -LocalPort 4400 -State Listen -ErrorAction SilentlyContinue
Invoke-WebRequest -Uri "http://127.0.0.1:4400/api/health" -UseBasicParsing
```

If the port is free but you expected the app to be up, start the right process (§3) and watch the terminal for bind errors (e.g. port already in use).

---

## 6. Supabase: what “in sync” means

Supabase is **not** only git. Schema truth lives in **`supabase/migrations/`** in the repo and in the **hosted project**.

- **After `git pull`:** If new files appeared under `supabase/migrations/`, apply them to the linked project (agents are expected to close the loop — see [`docs/runbooks/supabase-migrations.md`](./runbooks/supabase-migrations.md)).
- On **Optimus**, the usual flow uses the **Supabase CLI** with a **linked** project: `supabase link` (once), then e.g. `supabase db push` when the team ships migrations — exact commands and verification are in that runbook.
- The **MCP** or dashboard can be used instead of the CLI; the requirement is: **migrations in repo = database state after apply**, not “I assumed prod matches.”

---

## 7. GitHub: push after work

From repo root, with clean diffs you intend to keep:

```powershell
git status
git add -A
git commit -m "feat: …"   # or fix/docs/chore per team convention
git push origin main
```

If `git push` fails, fix **auth** (SSH key on GitHub, or HTTPS credentials) on **this** machine — do not assume the laptop’s credentials.

---

## 8. Vercel / public URLs (for cross-check only)

- Vercel env should **not** hold private keys. For remote preflight and trading-base hints, the docs describe vars like `TEO_OPS_CONSOLE_URL` / `TRADING_HOST_API_BASE` pointing at the **HTTPS host that reaches TEO:3100**, not an internal IP pasted blindly — see [`WHAT-TO-PASTE-IN-VERCEL.md`](./WHAT-TO-PASTE-IN-VERCEL.md) and [`GET-HTTPS-URL-FOR-TRADING-BOX.md`](./GET-HTTPS-URL-FOR-TRADING-BOX.md).

---

## 9. When agents (Cursor) touch this repo on TEO

- Read **`AGENTS.md`** at the root before large changes.
- Prefer **short, reviewable diffs**; do not add secrets; **never** commit `.env` / `.env.local`.
- After schema edits, follow **§6** and the migrations runbook.
- If the task is “make LIVE trading work from a phone,” re-read **§1** and [`OPERATOR-REMOTE-TEO-SETUP.md`](./OPERATOR-REMOTE-TEO-SETUP.md) — the browser origin must be **Optimus** (the TEO-served app), not Vercel, for signing.

---

## 10. See also (short list)

| Topic | Doc |
|--------|-----|
| Architecture v2 | [`ARCHITECTURE-V2.md`](./ARCHITECTURE-V2.md) |
| Env per host | [`runbooks/env-setup-2026-04-21.md`](./runbooks/env-setup-2026-04-21.md) |
| Supabase migrations | [`runbooks/supabase-migrations.md`](./runbooks/supabase-migrations.md) |
| TEO chat / gateway tools | [`TEO-COMMAND-MAP.md`](./TEO-COMMAND-MAP.md) |
| Go-live and safety | [`PILOT-VS-AUTOPILOT-AND-TEST-CHECKLIST.md`](./PILOT-VS-AUTOPILOT-AND-TEST-CHECKLIST.md) |

---

**End.** Update this file when ports, scripts, or host layout change so **Optimus** and Cursor never drift from reality.
