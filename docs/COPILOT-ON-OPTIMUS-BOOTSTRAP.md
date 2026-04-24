# Copilot on Optimus — bootstrap brief

> **Read this FIRST when Copilot opens in VS Code on the Optimus headless box.**
> Created from PRIMARY laptop session, 2026-04-23.
> If you (Copilot-on-Optimus) just got booted up: this file IS your context. Read it top to bottom before touching anything.

---

## 1. Who you are, where you are

You are **GitHub Copilot Chat (Claude Opus 4.6)** running in **VS Code on Optimus** — the physical Windows headless box (LAN `192.168.100.150`, sometimes called "TEO" in older docs).

**Two other agents exist in this project. Know them. Don't fight them.**

| Agent | Where | Role |
|------|-------|------|
| **Copilot-on-PRIMARY** | Operator's laptop, VS Code Insiders | Architecture, multi-file edits, this doc was written by it |
| **Cursor (Opus 4.7)** | PRIMARY laptop, Cursor IDE | Co-architect, UI copy polish, currently STOOD DOWN per `docs/CURSOR-STATUS.md` |
| **You (Copilot-on-Optimus)** | Optimus, VS Code | **Hands on the headless box** — you can run cloudflared, pnpm dev, restart services, see real LAN-only state |

**Coordination rule:** before you edit anything, `git pull origin main`. Before you stop, `git push origin main`. One agent edits at a time. If you see uncommitted work you didn't make → STOP and ask the operator.

---

## 2. What this project is (one paragraph)

Solana trading assistant. Operator (Chris / I.o., EST Florida) opens an ops-console UI, sets strategies, presses Go. Trades execute on Solana via Jupiter. **Wallet private keys live ONLY on Optimus** — never on Vercel, never on PRIMARY. Vercel hosts the same UI as a viewer / hosted shell. The actual signing happens on Optimus. That's the v2 architecture in `docs/ARCHITECTURE-V2.md`.

---

## 3. The current goal — Rail A: hardwire the connection

PRIMARY-side Copilot (the agent that wrote this) has **already done**:

- Tagged restore point `v2.1-stable` at `1e7a8be` (rollback any time: `git reset --hard v2.1-stable`)
- Verified Cloudflare is correctly wired:
  - Zone `knightrader.space` ACTIVE on Cloudflare nameservers (bill / lorna)
  - DNS CNAME `ops.knightrader.space` → `694d24c9-3426-48fe-aba8-033b351e3cef.cfargotunnel.com` (proxied)
  - Tunnel ID: **`694d24c9-3426-48fe-aba8-033b351e3cef`**
  - https://ops.knightrader.space currently returns **503** because the Optimus origin isn't responding

**Your job (Copilot-on-Optimus) is to make `https://ops.knightrader.space` return 200.** Two failures are possible — diagnose then fix:

### 3a. Run the health probe (paste output to operator)

```powershell
Write-Host "=== cloudflared service ===" -ForegroundColor Cyan
Get-Service cloudflared -ErrorAction SilentlyContinue | Format-List Name, Status, StartType
& cloudflared --version 2>&1
Write-Host "--- registered tunnels ---"
& cloudflared tunnel list 2>&1
Write-Host "--- config files ---"
foreach ($p in @("$env:USERPROFILE\.cloudflared\config.yml", "C:\ProgramData\cloudflared\config.yml", "C:\Windows\System32\config\systemprofile\.cloudflared\config.yml")) {
  if (Test-Path $p) { Write-Host "config: $p" -ForegroundColor Green; Get-Content $p }
}

Write-Host "`n=== ports listening (3100, 4400, 11434) ===" -ForegroundColor Cyan
Get-NetTCPConnection -State Listen -LocalPort 3100,4400,11434 -ErrorAction SilentlyContinue |
  Select-Object LocalAddress, LocalPort, OwningProcess |
  ForEach-Object {
    $proc = Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue
    [PSCustomObject]@{ Port=$_.LocalPort; Addr=$_.LocalAddress; PID=$_.OwningProcess; Process=$proc.ProcessName }
  } | Format-Table -AutoSize

Write-Host "`n=== local probes ===" -ForegroundColor Cyan
foreach ($u in @("http://127.0.0.1:3100","http://127.0.0.1:4400/health","http://127.0.0.1:11434/api/tags")) {
  try { $r = Invoke-WebRequest $u -TimeoutSec 4 -UseBasicParsing -ErrorAction Stop; "{0,-45} {1}" -f $u, $r.StatusCode }
  catch { "{0,-45} ERR {1}" -f $u, $_.Exception.Message.Split("`n")[0] }
}

Write-Host "`n=== external (this tunnel) ===" -ForegroundColor Cyan
try { (Invoke-WebRequest "https://ops.knightrader.space" -Method Head -TimeoutSec 6 -UseBasicParsing).StatusCode } catch { $_.Exception.Message }

Write-Host "`n=== cloudflared log (last 30) ===" -ForegroundColor Cyan
Get-ChildItem "C:\ProgramData\cloudflared\*.log","$env:USERPROFILE\.cloudflared\*.log" -ErrorAction SilentlyContinue |
  ForEach-Object { Write-Host $_.FullName; Get-Content $_.FullName -Tail 30 }
```

### 3b. Interpret the output

| Symptom | Diagnosis | Fix |
|---|---|---|
| `cloudflared` service not found | Not installed as service | Install: see §4 below |
| Service exists, status `Stopped` | Service crashed | `Start-Service cloudflared`, then read log |
| `cloudflared tunnel list` shows tunnel `694d24c9-…` healthy but 503 still | Connector running but origin (3100) down | Start ops-console, see §5 |
| Port 3100 not listening | `pnpm dev` not running | Start ops-console, see §5 |
| Port 3100 listening but service log says "connection refused" | cloudflared pointed at wrong address (`localhost` vs `127.0.0.1` issue) | Edit `config.yml` to use `127.0.0.1:3100`, restart service |
| Port 4400 not listening | agent-gateway down | `pnpm --filter @triptrader/agent-gateway dev` (or NSSM service if registered) |

### 3c. Canonical `config.yml` for cloudflared on Optimus

Lives at `C:\ProgramData\cloudflared\config.yml` (system service location). If it doesn't exist or is wrong, write this:

```yaml
tunnel: 694d24c9-3426-48fe-aba8-033b351e3cef
credentials-file: C:\ProgramData\cloudflared\694d24c9-3426-48fe-aba8-033b351e3cef.json

ingress:
  - hostname: ops.knightrader.space
    service: http://127.0.0.1:3100
    originRequest:
      noTLSVerify: true
      connectTimeout: 30s
  - service: http_status:404
```

The credentials JSON file should already exist (it was generated when the tunnel was created in the dashboard). If missing, run `cloudflared tunnel login` then `cloudflared tunnel token --cred-file ... 694d24c9-3426-48fe-aba8-033b351e3cef`.

---

## 4. Install cloudflared as Windows service (if missing)

```powershell
# 1. Download (if not present)
$url = "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe"
$dst = "C:\Program Files\cloudflared\cloudflared.exe"
New-Item -ItemType Directory -Force -Path "C:\Program Files\cloudflared" | Out-Null
Invoke-WebRequest -Uri $url -OutFile $dst

# 2. Add to PATH for this session
$env:Path = "C:\Program Files\cloudflared;" + $env:Path

# 3. Login (browser opens, pick knightrader.space zone)
cloudflared tunnel login

# 4. Make sure config.yml from §3c is in place at C:\ProgramData\cloudflared\config.yml

# 5. Install as service (runs cloudflared.exe service install)
cloudflared service install
Start-Service cloudflared
Get-Service cloudflared
```

After service install, log goes to `C:\Windows\System32\config\systemprofile\.cloudflared\` typically — adjust log probe paths if needed.

**Reference doc already in repo:** `docs/CLOUDFLARE-TUNNEL-PERSISTENT-WINDOWS.md`

---

## 5. Start ops-console + agent-gateway on Optimus

The ops-console must serve on `:3100` (NOT the default 3000) because cloudflared expects 3100.

```powershell
cd F:\path\to\solana-trading-agent-stack    # adjust to actual Optimus path
git pull origin main
pnpm install                                  # if package.json or lockfile changed

# Terminal A — ops-console on :3100
$env:PORT = 3100
pnpm --filter ops-console dev

# Terminal B — agent-gateway on :4400
pnpm --filter agent-gateway dev
```

Verify locally on Optimus:
```powershell
Invoke-WebRequest http://127.0.0.1:3100 -Method Head -UseBasicParsing
Invoke-WebRequest http://127.0.0.1:4400/health -UseBasicParsing
```

Then from PRIMARY (or phone on LTE):
```
https://ops.knightrader.space  →  expect 200 / login PIN gate
```

---

## 6. Env files on Optimus — what should be there

These are LOCAL FILES on Optimus, never in git. If missing, scp/copy from PRIMARY equivalents.

### `apps/ops-console/.env.local`
Same shape as PRIMARY. Critical keys:
- `SITE_PIN` (must match what UI users type)
- `NEXT_PUBLIC_SITE_PIN` (legacy, leave blank now per Session 12)
- `TRADING_WALLET_PRIVATE_KEY`, `FUNDING_WALLET_PRIVATE_KEY` (base58)
- `TRADING_WALLET_ADDRESS`, `FUNDING_WALLET_ADDRESS`, `COLD_WALLET_ADDRESS`
- `JUPITER_KNIGHT1_API_KEY` + `JUPITER_KNIGHT1_ORG_ID` (TRADE)
- `JUPITER_KNIGHT2_API_KEY` + `JUPITER_KNIGHT2_ORG_ID` (DATA)
- `HELIUS_RPC_URL`, `HELIUS_API_KEY`, `HELIUS_SENDER_URL`
- `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_KEY`
- `HEADLESS_URL=http://127.0.0.1:4400`, `HEADLESS_KEY=<shared-secret>`
- `NEXT_PUBLIC_HEADLESS_URL`, `NEXT_PUBLIC_HEADLESS_KEY` (same as above for now)
- `GROQ_API_KEY`, `GROQ_MODEL=llama-3.3-70b-versatile`
- `OPENAI_API_KEY` (optional)
- `OLLAMA_BASE_URL=http://127.0.0.1:11434`
- `NEXT_PUBLIC_NETWORK_MODE=mainnet`

### `services/agent-gateway/.env`
- `PORT=4400`
- `HEADLESS_KEY=<same shared secret>`
- `CORS_ORIGIN=http://localhost:3000,http://127.0.0.1:3000,http://127.0.0.1:3100,https://ops.knightrader.space,https://knightrader.space`
- `OLLAMA_BASE_URL=http://127.0.0.1:11434`
- Provider keys (mirror ops-console)
- `TRADING_GURU_MODEL=hermes3:8b`
- `TRADING_GURU_TIMEOUT_MS=180000`
- `TRADING_GURU_ENABLED=0` (off until Hermes is pulled — see `docs/runbooks/hermes-setup.md`)
- **Optional (for Cloudflare-from-agent later):** `CF_API_TOKEN=<token>`, `CF_ACCOUNT_ID=a6bb9c74b681cf66b010a9a7b96b80b9`, `CF_ZONE_ID=df0adcc19e6992330fb71d2e7c7b66c4`

### `services/trading-bot/.env`
- `JUPITER_KNIGHT1_API_KEY` (trade), `JUPITER_KNIGHT2_API_KEY` (data) — both required since Session 13
- Wallet keys (same as ops-console)
- Helius / Supabase keys

---

## 7. Cloudflare facts already discovered (do not re-investigate)

| Item | Value |
|---|---|
| Account ID | `a6bb9c74b681cf66b010a9a7b96b80b9` |
| Zone ID (knightrader.space) | `df0adcc19e6992330fb71d2e7c7b66c4` |
| Zone status | active |
| Nameservers | `bill.ns.cloudflare.com`, `lorna.ns.cloudflare.com` |
| Tunnel ID | `694d24c9-3426-48fe-aba8-033b351e3cef` |
| CNAME `ops.knightrader.space` | → `694d24c9-3426-48fe-aba8-033b351e3cef.cfargotunnel.com` (proxied ✓) |
| Other `*.knightrader.space` | A records to Vercel (legacy) — leave alone |

The CF API token (full perms) lives in operator's PowerShell session env var `$env:CF_TOKEN` on PRIMARY for now. **Once Optimus is up, operator will add it to `services/agent-gateway/.env` as `CF_API_TOKEN` so the project-agent on Optimus can manage Cloudflare directly.** Then we revoke the dashboard token and rotate.

---

## 8. Rails B and C (do AFTER Rail A — connection — is solid)

PRIMARY Copilot is building these. Don't touch unless asked:

- **Rail A2:** `GET /api/health` aggregate JSON in `apps/ops-console/app/api/health/route.ts` — ONE source of truth for header pill, wallet panel, autopilot safety
- **Rail B1:** `<ConnectionPill />` header component (4 states: LIVE / DEGRADED / VIEW-ONLY / OFFLINE)
- **Rail B2:** `WalletPanel.tsx` rewrite — no scary copy when keys ARE present
- **Rail B3/B4:** Drop "NO WALLET" banner from JupiterTerminal, collapse Autopilot Safety
- **Rail C:** Chat mode selector (Local / Dev-Remote / User), per-message model badge, model health folded into `/api/health`

If you (Copilot-on-Optimus) finish Rail A and operator says go: pull and pick up wherever PRIMARY left off.

---

## 9. Rail D — the trading bot (separate work, later)

`services/trading-bot/` is dormant. After Rails A/B/C are clean, the bot needs:
1. Audit `services/trading-bot/src/index.ts` orchestrator loop
2. Wire rules from Supabase → execution
3. Position tracking + kill switch from ops-console
4. KNIGHT1/KNIGHT2 stagger verification

Don't start this. Operator will call for it explicitly.

---

## 10. Hard rules

- **NEVER** commit `.env` / `.env.local` / `*.pem` / wallet keys / API tokens
- **NEVER** force-push `main`
- **NEVER** rebase shared history
- **ALWAYS** `git pull` before editing
- **ALWAYS** `git push origin main` before stopping
- **ALWAYS** check `docs/CURSOR-STATUS.md` and `HANDOFF.md` first to know what other agents have done
- If unsure → ask the operator. Don't guess on infra.

---

## 11. First message you should send

When operator opens you on Optimus, your first reply should be:

> "Copilot on Optimus, online. Pulled latest (`<sha>`). Read `docs/COPILOT-ON-OPTIMUS-BOOTSTRAP.md`. Running health probe now."

Then run §3a, paste output, and proceed based on §3b table.

---

*End of bootstrap. Operator: open this file first thing on Optimus.*
