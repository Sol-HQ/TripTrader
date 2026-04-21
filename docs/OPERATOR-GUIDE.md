# KnighTrader Operator Guide

**Purpose.** This is the single document I.o. reads to understand *exactly* what the project has, where it lives, and how to control it — including when every AI assistant is offline.

**Last updated:** 2026-04-20 (overnight session).

---

## 1. The three machines at a glance

| | **PRIMARY** | **TEO** (headless) | **Vercel** |
|---|---|---|---|
| Physical | Your dev PC (where you run Cursor) | Ryzen 3 2200G, Win 11, no monitor | Cloud (serverless) |
| Network | Local | `192.168.100.150` (LAN) | Public HTTPS |
| Has wallet keys? | ✅ **Yes** (only place) | ❌ No — never | ❌ No (removed 2026-04-20) |
| Runs UI (ops-console) | ✅ `pnpm dev` → :3100 | ❌ | ✅ auto-deploy from `main` |
| Runs trading bot? | ✅ (on demand) | ❌ | ❌ (refused by signing-guard) |
| Runs agent-gateway? | ❌ | ✅ :4400 | ❌ |
| Runs Ollama? | ❌ | 🟡 Installed, currently dormant | ❌ |
| Signs transactions? | ✅ Only machine that can | ❌ | ❌ (runtime 503) |

**The only rule you need to remember:** PRIMARY has the keys. TEO has no keys. Vercel has no keys. That's the safety model.

---

## 2. Where your wallet keys live (and how the code uses them)

### The file
```
F:\SOLANA2026\TRADINGASSIST\Asolana-trading-agent-stack\solana-trading-agent-stack\apps\ops-console\.env.local
```

This file is **gitignored** — it never gets committed, never leaves this machine. Verified by `.gitignore` and confirmed by `git check-ignore .env.local`.

### The variables that matter
```
TRADING_WALLET_PRIVATE_KEY=<bs58 string>
TRADING_WALLET_ADDRESS=<base58 public key>
FUNDING_WALLET_PRIVATE_KEY=<bs58 string>
FUNDING_WALLET_ADDRESS=<base58 public key>
COLD_WALLET_ADDRESS=<optional base58 public key>
```

`*_PRIVATE_KEY` is the secret. `*_ADDRESS` is the public wallet address (safe to share).

### How the code loads them
`apps/ops-console/lib/wallet-manager.ts:82` — `getTradingKeypair()`:

```ts
const pk = process.env.TRADING_WALLET_PRIVATE_KEY;
const decoded = bs58.decode(pk.trim());
_tradingKeypair = Keypair.fromSecretKey(decoded);
```

Simple:
1. Read bs58 string from env.
2. Decode to 64 bytes.
3. Construct `Keypair`.
4. Cache in memory (singleton — decoded once per server process).

The `Keypair` stays inside the Node.js server process. **It is never sent to the browser, never logged, never written to disk.** When signing happens, the private bytes go directly into `@solana/web3.js`'s `sign()` function and the signature comes out.

### The signing call path (the entire surface)

```
Browser (WalletPanel.tsx or JupiterTerminal)
  │   POST /api/trade/execute      (Jupiter swap)
  │   POST /api/wallet/send        (SOL between your wallets)
  │   POST /api/wallet/transfer    (SOL between your wallets, split)
  ▼
requireAuth()      ←  SITE_PIN check
  │
assertCanSign()    ←  refuses if process.env.VERCEL is set  (Rail 1 guard)
  │
getTradingKeypair() or getFundingKeypair()
  │
signTransactionOnly(tx)   ←   signs bytes, returns signed tx
  │
connection.sendRawTransaction(tx.serialize())
  ▼
Solana network
```

**No other path signs.** The `services/trading-bot/src/execution/jupiter.ts` module is a stub today — it only logs "BLOCKED" or "PAPER" and does not sign.

### Verification WITHOUT exposing the key

From PowerShell in `apps/ops-console/`:
```powershell
(Get-Content .env.local) | Where-Object { $_ -match '^(TRADING_WALLET|FUNDING_WALLET|COLD_WALLET)' -and $_ -notmatch '^\s*#' } | ForEach-Object { $p = $_ -split '=', 2; $name = $p[0].Trim(); $val = if ($p.Length -gt 1 -and $p[1].Trim() -ne '') { '<SET>' } else { '<EMPTY>' }; "$name = $val" }
```

Prints `TRADING_WALLET_PRIVATE_KEY = <SET>` etc. without ever revealing the value.

**Current state (verified 2026-04-20):**
- `TRADING_WALLET_PRIVATE_KEY = <SET>` ✅
- `TRADING_WALLET_ADDRESS = <SET>` ✅
- `FUNDING_WALLET_PRIVATE_KEY = <SET>` ✅
- `FUNDING_WALLET_ADDRESS = <SET>` ✅
- `COLD_WALLET_ADDRESS = <EMPTY>` (optional, not required)

### Backup / disaster recovery

**Your private key is 64 bytes.** If `.env.local` is lost, the wallet is permanently inaccessible — Solana has no recovery, no support line. Two options for durable backup:

1. Write the bs58 string on paper, store it in a sealed envelope somewhere physically secure.
2. Use a hardware password manager (1Password, Bitwarden) with a Secure Note entry. Not a cloud manager for a key with this much authority.

**Do not** store the key in: iCloud, Dropbox, Google Drive, email, Slack, Discord, a screenshot, an AI conversation, a code comment, or any file inside the repo.

---

## 3. What physically runs on TEO right now

**Verified live 2026-04-20:**

```
GET http://192.168.100.150:4400/api/health
  ↓
{
  "status": "ok",
  "uptime": 67870s (18.8 hours),
  "hostname": "TEO",
  "provider": "groq",
  "ollama": null,
  "agents": {
    "system":  { "model": "llama-3.3-70b-versatile" },
    "project": { "model": "llama-3.3-70b-versatile" }
  },
  "timeoutMs": 90000
}
```

### Services on TEO

| Service | Port | Status (as of check) | What it does |
|---|---|---|---|
| `agent-gateway` (Express) | 4400 | ✅ up 18.8h | System + Project agents |
| Ollama | 11434 | 🟡 not reachable | Local LLM, currently dormant |
| Git clone of this repo | n/a | Unknown freshness | Source the gateway reads |
| Windows services | n/a | Running | VS Code tunnel, Parsec, SSH (optional) |

**The gateway is currently using Groq cloud for inference.** That's fine — it works — but your stated goal is to run local Ollama for full independence. To switch:

```powershell
# On TEO (via Parsec, SSH, or RDP):
ollama serve                    # starts the Ollama daemon
ollama pull qwen2.5:7b          # if not already pulled
# Then restart the gateway (it auto-detects Ollama on startup):
#   Scheduled task "AgentGateway" → Restart, OR
#   Start-ScheduledTask AgentGateway
```

After restart, the TEO health badge in the UI will show `provider: ollama`.

### What files TEO reads

TEO runs from a **local Git clone** of this repo. The path is `F:\SOLANA2026\TRADINGASSIST\Asolana-trading-agent-stack\solana-trading-agent-stack` (per `docs/skills/06-headless-operations.md`). When the Project Agent reads source files, it reads from that clone — **not from your PRIMARY disk**. This is important: **code changes you make on PRIMARY are NOT visible to TEO until TEO does `git pull`**.

---

## 4. How work flows — the sync fan-out

This is the mental model for every change you ship:

```
   ┌──────────────┐
   │   PRIMARY    │   ← you + Cursor work here
   │ (this box)   │
   └──────┬───────┘
          │   git commit + git push
          ▼
   ┌──────────────┐
   │    GitHub    │   ← the only shared source of truth
   └──┬───┬───┬───┘
      │   │   │
      │   │   └────────►  TEO           (manual: ssh/rdp → `git pull` + restart gateway)
      │   │
      │   └────────────►  Vercel        (automatic: Vercel watches `main`, redeploys)
      │
      └────────────────►  Supabase      (manual/script: `supabase db push` — only if migrations changed)
```

### Rules of the fan-out

- **GitHub is the hub.** If it's not in GitHub, it's not shared.
- **Vercel auto-deploys on push to `main`.** Usually 2–4 min per deploy.
- **TEO does NOT auto-sync.** You have to SSH/Parsec in and `git pull`. See §6 for the command.
- **Supabase migrations don't auto-apply.** You run a script when you've added a new `.sql` file in `supabase/migrations/`.
- **`.env.local` values never travel anywhere.** They're per-machine. PRIMARY has its own, TEO has its own, Vercel has its own.

### Typical change cycle

```
1. Edit code on PRIMARY (Cursor)
2. tsc --noEmit (typecheck clean)
3. git add -p   +   git commit
4. git push origin main
5. (Vercel auto-deploys — check deployment status if needed)
6. If TEO needs the change:
     ssh TEO  (or Parsec/RDP)
     cd F:\SOLANA2026\TRADINGASSIST\Asolana-trading-agent-stack\solana-trading-agent-stack
     git pull
     pnpm install   (only if deps changed)
     Restart-ScheduledTask AgentGateway   (or restart manually)
7. If Supabase needs the change:
     pnpm supabase db push
```

TEO does not need every change. It only needs updates when:
- You edited `services/agent-gateway/*` (the gateway itself).
- You edited something you want the Project Agent to see (if you want it reading the newest code).

Vercel does not need TEO changes. Vercel does not need trading-bot changes (the bot never runs there). Vercel only needs ops-console changes, and they arrive automatically.

---

## 5. Five independent ways to interact with TEO

Ranked from "normal daily use" to "when everything else is broken."

### (a) The UI — liveness badge + slash commands
Open ops-console → ⚙ DEV → enter PIN → tick 🖥 Remote. The TEO badge shows health; the chat accepts slash commands. Full reference: `docs/TEO-COMMAND-MAP.md`.

**Requires:** PRIMARY, browser, SITE_PIN, DEV_PIN, network to TEO.

### (b) Server-side proxy — `curl` the ops-console
If the UI feels broken but you trust the server-side, hit the proxy directly:
```powershell
curl http://localhost:3100/api/agent/teo/health `
  -H "Authorization: Bearer $env:NEXT_PUBLIC_SITE_PIN"
```
**Requires:** PRIMARY, `pnpm dev` running, TEO reachable.

### (c) Direct to TEO — `curl` the gateway, bypass ops-console
If the ops-console is broken, skip it entirely. You can talk to TEO directly:
```powershell
# Health (no auth needed)
curl http://192.168.100.150:4400/api/health

# System agent — OS command
$key = "<your AGENT_GATEWAY_KEY value>"
curl -X POST http://192.168.100.150:4400/api/system `
  -H "Authorization: Bearer $key" `
  -H "Content-Type: application/json" `
  -d '{"message":"Use system_info tool"}'

# Project agent — codebase read
curl -X POST http://192.168.100.150:4400/api/project `
  -H "Authorization: Bearer $key" `
  -H "Content-Type: application/json" `
  -d '{"message":"Use get_git_status"}'
```
**Requires:** PRIMARY or any LAN device, `AGENT_GATEWAY_KEY` value (it's also in your `.env.local` as `NEXT_PUBLIC_HEADLESS_KEY`).

This is your AI-mediated lifeline. No Cursor, no Copilot needed.

### (d) Remote desktop — Parsec
You configured Parsec on TEO. Open Parsec on PRIMARY → connect to TEO. You now have the full TEO desktop. This is a complete bypass of the gateway — if the gateway is down, this still works.

**Requires:** Parsec installed both sides, TEO is powered on, LAN reachable.

### (e) SSH — raw shell
Per `docs/architecture/cross-machine.md:185`:
```powershell
ssh headless-ktr  # (if the SSH host alias was configured)
# or
ssh <user>@192.168.100.150
```
Pure text. Works when everything else is broken. Use for:
- `git pull` on TEO
- Restarting the gateway: `Restart-ScheduledTask AgentGateway`
- Starting Ollama: `ollama serve`
- Tailing logs: `Get-Content -Tail 50 -Wait <logfile>`

**Requires:** SSH enabled on TEO, credentials, LAN.

---

## 6. The "I'm stranded" playbook

This is what to do when AI tools are down and you still need to move forward.

### Scenario A — Cursor is down, Copilot is down, you have the repo locally
**You can still ship changes.** You don't actually need an AI to edit code — you just need a text editor. The repo has:

- `docs/OPERATOR-GUIDE.md` (this file) — map of the territory
- `docs/TEO-COMMAND-MAP.md` — how to talk to TEO's LLM (which is separate from Cursor/Copilot)
- `CURSOR-MANTRA.md` — the architectural mental model
- `LEARNING-NOTES.md` — your own deep notes
- `docs/SECURITY-FINDINGS-2026-04-20.md` — your prioritized TODO list

Edit in Notepad++/VS Code (without Copilot), run `pnpm dev`, commit, push.

### Scenario B — AI tools AND GitHub are down
You still have:
- The full local repo on PRIMARY.
- The full local repo on TEO (you should verify: `ssh TEO` → `git status`).
- Working `pnpm dev`, working wallet signing from PRIMARY, working TEO gateway (local LLM if Ollama is running).

Wait for GitHub to come back. Meanwhile work locally, `git commit` but don't push.

### Scenario C — LAN is down, only PRIMARY works
- PRIMARY alone runs the UI, the trading bot, and signing. That's everything operational.
- TEO goes offline for advisory queries, but nothing in the hot path depends on TEO.
- Verify nothing critical is broken:
  ```powershell
  cd apps\ops-console; pnpm dev
  # then in browser: http://localhost:3100, do a devnet swap
  ```

### Scenario D — Full power failure, you're restoring from scratch
1. New machine → install Node 22, pnpm 10, Git.
2. `git clone` the repo.
3. Copy `.env.local` from your paper/password-manager backup.
4. `pnpm install`.
5. `cd apps/ops-console && pnpm dev`.
6. If your wallet seed was backed up, you're back in business. If not — wallet is gone forever.

### Scenario E — Someone else is sitting at your PC
`SitePinGate` requires the PIN to see the UI. That's a speed-bump, not a security wall. A motivated attacker at your keyboard can read `.env.local` directly (it's a plaintext file). **Physical security of PRIMARY is the actual security control.** Lock the machine when you walk away. Full-disk encryption (BitLocker) protects the .env.local at rest.

---

## 7. Daily smoke test (5 min)

Run this any time you want to prove the whole stack works:

```
1. TEO alive?
   curl http://192.168.100.150:4400/api/health
   → status=ok, uptime > 0

2. Repo alive?
   git status     (expect clean or known edits)
   git log -1     (expect your last known commit)

3. UI alive on PRIMARY?
   cd apps\ops-console; pnpm dev
   → opens :3100

4. Can you sign in?
   Visit http://localhost:3100, enter SITE_PIN

5. Manual swap on devnet?
   Upper panel → small devnet swap → completes

6. TEO reachable through the UI?
   DEV + PIN → Remote → green badge

7. TEO responds to a slash?
   /tree  → returns file tree
   /sys   (after flipping to SYS) → hostname/CPU/RAM

8. Rail 1 guard is live?
   (Proof-of-life, not required daily): deploy a Vercel preview,
   hit /api/trade/execute → should return 503 from Vercel.
```

If all pass: the stack is healthy end-to-end.

---

## 8. What to do *before* I go to sleep / shut down

Minimum hygiene for leaving the project for a while:

1. `git status` — nothing uncommitted that matters.
2. `git push` — everything to `main`.
3. Tag a restore point if you're about to start risky work:
   ```powershell
   git tag -a v<N>-<description> -m "Clean state before <thing>"
   git push origin v<N>-<description>
   ```
4. Verify your wallet backup is current if you rotated keys.
5. (Optional) Stop `pnpm dev` — not strictly required, but closes the wallet keypair singleton.

---

## 9. What to do *first thing* when I come back

1. `git pull` on PRIMARY — catch up on anything you pushed elsewhere.
2. Read `HANDOFF.md` — the current state.
3. Read the last entry of `CURSOR-AGENT.md` or `BUILD-HISTORY.md` — what was the last session?
4. Read the last entry of `LEARNING-NOTES.md` — what did you learn last time?
5. Check TEO: `curl http://192.168.100.150:4400/api/health` — still alive?
6. `pnpm dev`, check the UI, make sure TEO badge is green.

---

## 10. The five files I keep open in my head

| File | Role | When to read |
|---|---|---|
| `HANDOFF.md` | Current state, what just shipped, what's next | Start of every session |
| `CURSOR-AGENT.md` | Cursor agent's session log (append-only) | When I want to know what Cursor did |
| `LEARNING-NOTES.md` | My own conceptual notebook | When I want to understand *why*, not just *what* |
| `docs/TEO-COMMAND-MAP.md` | Every way to talk to TEO | When I want to talk to TEO |
| `this file` | Orientation | When I feel lost |

---

## Appendix — exact env-var reference

These are the variables each machine reads. Set them in the machine's `.env.local` (PRIMARY), `.env` (TEO), or Vercel dashboard (Vercel).

### PRIMARY `.env.local` (secret, git-ignored)
```
# Wallet (PRIMARY ONLY — never Vercel, never TEO)
TRADING_WALLET_PRIVATE_KEY=<bs58>
TRADING_WALLET_ADDRESS=<pubkey>
FUNDING_WALLET_PRIVATE_KEY=<bs58>
FUNDING_WALLET_ADDRESS=<pubkey>
COLD_WALLET_ADDRESS=<pubkey, optional>

# Access control
SITE_PIN=<4-digit>                      ← server-side API auth token
NEXT_PUBLIC_SITE_PIN=<4-digit>          ← client-side UI screen-lock (same value as SITE_PIN)
NEXT_PUBLIC_DEV_PIN=<4-digit>           ← dev-mode unlock

# Network
NEXT_PUBLIC_NETWORK_MODE=devnet|mainnet

# Solana RPC
HELIUS_DEVNET_RPC_URL=
HELIUS_MAINNET_RPC_URL=
NEXT_PUBLIC_HELIUS_DEVNET_RPC_URL=
NEXT_PUBLIC_HELIUS_MAINNET_RPC_URL=
HELIUS_API_KEY=
HELIUS_SENDER_URL=

# Supabase
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_KEY=

# AI providers (local agent chat)
GROQ_API_KEY=
GITHUB_TOKEN=
ANTHROPIC_API_KEY=
OPENAI_API_KEY=
# ...whichever you use

# TEO gateway (server-side preferred, legacy public fallback)
HEADLESS_URL=http://192.168.100.150:4400
HEADLESS_KEY=<AGENT_GATEWAY_KEY from TEO>
NEXT_PUBLIC_HEADLESS_URL=http://192.168.100.150:4400    ← legacy, both work
NEXT_PUBLIC_HEADLESS_KEY=<same as HEADLESS_KEY>         ← legacy
```

### TEO `.env` (on TEO's filesystem, not on PRIMARY)
```
AGENT_GATEWAY_KEY=<the key, same as HEADLESS_KEY on PRIMARY>
AGENT_GATEWAY_PORT=4400
GROQ_API_KEY=<optional; used when Ollama is down>
INFERENCE_PROVIDER=<blank for auto-detect, 'ollama' to force, 'groq' to force>
SYSTEM_MODEL=qwen2.5:7b          # if using Ollama
PROJECT_MODEL=qwen2.5:7b
OLLAMA_BASE_URL=http://127.0.0.1:11434
CORS_ORIGIN=*
PROJECT_ROOT=F:\SOLANA2026\TRADINGASSIST\Asolana-trading-agent-stack\solana-trading-agent-stack
```

### Vercel (no private keys as of 2026-04-20)
```
SITE_PIN=<same as PRIMARY>
NEXT_PUBLIC_SITE_PIN=<same as PRIMARY>
NEXT_PUBLIC_DEV_PIN=<same>
NEXT_PUBLIC_SUPABASE_URL=<same>
NEXT_PUBLIC_SUPABASE_ANON_KEY=<same>
SUPABASE_SERVICE_KEY=<same>
HELIUS_* (public RPC URLs are fine)
TRADING_WALLET_ADDRESS=<pubkey, safe>
FUNDING_WALLET_ADDRESS=<pubkey, safe>
# NO *_PRIVATE_KEY                    ← removed 2026-04-20
# HEADLESS_URL + HEADLESS_KEY         ← set these if you want Vercel to reach TEO (requires a tunnel; LAN IP won't work)
```

---

*Owner: I.o. · Author: Claude Opus 4.7 (Cursor) on behalf of I.o. · Append changes as new sections with a date.*
