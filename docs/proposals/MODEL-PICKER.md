# PROPOSAL · Model Picker v2 (one-click-per-provider)

> **Status:** Design · not yet implemented
> **Owner:** Rail 0.D (merges Chat Model Picker Cleanup + AI Provider Failover)
> **Target surfaces:** `AgentChat.tsx` header · Settings → AI Providers · `/agent` chat URL
> **Dependencies:** `lib/alerts/push.ts` (reuses provider-dispatch pattern); server-side env writer from Rail 0.B

---

## 1. Operator ask (verbatim intent)

> "I shouldn't have 10,000 things on a list. I should have a click, a
> little click button, and it picks Groq or this or that, and then I add
> an API key. And it automatically clicks in, locks in, wires itself when
> I do so, and we have an open line."

Translation:

- **Simple.** One tile per provider. Not a dropdown of models.
- **Inline key entry.** Paste-and-save on the tile itself. No "go to Settings" trip.
- **Auto-wire.** The moment a valid key is accepted, the provider is ready to serve.
- **Visible active line.** The operator always sees *which provider is answering right now*.
- **Failover behind the scenes.** If the active provider 429s, the next available one takes over without the operator re-clicking anything — but the banner shows "switched to X (reason: rate-limit)".

---

## 2. Provider catalog (first cut)

One tile each. Tile state = `disabled | needs-key | ready | active | throttled | error`.

| Provider | Kind | Key env | Default model | Rate class | Cost |
|----------|------|---------|---------------|------------|------|
| Groq | cloud | `GROQ_API_KEY` | `llama-3.3-70b-versatile` | free · 100k TPD | $0 |
| GitHub Models | cloud | `GITHUB_TOKEN` | `gpt-4o-mini` | free · 15 RPM | $0 |
| OpenAI | cloud | `OPENAI_API_KEY` | `gpt-4.1-mini` | paid | $ |
| Anthropic | cloud | `ANTHROPIC_API_KEY` | `claude-3-5-sonnet-latest` | paid | $$ |
| xAI (Grok) | cloud | `XAI_API_KEY` | `grok-2-latest` | paid | $ |
| Perplexity | cloud | `PERPLEXITY_API_KEY` | `sonar-small-online` | paid | $ |
| Ollama (TEO) | local | `OLLAMA_BASE_URL` | `qwen2.5:14b` | unlimited · CPU-bound | $0 |

New providers can be added without a code change — just a row in a JSON
catalog file the UI reads.

---

## 3. UI — the tile

```
┌─────────────────────────────────────────┐
│  ▉ GROQ                        [ACTIVE] │  ← top row: name · state badge
│  llama-3.3-70b-versatile                │  ← model
│  ─────────────────────────────────────  │
│  ● wired · free · 100k TPD              │  ← status line
│  [ key ••••••••••••  ] [test] [unset]   │  ← key field (collapsed when wired)
│                                         │
│  [  set active  ]  [  remove  ]         │  ← actions
└─────────────────────────────────────────┘
```

### States

| State | Visual | Behavior |
|-------|--------|----------|
| **disabled** | grey, dotted border | no key set · [set key] button only |
| **needs-key** | grey, amber border | field expanded, waiting for input |
| **ready** | blue border | key validated · not currently serving |
| **active** | green border, pulse dot | serving prompts · appears as "Talking to: X" banner |
| **throttled** | amber border, countdown | hit rate limit; auto-re-tries after window |
| **error** | red border | last response failed · click to see reason · next failover attempt |

### Interactions

1. **Click tile** → collapse/expand key area.
2. **Paste key → [test]** → `POST /api/agent/providers/test` with `{provider, key}`; returns `{ok, model, latency_ms}`. On success, green check; on fail, red message.
3. **Save** → `POST /api/agent/providers/save` (requires `requireAuth`) → writes to TEO's `.env.local` via the Wallet-Setup-UI shared writer (Rail 0.B) → hot-reloads agent-gateway.
4. **Set active** → `PUT /api/agent/chat` body `{provider}` → agent-gateway records it as head of the failover ladder.
5. **Remove** → clears the key, sets tile back to `disabled`.

---

## 4. Failover ladder

The operator picks one **active** tile. Behind the scenes the gateway
maintains an **ordered ladder**:

```
[active]  →  [other ready tiles, stable order]  →  [ollama if available]
```

### Algorithm (agent-gateway)

```ts
for (const provider of ladder()) {
  if (provider.cooldown_until && now() < provider.cooldown_until) continue
  try {
    const res = await provider.chat(prompt, opts)
    recordSuccess(provider)
    return res
  } catch (err) {
    const cooldown = classifyFailure(err)   // 429 → 60s, 401 → ∞, timeout → 10s, 5xx → 30s
    scheduleCooldown(provider, cooldown)
    emitBanner(`switched from ${provider.name} → next (${reason(err)})`)
    // fall through to next provider
  }
}
throw new AllProvidersDown()
```

**Rules:**

- The **active** provider always tries first unless it's in cooldown.
- 401/403 errors put the provider into indefinite cooldown and mark it **error** until the operator updates the key.
- 429 errors trigger short backoff (default 60s, extracted from `Retry-After` when present).
- Timeout / 5xx use a short jitter (10–30s).
- If every provider is down, respond with `{error: "all providers unavailable"}` and surface a top-level UI banner. Trading never blocks on AI — the hot path is AI-free by design.

### Persistence

Failover state is *not* persisted. It's ephemeral in-memory on the agent-gateway and resets on restart. This keeps cold starts honest ("try everything again").

**Active provider** IS persisted — in `bot_settings` (Supabase) keyed as `ai.active_provider`. Survives restart.

### Logging

Every failover event writes a row to `agent_context` with:
- `context_type: 'ai_failover'`
- `data: { from, to, reason, latency_ms, attempt_ts }`

The operator can open a "Provider history" drawer to see when and why switches happened.

---

## 5. Server-side pieces

### New routes

| Route | Method | Auth | Purpose |
|-------|--------|------|---------|
| `/api/agent/providers` | GET | none | List tiles · { provider, state, model, has_key, is_active, last_error } |
| `/api/agent/providers/test` | POST | `requireAuth` | `{provider, key}` → validate against provider's cheapest probe call |
| `/api/agent/providers/save` | POST | `requireAuth` | Persist key to `.env.local` on TEO · hot-reload gateway |
| `/api/agent/providers/remove` | POST | `requireAuth` | Clear key · clear `active` if this was it |
| `/api/agent/chat` (PUT) | PUT | `requireAuth` *(fix pending from Rail 1.1)* | Set active provider |

### Shared env writer

The same server-side module used by the Wallet Setup UI (Rail 0.B) also
writes provider keys. A single serializer keeps `.env.local` stable:

```
# AI providers (written by UI on 2026-04-21T09:12:44-04:00)
GROQ_API_KEY="gsk_..."
GROQ_MODEL="llama-3.3-70b-versatile"
...
```

The writer preserves comments and unrelated variables via a line-oriented
parser, not a blind overwrite.

### Hot-reload

After a save:
1. New values are pushed into `process.env` for the current Node process.
2. A signal is sent to the agent-gateway to rebuild its provider registry.
3. No pnpm restart required. If a deep restart is ever needed (e.g.,
   changing `AGENT_GATEWAY_KEY` itself), the UI offers a one-click
   "Restart gateway" action gated by PIN re-entry.

---

## 6. Security

- **Keys never sent to the browser.** The UI only sends `{provider, key}` on save; it receives `{has_key: true}` back. The actual key stays server-side.
- `requireAuth()` gates every mutation.
- `assertCanSign()` is *not* required here — saving an AI key is not a signing action — but the route refuses to run on Vercel (Vercel is read-only mirror).
- Keys are masked in the tile display (`••••••••••••abcd` — last 4 chars only).
- Provider test calls use each provider's *cheapest* probe (e.g., 1-token completion) to avoid burning quota.

---

## 7. Migration plan

1. Implement provider-catalog JSON (`apps/ops-console/lib/ai/providers.ts`).
2. Refactor `AgentChat.tsx` model selector → tile grid (4-wide on desktop, 2-wide on tablet, 1-wide on phone).
3. Add the five routes above.
4. Implement failover loop in `services/agent-gateway/src/router.ts`.
5. Add "Provider history" drawer in Settings → AI.
6. Remove the old provider dropdown and the scattered model dropdowns.

---

## 8. Success criteria

The design is done when:
- [ ] The operator can add a new provider key and be serving prompts in **≤ 3 clicks** (tile → paste → save).
- [ ] When Groq 429s, the UI shows "switched to GitHub" and the reply still lands.
- [ ] Keys are never visible in any response payload, log line, or network trace.
- [ ] `docs/MASTER-CONFIG.md` §3 "AI providers" tile reflects actual state (ready/active/error) after refresh.
- [ ] All providers are reachable via `/agent` chat URL, not only the main UI.

---

## 9. Open questions (for operator)

1. **Model choice per provider.** Do you want one model per provider (simple) or a nested "model picker" inside the tile (flexible)? Recommendation: **one default model per provider, changeable via a small "model" link in the tile**.
2. **Latency budget for failover.** Should failover happen silently (no banner unless > 2 failovers in 60s) or always show a banner? Recommendation: **always show a banner** for transparency.
3. **Ollama position in the ladder.** Always last (fallback) or let the operator position it? Recommendation: **always last, but never removed** — it's the offline safety net.

---

## Change log

| Date | What |
|------|------|
| 2026-04-21 | Initial proposal · Rail 0.D design |
