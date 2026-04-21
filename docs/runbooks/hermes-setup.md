# Hermes Trading-Guru Setup

Pre-wired plumbing for the trading-guru agent (`POST /api/guru`). The
route, auth, rate limit, timeout slot, and beat-start context packet
are already in place; this runbook walks the operator through turning
the agent live.

See also:

- [`docs/research/AGENT-LIVENESS-AND-HERMES-2026-04-21.md`](../research/AGENT-LIVENESS-AND-HERMES-2026-04-21.md) — why Hermes, which tier it fits, memory architecture plan.
- [`services/agent-gateway/src/agents/trading-guru.ts`](../../services/agent-gateway/src/agents/trading-guru.ts) — the scaffold itself.
- [`services/agent-gateway/src/context-packet.ts`](../../services/agent-gateway/src/context-packet.ts) — the heartbeat context packet the guru shares with the project agent.

## 1. Pull the model

On TEO (Windows, Ollama installed):

```powershell
# Hermes 3 — Llama 3.1 8B base, strong tool calling, fits on CPU.
ollama pull hermes3:8b

# Optional: pull a quantized variant for lower RAM.
# ollama pull hermes3:8b-q4_K_M
```

Verify:

```powershell
ollama list | Select-String hermes3
```

## 2. Warm it into memory

The gateway has `POST /api/warm` for this, but the current handler only
warms `SYSTEM_MODEL`. Until that warms both, pre-warm the guru manually:

```powershell
Invoke-RestMethod -Method Post -Uri http://127.0.0.1:11434/api/generate `
  -ContentType 'application/json' `
  -Body (@{
      model       = 'hermes3:8b'
      prompt      = 'Hello'
      stream      = $false
      options     = @{ num_predict = 1 }
      keep_alive  = '60m'
    } | ConvertTo-Json)
```

The first call is the slow one (loads weights). Subsequent calls from
`/api/guru` will hit a warm model.

## 3. Configure the gateway

Edit `services/agent-gateway/.env` and add:

```env
# Required — tells the gateway which Ollama tag to use for the guru.
TRADING_GURU_MODEL=hermes3:8b

# Optional — raise if you see 504s on first deep-analysis requests.
# Default: 240000 (4 min) on Ollama, 120000 (2 min) on Groq.
TRADING_GURU_TIMEOUT_MS=240000

# REQUIRED — kill-switch. Until this is '1' the /api/guru route returns
# status: 'stub' without spending inference. Flip to '1' when you're
# ready to take the agent live.
TRADING_GURU_ENABLED=1
```

Restart the gateway. The banner should now list `/api/guru` and the
startup logs should include:

```
[inference] Guru model: hermes3:8b
[inference] Timeout: 180s (guru: 240s)
```

## 4. Smoke test

```powershell
$key = (Get-Content services/agent-gateway/.env | Select-String '^AGENT_GATEWAY_KEY=').Line -replace '^AGENT_GATEWAY_KEY=',''

Invoke-RestMethod -Method Post -Uri http://127.0.0.1:4400/api/guru `
  -Headers @{ Authorization = "Bearer $key" } `
  -ContentType 'application/json' `
  -Body (@{ message = 'What should I be watching on SOL right now?'; history = @() } | ConvertTo-Json)
```

Expected shapes:

```jsonc
// Not yet enabled:
{ "status": "stub", "model": "hermes3:8b", "content": "Trading-guru scaffold ready..." }

// Misconfigured (no model):
{ "status": "unconfigured", "content": "Trading-guru is not configured..." }

// Live:
{ "status": "live", "model": "hermes3:8b", "content": "<the answer>" }
```

## 5. What's still TODO before production use

- **Tool schema.** The guru needs `get_prices`, `get_positions`,
  `get_rules`, `read_candles`. Wire these into
  `services/agent-gateway/src/agents/trading-guru.ts` by mirroring the
  project agent's TOOLS array.
- **Decision journal.** Every guru response that includes a
  recommendation must also insert a row into `agent_context` with
  `context_type='decision'`. Schema already exists (migration `002`).
- **Mode separation.** `OBSERVE` mode calls `/api/guru` for commentary.
  `AUTOPILOT` mode should never call the guru — that path is mechanical
  only. This is enforced at the call-site, not inside the guru.
- **Risk budget injection.** The beat-start packet currently carries
  project state. Extend it (or pass a second packet) carrying the
  operator's current risk limits from `bot_settings` so the guru can
  honor them inline.

## Troubleshooting

**504 from `/api/guru` on first call**  
The model is cold. Hit `/api/warm` first (or the manual curl in §2).

**`status: "unconfigured"` even after setting `TRADING_GURU_MODEL`**  
You're on the Groq path (Ollama wasn't up on startup). Restart Ollama,
then restart the gateway. The `[inference] Provider: …` line in the
gateway logs tells you which path you're on.

**Guru answers are bland / generic**  
The beat-start context packet may be empty. Confirm `HANDOFF.md`,
`HEADLESS-IDENTITY.md`, and `CURSOR-AGENT.md` exist under `PROJECT_ROOT`
on TEO. See the `[project-agent] Beat-start:` log line — if that prints
a character count, the packet is being sent.
