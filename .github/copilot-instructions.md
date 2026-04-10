# GitHub Copilot Repository Instructions

## Project identity
This repository is a real-time Solana trading assistant / optional execution bot.

## Architectural truth
- Helius provides signal intake.
- Local services construct 1-second candles.
- The rule engine is deterministic.
- Jupiter is used only at trade time.
- Sender is used for low-latency submission.
- Supabase stores durable state, replay data, alerts, and operator state.
- Vercel hosts the operator console and AI-assisted workflows.
- Metaplex is metadata/identity support, not the hot path.

## Code generation rules
- Do not add polling-based price logic as the primary signal source.
- Do not add screen-watching, OCR, or browser scraping to the hot path.
- Do not place LLM calls inside latency-critical trading execution loops.
- Keep execution-path code free of UI dependencies.
- Prefer small, typed modules with explicit inputs and outputs.
- Add structured logs for every state transition.
- Every risk-relevant change must include tests or replay logic.

## Safety rules
- Respect token allowlists and tiering.
- Never expand auto-trading scope silently.
- Never remove circuit breakers unless explicitly asked.
- Never store secrets in committed files.
- Never generate fake fills or pretend to confirm network state.

## Documentation rules
- Update matching files in `docs/skills/`, `docs/runbooks/`, and `docs/architecture/` when behavior changes.
- Keep prompts and skills aligned with implementation.

## Preferred stack
- TypeScript / Node.js
- Solana web3.js
- Helius
- Jupiter
- Supabase
- Vercel
