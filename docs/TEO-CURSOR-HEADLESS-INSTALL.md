# Optimus (TEO) — Cursor IDE + toolchain install (copy-paste runbook)

**Where this file lives:** Same as every doc under `docs/`: it is in **git** on `main`, **pushed to** `origin` (GitHub). It is **not** “local only.” Optimus: `git pull` → you either have this file or you need to pull. No second system to “hit.”

> **Target host: Optimus** — the Windows headless machine where Cursor and this stack should run. **TEO** in `AGENTS.md` is the same role.

**Purpose:** One document to bring a **new Cursor install on Optimus** to parity with the old VS Code + bootstrap stack: **extensions, CLI dependencies, network protocols, and agent behavior**. Canonical extension IDs match [`scripts/bootstrap-headless.ps1`](../scripts/bootstrap-headless.ps1) (Phase 5) unless noted.

**Copy-paste companions (same info, different shape):**
- **Rules text for Cursor →** [`docs/PASTE-TEO-CURSOR-AGENT-INSTRUCTIONS.md`](./PASTE-TEO-CURSOR-AGENT-INSTRUCTIONS.md)
- **Extension installer script →** [`docs/PASTE-TEO-EXTENSIONS-INSTALL.ps1`](./PASTE-TEO-EXTENSIONS-INSTALL.ps1)
- **Workspace recommendations →** [`.vscode/extensions.json`](../.vscode/extensions.json) (Cursor/VS Code will prompt *Install Recommended Extensions* when you open the folder)

**Daily workflow after this is done →** [`docs/TEO-CURSOR-LIVE-FOLDER.md`](./TEO-CURSOR-LIVE-FOLDER.md)

---

## 1. Install Cursor on Optimus

1. Download and install **Cursor** from [cursor.com](https://cursor.com) (Windows x64).
2. Open Cursor once, sign in if required.
3. **Add `cursor` to PATH** (needed for the extension script):
   - `Ctrl+Shift+P` → *Shell Command: Install 'cursor' command in PATH*  
   - Close and reopen the terminal, then run: `cursor --version`

If the shell command is unavailable, use the full path in the script (common):

`"$env:LOCALAPPDATA\Programs\cursor\Cursor.exe" --install-extension <id>`

---

## 2. Clone / open the repo (same as laptop)

Use the path you use on this machine (example):

`F:\SOLANA2026\TRADINGASSIST\Asolana-trading-agent-stack\solana-trading-agent-stack`

- **File → Open Folder** to that path (the folder containing root `package.json` and `pnpm-workspace.yaml`).
- When prompted, **Install Recommended Extensions** — that loads every ID in `.vscode/extensions.json`.

---

## 3. System & CLI dependencies (winget + Node — from bootstrap)

These match **Phase 2–4** of `scripts/bootstrap-headless.ps1`. Install anything missing; full automation is: run **`scripts/bootstrap-headless.ps1` as Administrator** (optional but complete).

| Layer | What | How / notes |
|--------|------|-------------|
| **OS** | Windows 10/11 x64 | Optimus is already on this. |
| **Node** | **20 LTS** | `winget install OpenJS.NodeJS.LTS` (or from nodejs.org). |
| **Git** | Latest | `winget install Git.Git` |
| **PowerShell** | **7+** | `winget install Microsoft.PowerShell` — use for scripts in this doc. |
| **Python** | 3.11+ (3.13 in script) | `winget install Python.Python.3.13` — helps some tooling/Supabase. |
| **Terminal** | Windows Terminal | `winget install Microsoft.WindowsTerminal` (recommended). |
| **pnpm** | **10** (repo pins in root `package.json` → `packageManager`) | In a **new** shell after Node: `corepack enable` then `corepack install -g pnpm@10` |
| **Global Node tools** (optional but standard on this project) | `tsx`, `turbo`, `vercel`, `supabase` | `pnpm add -g tsx turbo vercel supabase` |
| **Ollama** (local LLM for agent-gateway) | `Ollama.Ollama` | `winget install Ollama.Ollama` — pull a model, e.g. `ollama pull llama3.1:8b` |
| **Rust** | `rustup` + stable | Required for **Solana/Anchor** dev; script uses rustup. |
| **Solana CLI** | Agave / `solana` | See bootstrap Phase 4; only needed for on-chain CLI work. |
| **Anchor** | `avm` / `anchor` | Optional; program work only. |
| **OpenSSH Server** (optional) | Inbound SSH to TEO | Bootstrap Phase 1 — for Remote-SSH from another PC. |
| **Docker** (optional) | Future / tooling | `winget` Docker Desktop if you use container workflows. |

**Repo install (required for any build):** from **repo root**:

```powershell
pnpm install
```

---

## 4. Network protocols & ports (what must work)

| Protocol | Port | Service | Purpose |
|----------|------|---------|---------|
| **HTTP** | **3100** | Next.js `ops-console` | Dashboard, all `/api/*` for trading UI. |
| **HTTP** | **4400** | `agent-gateway` | Chat tools, system/project agents, health. |
| **HTTP** | **11434** | Ollama (default) | Local LLM if gateway uses it. |
| **HTTPS** | 443 (outbound) | GitHub, npm registry, Vercel, Helius, Jupiter, Supabase, LLM APIs | Normal dev and runtime. |
| **WebSocket** | wss (Helius) / app-defined | `trading-bot` | Stream feeds if bot runs. |
| **TCP** | **22** (inbound) | OpenSSH | Only if you enabled SSH on Optimus. |

**Cloudflare Tunnel (if you use it):** route public hostname to `http://127.0.0.1:3100` — see [`CLOUDFLARE-ZERO-TRUST-ADD-ROUTE.md`](./CLOUDFLARE-ZERO-TRUST-ADD-ROUTE.md).

**Firewall:** allow **inbound 3100** and **4400** on the **LAN** only if other machines on the home network must hit Optimus by IP; public access should go through the tunnel, not a wide-open router forward.

---

## 5. VS Code / Cursor — extension list (source of truth)

**35 extensions** — each **Extension ID** is the **same string** in VS Code, Cursor, and the [Visual Studio Marketplace](https://marketplace.visualstudio.com/vscode). They are **not** “VS Code–only”; Cursor installs from the same ecosystem (often via Open VSX). **Per-row Marketplace links, Open VSX notes, VSIX fallback, and matching your main `code --list-extensions`** → [`docs/EXTENSIONS-CURSOR-AND-VSCODE.md`](./EXTENSIONS-CURSOR-AND-VSCODE.md).

| # | Extension ID | Role |
|---|----------------|------|
| 1 | `github.copilot-chat` | GitHub Copilot chat (optional if you use Cursor’s AI only) |
| 2 | `github.vscode-pull-request-github` | PRs in editor |
| 3 | `github.vscode-github-actions` | Workflow hints |
| 4 | `ms-vscode.vscode-typescript-next` | TypeScript |
| 5 | `dbaeumer.vscode-eslint` | ESLint |
| 6 | `esbenp.prettier-vscode` | Prettier |
| 7 | `rust-lang.rust-analyzer` | Rust (Solana tooling) |
| 8 | `ms-python.python` | Python |
| 9 | `ms-vscode.powershell` | PowerShell |
| 10 | `tamasfe.even-better-toml` | TOML |
| 11 | `redhat.vscode-yaml` | YAML |
| 12 | `ackeeblockchain.solana` | Solana (Ackee) |
| 13 | `solana-developers.solana-vs-code-extension-pack` | Solana pack |
| 14 | `ayushh.vscode-anchor` | Anchor |
| 15 | `supabase.vscode-supabase-extension` | Supabase |
| 16 | `supabase.postgrestools` | PostgREST / SQL |
| 17 | `ms-vscode-remote.remote-ssh` | Remote SSH |
| 18 | `ms-vscode-remote.remote-ssh-edit` | SSH config |
| 19 | `ms-vscode.remote-explorer` | Remote folders |
| 20 | `ms-vscode.remote-server` | Remote server |
| 21 | `ms-azuretools.vscode-docker` | Docker |
| 22 | `eamodio.gitlens` | Git history |
| 23 | `aaron-bond.better-comments` | Comment highlights |
| 24 | `usernamehw.errorlens` | Inline errors |
| 25 | `mikestead.dotenv` | .env support |
| 26 | `christian-kohler.path-intellisense` | Path hints |
| 27 | `christian-kohler.npm-intellisense` | package.json hints |
| 28 | `fill-labs.dependi` | Dependency insight |
| 29 | `yzhang.markdown-all-in-one` | Markdown |
| 30 | `streetsidesoftware.code-spell-checker` | Spelling |
| 31 | `wallabyjs.console-ninja` | Console/tooling |
| 32 | `snyk-security.snyk-vulnerability-scanner` | Security (needs Snyk account for full use) |
| 33 | `ms-windows-ai-studio.windows-ai-studio` | Windows AI Studio |
| 34 | `ms-vscode.vscode-speech` | Speech (Copilot) |
| 35 | `ms-vscode.vscode-websearchforcopilot` | Web search (Copilot) |

**Quickest path:** open the repo in Cursor → allow **Install Recommended** from `.vscode/extensions.json`.

**CLI path:** save and run [`docs/PASTE-TEO-EXTENSIONS-INSTALL.ps1`](./PASTE-TEO-EXTENSIONS-INSTALL.ps1) in PowerShell 7+.

**Note:** A few **Microsoft**-branded extensions may show warnings in Cursor; most still install. If one fails, install from the **Extensions** view by pasting the ID into search.

---

## 6. Agent + human instructions (where to paste)

1. **Project rules (recommended):** the repo includes [`.cursor/rules/teo-headless-station.mdc`](../.cursor/rules/teo-headless-station.mdc) — keep it in the clone **on Optimus.**
2. **Global “Rules for AI” in Cursor:** copy the text from [`docs/PASTE-TEO-CURSOR-AGENT-INSTRUCTIONS.md`](./PASTE-TEO-CURSOR-AGENT-INSTRUCTIONS.md) into **Cursor Settings → General → Rules for AI** (or the project rules UI if you use that flow).
3. **Root [`AGENTS.md`](../AGENTS.md)** is still the long-form mission + architecture — agents should read it first for large work.

---

## 7. Environment secrets (not in git)

On **Optimus**, copy/create real env files as in [`docs/runbooks/env-setup-2026-04-21.md`](./runbooks/env-setup-2026-04-21.md) — especially `apps/ops-console/.env.local` and `services/agent-gateway/.env`. Never commit them.

---

## 8. Verify end-to-end (5 minutes)

```powershell
cd <your-repo-root>
git pull origin main
pnpm install
pnpm dev
# In another window:
Get-NetTCPConnection -LocalPort 3100 -State Listen
Invoke-WebRequest "http://127.0.0.1:3100/" -UseBasicParsing -Method Head
```

Optional: `pnpm --filter @trading/agent-gateway dev` and check port **4400**.

---

**End.** Update this file if bootstrap or extension lists change, and keep `.vscode/extensions.json` in sync with §5.
