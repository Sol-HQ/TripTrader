# Add Supabase migration

Task: create a safe migration.

Requirements:
- Include idempotent or clearly bounded SQL.
- Document rollback strategy.
- Do not delete historical trade/replay data without explicit approval.
- Update `docs/skills/07-supabase-mcp-agents.md` and `docs/architecture/service-boundaries.md` if schema affects services.
