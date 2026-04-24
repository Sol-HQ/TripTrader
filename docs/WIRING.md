# WIRING — Knight Rader (one page, plain English)

> **One site. One supervisor. Two crews. That's it.**

---

## The site

**`knightrader.space`** — the only address you ever need to type.

- Public mirror: served by Vercel at `https://knightrader.space` (read-only, no keys)
- Operator UI: served by Optimus at `https://ops.knightrader.space` (signs trades, holds keys)
- Same app, two doors. You normally use `ops.knightrader.space`.

---

## The supervisor

**Optimus (TEO)** — your headless Windows box on the LAN.

He is the in-house architect and site supervisor. He owns:

- Wallet keys (TRADING + FUNDING + COLD)
- The trading bot
- The agent gateway (port `4400`)
- The ops-console (port `3100`, exposed via Cloudflare tunnel)

Nothing trades without Optimus signing it. Vercel cannot sign. The browser cannot sign.

---

## The two crews

| Crew | Role | API key env | What they do |
|---|---|---|---|
| **KNIGHT1** | Trade lane | `JUPITER_KNIGHT1` | Quotes + executes the actual swaps. Signs and sends. |
| **KNIGHT2** | Data lane | `JUPITER_KNIGHT2` | Reads price, depth, liquidity. **Never** sends a transaction (runtime guard enforces it). |

Two crews so they can't step on each other. KNIGHT1 trades. KNIGHT2 watches.

---

## The wires (every line, labeled)

### Browser → Site

```
You ─── browser ───▶ https://ops.knightrader.space
                    (Cloudflare proxy → tunnel → Optimus :3100)
```

### Site → Optimus services

```
ops-console (:3100)  ───▶  agent-gateway  (:4400, same box)  ───▶  System Agent
                                                                    Project Agent
                                                                    Tool runner
```

### Site → Solana

```
ops-console  ───▶  Helius RPC  (HELIUS_RPC_URL)  ───▶  Solana mainnet
                   Jupiter KNIGHT1 (trades)
                   Jupiter KNIGHT2 (data)
```

### Site → Database

```
ops-console  ───▶  Supabase (owvycwaiyimmpxxebeci)  ───▶  rows, logs, history
```

### Site → AI

```
Chat panel  ───▶  agent-gateway  ───▶  Groq | OpenAI | local Ollama
                                       (whichever model you picked)
```

### Wallets

```
TRADING  ── signs every swap (KNIGHT1)
FUNDING  ── tops up TRADING when low
COLD     ── never online, paper reference only
```

### Clocks

```
ClockTimers (UI)  ──▶  fires at wall-clock or every N seconds
                       ──▶  triggers a strategy slot or rule
                       ──▶  KNIGHT1 executes via ops-console API
```

---

## URLs in one table

| Where | URL | Purpose |
|---|---|---|
| Public site | `https://knightrader.space` | Marketing / read-only mirror (Vercel) |
| Operator UI | `https://ops.knightrader.space` | Live trading (Optimus + tunnel) |
| LAN dev | `http://192.168.100.150:3100` | Same UI, household only |
| Local dev | `http://localhost:3100` | On Optimus itself |
| Gateway | `http://127.0.0.1:4400` | Agent comms (Optimus loopback only) |

---

## Env vars in one table

| Var | Where | What it points to |
|---|---|---|
| `TRADING_WALLET_PRIVATE_KEY` | Optimus only | KNIGHT1's signing key |
| `FUNDING_WALLET_PRIVATE_KEY` | Optimus only | top-up source |
| `JUPITER_KNIGHT1` | Optimus | trade lane API key |
| `JUPITER_KNIGHT2` | Optimus | data lane API key |
| `HELIUS_RPC_URL` | Optimus | Solana RPC |
| `NEXT_PUBLIC_SUPABASE_URL` | both | DB endpoint |
| `GROQ_API_KEY` / `OPENAI_API_KEY` | Optimus | chat models |
| `OLLAMA_BASE_URL` | Optimus | local model |
| `SITE_PIN` | both | login PIN (must match) |
| `TRADING_HOST_API_BASE` | Vercel only | `https://ops.knightrader.space` (so Vercel knows where Optimus lives) |

---

## How to read the chat panel

Every message you send goes:

```
You type  ──▶  ops-console UI
          ──▶  /api/agent/teo/* (Next.js route, server-side)
          ──▶  agent-gateway :4400
          ──▶  System Agent  (host commands, diagnostics)
              OR
              Project Agent  (repo-aware code work)
              OR
              Tool          (KNIGHT1 trade, KNIGHT2 quote, Supabase read, etc.)
          ──▶  reply travels back the same wire
```

If chat fails, check in this order:

1. Is `https://ops.knightrader.space` returning `200`? → Cloudflare/tunnel/ops-console
2. Is gateway `:4400` up on Optimus? → `Get-NetTCPConnection -LocalPort 4400`
3. Did the model API key expire? → check `/api/health`
4. PIN mismatch between you and the site? → re-login

---

## What is **NOT** here (intentionally)

- Vercel never holds keys
- Browser never holds keys
- Phantom / Solflare adapters: not used (this is a server-signed bot, not a wallet site)
- "Connect wallet" button: not needed — wallets are configured server-side once
- "Mirror" / "remote origin" / "second URL" jargon: gone. There is one site.

---

## When in doubt

Optimus signs. KNIGHT1 trades. KNIGHT2 watches. Vercel mirrors. You drive.
