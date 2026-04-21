# TEO Command Map

**Last updated:** 2026-04-20 (Rail 0.B — direct-tool endpoint landed)
**Purpose:** How to talk to your headless trading machine (TEO) through the ops-console chat.

> **v2 architecture note.** TEO is now the **primary 24/7 trading machine** — it holds wallet keys, runs `ops-console` and `agent-gateway`, and signs trades. See `docs/ARCHITECTURE-V2.md`. The chat/command interface below is unchanged; some wording further down in this file still reflects the v1 "TEO is advisory" framing and is corrected in §4.

TEO is a Windows 11 box — Ryzen 3 2200G, 32 GB RAM, running the `agent-gateway` service on port **4400** at `192.168.100.150`. It exposes two LLM-driven AI agents **and** a direct-tool endpoint (zero provider tokens) you can reach from the chat panel.

---

## 1. How to open the line to TEO

From the ops-console chat panel (top-right in the UI):

1. Click **⚙ DEV** → enter your dev PIN (`NEXT_PUBLIC_DEV_PIN`).
2. Tick **🖥 Remote**. A sub-toggle appears: **🖥 SYS / 📦 PRJ**.
3. Watch the TEO badge at the top of the chat:
   - 🟢 green + provider name + uptime → healthy, ready.
   - 🟡 amber → reachable but slow (>2 s health round-trip).
   - 🔴 red → unreachable (gateway down or tunnel broken).
   - ⚫ black → not configured (env vars missing on this host).

Click the badge for a popover with host, provider (Groq or Ollama), system/project model, uptime, and how the gateway URL+key were resolved.

### Why this works from Vercel too
All TEO calls go through `/api/agent/teo/*` on the Next.js server side. The browser never talks directly to TEO. That's what fixes the old "kicked back / silent error" when the ops-console was served over HTTPS but TEO was on plain HTTP — browsers block that as mixed content.

Required env vars (server-side, NOT client-bundled):
- `HEADLESS_URL` — e.g. `http://192.168.100.150:4400` on PRIMARY's LAN, or a public tunnel URL on Vercel
- `HEADLESS_KEY` — the `AGENT_GATEWAY_KEY` from TEO

Legacy fallback (still works): `NEXT_PUBLIC_HEADLESS_URL` + `NEXT_PUBLIC_HEADLESS_KEY`. These are public — any visitor can read the key. Prefer the server-side pair.

---

## 2. The three endpoints

### ⚡ Direct Tool — `/api/agent/teo/tool`  (LLM-free, 0 tokens)
The diagnostic fast lane. When the ops-console **already knows** which tool to call (because the operator typed a deterministic slash like `/port 3100`), the call is routed here. Skips the LLM entirely → zero Groq / OpenAI tokens consumed.

Request body:
```json
{ "agent": "system" | "project", "tool": "<tool-name>", "args": { ... } }
```
Response:
```json
{ "ok": true, "agent": "system", "tool": "service_status", "result": "<raw tool output>", "ms": 42, "_proxy": { ... } }
```

Same Bearer auth, same 30 req/min rate limit, same tool-level blocklists (`rm -rf /`, `.env`, private keys, …) as the LLM routes. Gateway-side handler: `services/agent-gateway/src/index.ts` → `POST /api/tool`.

### 🖥 System Agent — `/api/agent/teo/system`
OS-level control of TEO. Can run commands, list processes, check ports, read files (non-secret), see network interfaces, measure disk usage.

**Tools exposed:**
| Tool             | What it does                                              |
|------------------|-----------------------------------------------------------|
| `run_command`    | Execute PowerShell (Windows) / bash (Linux). Logged.       |
| `list_processes` | Top 30 processes by memory                                 |
| `system_info`    | Hostname, CPU, RAM, uptime, Node version                   |
| `list_files`     | Directory listing                                          |
| `read_file`      | Read any non-secret file (max 32 KB)                       |
| `service_status` | Check if a port is in use                                  |
| `search_files`   | Find files by name pattern                                 |
| `disk_usage`     | Free/used space — all drives or a specific folder          |
| `network_info`   | IPv4 addresses + top listening ports                       |

**Security blocks (hard-coded in `services/agent-gateway/src/agents/system-agent.ts`):**
- Commands matching `rm -rf /`, `format`, `del /s`, `Stop-Computer`, `Restart-Computer`, `drop database`, `drop table`, `clear-content *.env`, `clear-content *.pem`, `mkfs`, `cryptsetup` — refused.
- File reads/writes matching `.env`, `.pem`, `.key`, `.p12`, `id_rsa`, `id_ed25519`, `wallet*.json`, `keypair*.json`, anything containing "secret" — refused.
- Command output truncated at 8 KB. File reads truncated at 32 KB.

### 📦 Project Agent — `/api/agent/teo/project`
**Read-only** codebase assistant. Cannot run commands, cannot modify files.

**Tools exposed:**
| Tool               | What it does                                         |
|--------------------|------------------------------------------------------|
| `get_file_tree`    | Project file tree (max depth 3)                      |
| `read_source`      | Read a source file (max 64 KB, truncated to 12 KB)   |
| `search_code`      | Grep the codebase                                    |
| `get_git_status`   | Branch, last 10 commits, working tree changes        |
| `get_migrations`   | List SQL migrations                                  |
| `get_dependencies` | `package.json` summaries per workspace               |
| `get_api_routes`   | All Next.js API routes + their HTTP methods          |
| `get_components`   | React components in `apps/ops-console/components/`   |
| `read_skill`       | Read a `docs/skills/<num>.md` file                   |

---

## 3. Slash commands

You can always type plain English and the agent will pick the right tool (LLM round-trip). **Slashes are faster and deterministic** — most now route through the LLM-free direct-tool endpoint (marked **direct** below). Those calls consume **zero** provider tokens, which matters because Groq's free tier (100k TPD) disappears fast if every `/port` check burns 500 tokens on tool-selection.

### Meta (no network round-trip)
| Trigger              | Does                                              |
|----------------------|---------------------------------------------------|
| `/help` `/? `         | Show this command list                            |
| `/tools`              | Show every underlying tool both agents have       |
| `/health` `/ping`     | Reminder to click the TEO badge for full health   |

### System Agent
| Trigger                | Route  | Does                                                         |
|------------------------|--------|--------------------------------------------------------------|
| `/ps` `/processes`      | direct | Top 30 processes by memory                                    |
| `/sys` `/info`          | direct | Hostname, CPU, RAM, uptime                                    |
| `/disk` `/df`           | direct | All drives. `/disk C:\Path` for a folder                      |
| `/net` `/network`       | direct | IP addresses + listening ports                                |
| `/port <n>`             | direct | Check if port `n` is in use. e.g. `/port 3100`                |
| `/ls [path]`            | direct | Directory listing. e.g. `/ls F:/SOLANA2026`                   |
| `/run <cmd>` `/sh`      | **LLM** | Run a PowerShell command with LLM intent check. e.g. `/run Get-Date` |
| `/exec! <cmd>` `/run!`  | direct | Same, but zero LLM tokens (no intent check). Use when you trust the command. |
| `/tail <file>`          | direct | Last 50 lines of a file                                       |
| `/find <pat>`           | direct | Find files by name. e.g. `/find *.ts`                         |

### Project Agent
| Trigger                  | Route  | Does                                                       |
|--------------------------|--------|------------------------------------------------------------|
| `/tree [subdir]`          | direct | File tree. e.g. `/tree services`                            |
| `/git` `/status`          | direct | Branch, recent commits, uncommitted changes                 |
| `/grep <pat>`             | direct | Search code. e.g. `/grep requireAuth`                       |
| `/grep:<ext> <pat>`       | direct | Scope by file type. e.g. `/grep:ts assertCanSign`           |
| `/read <path>`            | direct | Read a source file. e.g. `/read apps/ops-console/app/page.tsx` |
| `/routes` `/api`          | direct | List all Next.js API routes                                 |
| `/components` `/comp`     | direct | List React components                                      |
| `/migrations` `/mig`      | direct | List SQL migrations                                         |
| `/deps` `/packages`       | direct | Dependencies per workspace                                  |
| `/skill <num\|keyword>`   | direct | Read a `docs/skills/*.md` file. e.g. `/skill jupiter`       |

### Power-user escape hatch
| Trigger                                                | Route  | Does                                                            |
|--------------------------------------------------------|--------|-----------------------------------------------------------------|
| `/tool <system\|project> <tool_name> [json-args]`      | direct | Call any tool by name. e.g. `/tool system service_status {"port":3100}` |

---

## 4. Operating rules — what TEO can and cannot do

**TEO CAN:**
- Run PowerShell commands on its own machine (System Agent only).
- Read any non-secret file on TEO (System Agent).
- Read source code across the entire monorepo (Project Agent).
- Grep, file-tree, git status, package.json, migrations, API routes, components.
- Check services, ports, disk usage, network, processes.

**TEO CANNOT:**
- Sign transactions. No wallet keys exist on TEO.
- Read `.env`, private keys, wallet files, or anything matching the secret patterns.
- Run destructive commands (rm -rf /, format, del /s, Stop-Computer, drop database).
- Modify files. The Project Agent has no `write_*` tool. The System Agent technically could via `run_command`, but that's on-record.
- Reach the trading bot directly — it does not execute trades.

**TEO is now primary (v2).** Trading keys live on TEO; it runs the ops-console, the agent-gateway, and the hot path. The laptop and phone are thin clients. This overrides the older "TEO is advisory / no keys" phrasing above. Source of truth: `docs/ARCHITECTURE-V2.md` and `docs/MASTER-CONFIG.md`.

---

## 5. Typical workflows

**"Is TEO alive and what's it running?"**
Click the badge → popover shows host, provider, models, uptime. Or `/health`.

**"Something's eating memory on TEO."**
`/ps` — top processes by memory.

**"Is the gateway actually listening?"**
`/port 4400` — should show a process listening.

**"Git status across the repo on TEO's copy?"**
Switch to PRJ → `/git`.

**"Find everywhere we call `requireAuth`."**
Switch to PRJ → `/grep requireAuth`.

**"Read the wallet-manager file."**
Switch to PRJ → `/read apps/ops-console/lib/wallet-manager.ts`.

**"Run a raw PowerShell command to fix something."**
Switch to SYS → `/run Get-Service ollama` or `/run ollama list`.

---

## 6. Known limits (as of 2026-04-20)

- The gateway's per-request timeout is **90 s on Groq, 180 s on Ollama** (`services/agent-gateway/src/inference.ts`). The proxy mirrors 180 s.
- The System Agent's command output is truncated at 8 KB. Pipe through `Select-Object -First N` or use `/tail`.
- The Project Agent truncates files at 12 KB. For bigger files, use `/grep` first to narrow.
- 30 req/min rate limit per IP at the gateway (`index.ts: RATE_MAX`).
- The gateway currently defaults to **Groq** unless `INFERENCE_PROVIDER=ollama` or Ollama is reachable at `OLLAMA_BASE_URL` (auto-detection first). Flip to Ollama by starting `ollama serve` on TEO — the gateway's next restart will pick it up.

---

## 7. Where this plumbing lives

```
Browser
  │   /api/agent/teo/system      ── POST  LLM-driven (burns tokens)
  │   /api/agent/teo/project     ── POST  LLM-driven (burns tokens)
  │   /api/agent/teo/tool        ── POST  direct tool call (0 tokens) ← Rail 0.B
  │   /api/agent/teo/health      ── GET
  ▼
apps/ops-console/app/api/agent/teo/[agent]/route.ts
apps/ops-console/app/api/agent/teo/tool/route.ts
apps/ops-console/app/api/agent/teo/health/route.ts
  │   requireAuth (SITE_PIN)
  │   getTeoConfig() → HEADLESS_URL + HEADLESS_KEY
  │   fetch(…) with Authorization: Bearer <HEADLESS_KEY>
  ▼
TEO — services/agent-gateway/src/index.ts  (Express :4400)
  │   timingSafeEqual on AGENT_GATEWAY_KEY
  │   rate limit (30/min/IP)
  │   → agents/system-agent.ts
  │       • systemChat(...)            LLM picks tool, then executeSystemTool
  │       • executeSystemTool(name,args) ← exported for /api/tool
  │   → agents/project-agent.ts
  │       • projectChat(...)           LLM picks tool, then executeProjectTool
  │       • executeProjectTool(name,args) ← exported for /api/tool
  │   → inference.ts            (Groq primary, Ollama fallback)
```

The client-side helper files are:
- `apps/ops-console/lib/slash-commands.ts` — this command map as code
- `apps/ops-console/components/TeoLivenessBadge.tsx` — the health pill
- `apps/ops-console/components/AgentChat.tsx` — the chat component

---

## 8. Future work (not shipped tonight)

- Streaming responses (gateway already supports OpenAI SDK — just needs `stream: true` + SSE passthrough).
- Provider toggle from the UI: flip TEO gateway between Ollama and Groq without editing env files.
- `/docker` `/pnpm-build` `/test` helper commands (System Agent).
- Audit log panel: a small table of the last 20 `run_command` calls with timestamps.
- Public tunnel setup doc: Cloudflare Tunnel or Tailscale Funnel so `HEADLESS_URL` works from Vercel.
