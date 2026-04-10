# Add Helius stream parser

Task: add or modify a Helius stream parser safely.

Requirements:
- Keep parsing deterministic.
- Do not guess values that are not present.
- Normalize output into explicit trade/event shapes.
- Add structured logging for parse failures.
- Update `docs/skills/02-helius-streaming.md` if the parser contract changes.
- Add replay fixtures or parser tests.
