# Solana Trading Agent Stack

A VS Code-ready repository scaffold for a **real-time Solana trading assistant and optional execution bot** using:

- VS Code + GitHub Copilot
- Vercel
- Supabase
- Helius
- Jupiter
- Metaplex
- Solana web3.js
- Optional Jito path

## Purpose

This repository is designed as a **modern, non-legacy** architecture for:

- Live Solana market intake
- Local 1-second candle construction
- Deterministic trigger/rule evaluation
- Jupiter route building only at execution time
- Fast transaction landing with Sender
- Supabase-backed state, replay, alerts, and AI-assisted operations
- Vercel-hosted operator console and AI workflows

## Core design rules

1. **Do not use Jupiter as the live signal source.**
2. **Do not use screen OCR for the hot path.**
3. **Do not put AI inside the latency-critical execution loop.**
4. **Do use Helius streams for signal intake.**
5. **Do build 1-second candles locally.**
6. **Do use Jupiter only for route/build/execute.**
7. **Do use Sender for fast landing.**
8. **Do use Supabase for durable state, queues, and replay.**
9. **Do use Vercel for the operator console, approvals, and AI ops.**
10. **Do keep bot wallets tightly constrained with risk limits.**

## Repository map

- `.github/copilot-instructions.md` — repo-wide Copilot rules
- `.github/prompts/` — reusable prompt files for common engineering tasks
- `AGENTS.md` — human/agent operating contract
- `skills.md` and `agentskills.md` — index files for internal skill docs
- `docs/skills/` — detailed domain knowledge by subsystem
- `docs/runbooks/` — setup, go-live, and incident procedures
- `docs/architecture/` — diagrams, boundaries, and latency budget
- `docs/llm/` — AI assistant and prompt scaffolding
- `apps/ops-console/` — Vercel operator console skeleton
- `services/` — ingest, market engine, and execution engine skeletons
- `packages/shared-types/` — shared TypeScript contracts
- `supabase/` — schema, queues, and project notes
- `scripts/` — local dev helpers

## Intended delivery phases

### Phase 1
- Signal intake
- 1-second candles
- Alert-only mode
- Replay and observability

### Phase 2
- Paper execution
- Jupiter route timing
- Sender integration tests

### Phase 3
- Tiny live sells on liquid tokens only
- Strict limits and circuit breakers

### Phase 4
- Controlled auto-buys with allowlists and staged entries

## Critical note

This scaffold is **complete as a planning and repository-structure package**, not a fully implemented production trading bot. It is built to drop into VS Code so implementation can proceed in a disciplined way.
