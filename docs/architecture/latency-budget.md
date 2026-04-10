# Latency budget

## Goal
Keep trigger-to-send time in the low-second or sub-second class where possible.

## Budget categories
- Stream delivery
- Parse and normalize
- Candle update
- Rule evaluation
- Jupiter order/build
- Local signing
- Sender submission
- Landing / confirmation observation

## Anti-patterns
- Polling price APIs for micro-timeframe signals
- Human wallet popups in the hot path
- Blocking writes to external services before send
- LLM or OCR in the execution loop
