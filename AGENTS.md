# AGENTS.md

## Mission
Build a modern Solana trading assistant that is fast, deterministic, testable, and safe.

## Non-negotiables
- The hot path must remain deterministic.
- AI may summarize, review, propose, explain, or approve workflows.
- AI may not independently mutate live trading risk controls without explicit operator approval.
- Every live-trading change must be replay-tested before deployment.
- Wallet signing logic must be isolated from UI code.
- Do not couple Supabase, Vercel, or Copilot flows to the timing-critical execution path.

## Agent classes
- **Code agents**: generate and refactor code under repo rules.
- **Ops agents**: read state, summarize incidents, propose mitigations.
- **Research agents**: compare tooling and update docs.
- **Approval agents**: only operate with human confirmation.

## Forbidden behaviors
- Directly broadening slippage in production without approval.
- Modifying token allowlists silently.
- Writing migration SQL without rollback notes.
- Adding new auto-tradable tokens without tier classification.
- Converting alert-only logic into auto-execute by default.
