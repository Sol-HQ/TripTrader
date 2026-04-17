# 06 Sender and Landing

## Goal

Maximize landing speed and reliability after the decision is already made.
The sender is the last mile — everything before it (signal, decision, quote) is wasted if the transaction doesn't land.

## Architecture

```
ExecutionIntent
  │
  ├── Jupiter /execute (default)
  │     └── Managed landing: Jupiter's infra competes routers,
  │         rebroadcasts, and monitors for confirmation.
  │         Returns: { signature, slot, swapEvents }
  │
  ├── Helius Sender (advanced)
  │     └── Staked connections via sendSmartTransaction()
  │         Priority fee estimation via getPriorityFeeEstimate()
  │         Lower latency, but no router competition.
  │
  └── Direct RPC (emergency fallback)
        └── sendTransaction() to mainnet RPC
            No landing optimization. High failure rate.
            Only used if Jupiter AND Helius are both down.
```

## Rules

- Use Sender in the live execution path.
- Keep fallback submission logic bounded.
- Track submission time, signature, and observed landing.
- Never allow infinite rebroadcast loops.
- Maximum 2 retries per intent.
- Exponential backoff: 1s, 3s between retries.
- Never retry with the same blockhash — always re-fetch.
- `skipPreflight: true` is standard for Solana DEX trades (simulation can stale-read).

## Priority Fee Strategy

| Urgency | Priority Fee | When |
|---------|-------------|------|
| Normal | Median from `getPriorityFeeEstimate` | Standard rule trigger |
| High | 75th percentile | Stop-loss or kill switch exit |
| Emergency | Max fee cap from settings | Liquidation-risk exit |

- Never set unlimited priority fees — always capped by `max_priority_fee_lamports` setting.
- Fee cap is a guardrail, not a target.

## Landing Confirmation

1. Submit transaction → receive signature
2. Poll `getSignatureStatuses` with 2s interval
3. Confirmed within 30 seconds → success
4. Not confirmed after 30s → mark as `uncertain`, alert operator
5. Never assume landing without on-chain confirmation

## Metrics to Track

| Metric | Logged In | Purpose |
|--------|----------|---------|
| `submit_time_ms` | execution_attempts | Time from sign to submit call |
| `confirm_time_ms` | execution_attempts | Time from submit to confirmed status |
| `retry_count` | execution_attempts | How many retries needed |
| `landing_slot` | execution_attempts | Which slot the tx landed in |
| `priority_fee` | trade_journal.metadata | What priority fee was used |

## Optional Lane

A Jito path may be added later for advanced submission strategies (bundle tips, MEV protection).
