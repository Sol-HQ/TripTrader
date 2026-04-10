# Review hot path changes

Review changes touching ingest, candle, rule, or execution code.

Checklist:
- Any new network calls in the hot path?
- Any LLM calls in the hot path?
- Any blocking database writes in the hot path?
- Any removed risk checks?
- Any hidden retry loops?
- Any UI coupling to execution logic?
