# Research — Agent Liveness Patterns + Hermes for Trading Guru

**Date:** 2026-04-21
**Author:** Cursor Opus 4.7
**Status:** research / advisory (no code changes)
**Trigger:** operator asked "is there like a refresher for him, to keep
him actively conscious, so he doesn't fall asleep" — and "look into
Hermes for now and later."

This doc answers two linked questions:

1. **How do we keep a long-running agent "awake"?** What are the 2026-era
   best practices for preventing drift, stale context, and identity loss
   in agents that run for days or weeks across many turns?
2. **Is Hermes the right model for our trading guru?** What are the
   current (April 2026) Hermes releases, what hardware do they need, and
   where does each fit in our stack — system agent, project agent, or the
   as-yet-unbuilt trading-knowledge model?

---

## 1. The "agent falling asleep" problem

LLM-backed agents don't sleep. They lose three different things, each with
a different fix:

| Loss mode | What breaks | Signal you see |
|-----------|-------------|----------------|
| **Stale context** | Agent repeats itself, forgets recent state, answers based on outdated info. | "Didn't we just fix that?" |
| **Semantic drift** | Outputs slowly shift tone/format/quality mid-session. | Harder to spot; quality decays. |
| **Identity fragmentation** | Agent forgets its role / constraints / persona. | Starts ignoring SOUL.md or system prompt. |

### 1.1 The heartbeat pattern (Paperclip / MindStudio)

**Core idea:** don't keep one agent alive indefinitely; wake it on a
schedule for short, self-contained **beats**. Each beat:

1. Starts a fresh session.
2. Receives a **context packet** compiled from external storage
   (current state, open tasks, recent events, agent config).
3. Performs its task.
4. Writes results back to persistent storage.
5. Terminates.

**Why it works.** Fresh session = no context-window pollution. Failures
isolate to one beat. Compute cost is predictable. Anthropic, Google, and
Manus all published versions of this pattern in 2025.

### 1.2 Context engineering — "clean desk" policy

- **Compiled views.** Never dump full history into the prompt. Build a
  minimal *context packet* at beat-start.
- **Write-manage-read loop** for memory. Periodically summarize interaction
  history into structured records; prune noise but retain anchors.
- **Reference grounding.** Mark high-trust anchors (system policies,
  operator-verified records) so the agent cannot *normalize* away from
  them under drift.

### 1.3 Anti-drift techniques

- **Adaptive behavioral anchoring** — inject few-shot baseline exemplars
  into the prompt; increase exemplar count if a drift metric rises.
- **Drift-aware routing** — in multi-agent systems, track an *Agent
  Stability Index*; if it drops, reset the agent from its baseline prompt.
- **Versioned memory** — timestamps on long-term memories help the agent
  resolve contradictions between stale and new facts.

### 1.4 Memory architecture (three tiers)

| Tier | Role | Our repo equivalent |
|------|------|---------------------|
| **Working memory** | Current context window (ephemeral). | Per-turn chat history. |
| **Semantic memory** | Curated distilled knowledge. | `MEMORY.md`, Supabase `agent_memory` tiers (hot/warm/cold from migration 013). |
| **Procedural memory** | Rules, skills, behaviors. | `AGENTS.md`, `SOUL.md`, `CURSOR-AGENT.md`, `CURSOR-MANTRA.md`. |

### 1.5 Liveness & observability

- **Decision traces** at commit time (we already have `CURSOR-AGENT.md`
  append-only logs — this is the right instinct).
- **Step-level inspection**: given step 47, what context did the agent
  actually receive? Our trade_journal + agent_context logs support this;
  the UI doesn't yet surface it.

---

## 2. What this means for *our* three agents

We have three agent roles. Each has a different liveness profile.

### 2.1 System Agent (OS-level, TEO)

**Current state.** Runs behind `services/agent-gateway/api/system`;
Ollama (Qwen 2.5 7B fallback) or Groq. Per-call, short-lived. No
persistent session.

**Liveness risk:** **LOW.** Each `/api/system` call is already a beat.
Memory across beats is the operator's job.

**Recommendation:**
- Pin the system prompt (already done in `agents/system-agent.ts`).
- Nothing else needed for this agent.

### 2.2 Project Agent (codebase-aware, TEO)

**Current state.** Same gateway, `/api/project`. Today it's also
per-call. No persistent session. Operator reloads context by pasting
`HANDOFF.md` chunks into the UI.

**Liveness risk:** **MEDIUM.** The value of this agent grows the longer
it holds repo context, which is exactly where drift lives.

**Recommendation — "consciousness refresher":**
1. **Beat-start context packet.** On the first turn of every new
   conversation, auto-prepend:
   - `HANDOFF.md` "Current State" header (top 30 lines)
   - `CURSOR-MANTRA.md` (one page)
   - The last 5 entries of `CURSOR-AGENT.md`
   - Any open rails from `BUILD-HISTORY.md` section head
   That builds the *context packet* mechanically.
2. **Session TTL.** If a conversation has been idle > 30 min, start a new
   beat (new context packet) rather than reusing the old context window.
3. **Periodic re-anchor.** Every 20 turns, re-inject a short "who you are"
   block (pulled from `SOUL.md` / `CURSOR-MANTRA.md`).
4. **Decision trace hook.** Append every non-trivial project-agent action
   to a journal row (reuse `agent_context` from migration 010) so we can
   reconstruct what happened at step N.

Items 1–3 are ~50 lines of code inside the `/api/agent/chat` server route
and the `projectChat()` function in `services/agent-gateway/src/agents/
project-agent.ts`. Item 4 needs a small supabase write in the chat handler.

None of this requires a new LLM. It's pure context engineering.

### 2.3 Trading-Guru Agent (NEW — not built yet)

**Current state.** Does not exist. The trading-bot
(`services/trading-bot/src/`) evaluates rules deterministically;
`app/components/AgentChat.tsx` exposes a chat agent but has no
trading-specific knowledge model.

**Liveness risk:** **HIGH.** When we build this, it will run during live
market hours, read positions, and propose actions. This is exactly the
scenario heartbeat + tiered-memory + anti-drift was designed for.

**Design sketch:**

```
              ┌──────────────────────┐
              │  Master clock beat   │ ── every 60s (or on alert wake)
              └──────────┬───────────┘
                         │
            ┌────────────▼────────────┐
            │  Build context packet   │
            │  - current positions    │ (supabase: positions)
            │  - open rules           │ (supabase: rules)
            │  - watchlist prices     │ (price-poller)
            │  - last 10 trades       │ (trade_journal)
            │  - strategy policy      │ (SOUL.md excerpt)
            └────────────┬────────────┘
                         │
              ┌──────────▼──────────┐
              │   Trading-guru LLM  │ ──┐
              │   (Hermes-3 8B?)    │   │ proposal
              └──────────┬──────────┘   │
                         │               │
              ┌──────────▼──────────┐   │
              │ Rule engine gating  │◄──┘
              │ + signing guard     │
              └─────────────────────┘
```

Key property: each beat is stateless. The only "memory" the model sees
is the context packet. Drift is impossible because the prompt is
regenerated every minute from ground truth.

---

## 3. Hermes — what's current as of April 2026

Nous Research has two product lines now:

### 3.1 Hermes 4 (August 2025)

- **Base:** fine-tune of Llama 3.1 405B and Llama 3.1 70B.
- **Core feature:** *Hybrid Reasoning Mode* — toggle fast responses vs
  deep chain-of-thought using `<think>` tags.
- **Function calling:** native XML-style `<tool_call>` / `<tool_response>`
  format. Structured JSON output is first-class.
- **Hardware:** 70B and 405B are cloud-only for us. CPU-only on a Ryzen 3
  2200G with 32 GB RAM is not practical. Available via OpenRouter, Nebius
  (FP8), and other hosts.

### 3.2 Hermes 3 (August 2024, still the best local option)

- **Sizes:** 405B, 70B, **8B** (Llama 3.1 base).
- **Tool calling:** the 8B model specifically was trained with Hermes's
  XML tool-call format and structured output from day one. Competitive
  with Llama-3.1-Instruct at the same size.
- **Availability:** Ollama pulls `hermes-3-llama-3.1-8b` out of the box.
- **Hardware:** 8B Q4_K_M fits in ~5 GB. Runs on CPU with 32 GB RAM.

### 3.3 Hermes Agent v0.10 (February 2026)

Different product: a runtime/agent framework built *on top of* Hermes.

- **Cognitive depth:** a three-layer persistent memory
  (Prompt / Episodic SQLite FTS5 / Procedural Skills).
- **Self-improvement loop:** peer-reviewed 40% speedup on repeat tasks.
- **MCP-native:** talks Model Context Protocol out of the box —
  directly compatible with the same ecosystem Cursor / Claude / our
  Supabase MCP already use.
- **Relevance for us:** the memory-tier design maps cleanly onto our
  migration-013 `agent_memory` hot/warm/cold schema. Either we adopt
  Hermes Agent wholesale, or we borrow their memory-tier patterns
  into our existing trading-bot scaffold.

### 3.4 Fit matrix for *our* stack

| Role | Best fit today | Why |
|------|----------------|-----|
| System agent (TEO) | **Qwen 2.5 7B (current)** | Already works, no reason to rotate. |
| Project agent (TEO) | **Qwen 2.5 7B + Groq failover (current)** | Context engineering (Section 2.2) matters more than the model. |
| Trading-guru (new) | **Hermes 3 8B** local + **Hermes 4 70B** via OpenRouter for deep reasoning on big decisions | 8B for every minute-beat; 70B for pre-trade second-opinion when the signal is large. |
| Agent runtime | **Study Hermes Agent v0.10 memory tiers; don't adopt wholesale yet** | We already have Supabase `agent_memory` tiers from migration 013. Borrow their compaction rules; keep our storage. |

### 3.5 Alternatives considered

- **Llama 3.3 70B** — strong general reasoning, but the Hermes tune is
  better at tool-call XML parsing for the exact shape we already use on
  `/api/agent/chat`.
- **Qwen 2.5 7B / 14B** — what we run today for system+project. Fine for
  OS / codebase work. Thin on financial reasoning vs Hermes 3 8B.
- **DeepSeek-V3 / R1** — very strong reasoning, much larger footprint,
  not viable locally on CPU for our headless unit.

---

## 4. Recommendation (minimal, low-risk)

1. **Project agent refresher** — implement the beat-start context packet
   (Section 2.2, items 1 and 3). ~50 lines, zero new deps. Start here;
   it's free and makes today's agents measurably less forgetful.
2. **Trading-guru scaffold** — when we begin Rail 12/13, wire Hermes 3 8B
   on Ollama as the guru model. Use `api.openrouter.ai` for a Hermes 4 70B
   escalation call on large-size trades.
3. **Don't adopt Hermes Agent v0.10 yet.** Borrow the memory-tier
   compaction pattern into our existing `agent_memory` table. Revisit
   wholesale adoption when we have procedural skills worth storing.
4. **Operational:** add a "session started at …" indicator to the agent
   chat UIs so the operator can see how stale a session is. Pair with the
   30-min TTL recommendation.

None of this blocks current testing. Items 1 and 4 are small enough to
land in a single session when the operator is ready.

---

## 5. Sources

- MindStudio — *The Heartbeat Pattern in Paperclip: How AI Agents Stay Productive 24/7*
- Towards Data Science — *A Practical Guide to Memory for Autonomous LLM Agents*
- F. Smith (Medium, Mar 2026) — *Toward Stable Long-Term Memory in LLMs: Decay, Drift, and Distributed Continuity*
- arXiv 2601.04170 — *Agent Drift: Quantifying Behavioral Degradation in Multi-Agent LLM Systems*
- Nate's Newsletter — *What Manus, Google, and Anthropic Learned on Long-Running AI Agents*
- Nous Research / Hugging Face — Hermes 3 (Llama 3.1 8B / 70B / 405B) model cards
- Artificial Analysis — *Hermes 4 70B: API Provider Performance Benchmarking*
- KuCoin blog — *Hermes Agent vs OpenClaw: Which Open-Source AI Agent Wins in 2026?*
- Ollama — `thewindmom/hermes-3-llama-3.1-8b`
