# 02 Helius Streaming

## Purpose
Use Helius for real-time Solana event intake.

## Required features
- `transactionSubscribe`
- `accountSubscribe`
- reconnect and backoff strategy
- health metrics and heartbeat detection

## Parser rules
- Never invent trade fields.
- Drop ambiguous events.
- Normalize into one internal event shape.
- Stamp each event with local receipt time and slot if available.
