# Add Jupiter execution path

Task: implement or change Jupiter order/build/execute logic.

Requirements:
- Keep Jupiter out of the live-signal path.
- Preserve slippage caps, notional caps, and token allowlists.
- Separate order creation, signing, and sending into distinct functions.
- Add structured error handling and retry boundaries.
- Update `docs/skills/05-jupiter-execution.md` and `docs/skills/06-sender-and-landing.md`.
