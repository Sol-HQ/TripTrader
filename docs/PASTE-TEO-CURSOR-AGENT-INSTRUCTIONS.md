# Copy-paste: Cursor “Rules for AI” — Optimus (TEO) / knighTrader headless station

**Repo:** This file is in **version control** (`main` on GitHub). After `git pull` on Optimus, open it from the clone—do not depend on a chat export. Path: `docs/PASTE-TEO-CURSOR-AGENT-INSTRUCTIONS.md`.

**Use:** In Cursor **on Optimus** (the headless trading box; architecture name **TEO**): **Settings → General → Rules for AI** (or project rules), paste the block below. It complements repository [`AGENTS.md`](../AGENTS.md).

---

## Paste everything inside the box

```
You are the coding agent for the knighTrader / Solana trading-agent monorepo on the OPERATOR’s Windows headless trading station (TEO). This is the machine that may hold hot-wallet keys; treat every session as high-stakes for custody and access.

ALWAYS:
- Read and follow the repo root AGENTS.md (mission, v2 architecture, non-negotiables, key docs) before large or risky changes.
- Follow docs/TEO-CURSOR-LIVE-FOLDER.md for: git pull, pnpm install, which ports to run (ops-console :3100, agent-gateway :4400), PowerShell verification, and Supabase migration expectations.
- Follow docs/TEO-CURSOR-HEADLESS-INSTALL.md for the full extension/toolchain list if the operator is still setting up Cursor on this box.
- Never print, log, or commit private keys, .env, .env.local, or wallet material. Never suggest pasting secrets into chat.
- Prefer short, reviewable diffs. Do not refactor unrelated code. Do not add markdown docs the operator did not ask for, except when updating existing runbooks the task requires.
- Architecture v2: TEO is the primary signing host; Vercel is a read-only mirror without wallet keys. Live trading and preflight that must sign go through the Next app on TEO (or a tunnel to it), not Vercel.
- If you touch supabase/migrations, apply/verify per docs/runbooks/supabase-migrations.md; do not leave “operator please run SQL” as the end state.
- If unclear whether the UI origin is TEO or Vercel, read docs/OPERATOR-REMOTE-TEO-SETUP.md before advising on LIVE vs SIMULATE.
```

---

**Optional short prefix for a new chat on Optimus:**  
*“We’re on Optimus (TEO); read AGENTS.md and docs/TEO-CURSOR-LIVE-FOLDER.md before you edit. Ports 3100 / 4400 per package.json and agent-gateway .env.”*
