# agentskills.md

This repository uses **project-local agent skills** rather than assuming one universal standard across tools.

## Skill loading order
1. Read `.github/copilot-instructions.md`
2. Read `AGENTS.md`
3. Read `skills.md`
4. Read the specific skill file(s) required for the task
5. Read relevant runbooks before changing live paths

## Agent policy
- Use the smallest relevant skill set first.
- Prefer architecture docs before code edits.
- Prefer replay and risk docs before execution-path edits.
- Require operator approval for risk, wallet, schema, and deployment changes.
