# 12 Agent Governance

## Philosophy

Agents are tools, not authorities. They extend the operator's capability but never replace the operator's judgment on irreversible decisions.

## Agent Classes

| Class | Scope | Can Read | Can Write | Can Execute |
|-------|-------|----------|-----------|-------------|
| Code Agent | Codebase changes | All source files | Source files (PR review) | Build, test, lint |
| Ops Agent | System operations | Logs, metrics, health | Incident log, agent context | Restart services, clear caches |
| Research Agent | Market analysis | Trade journal, OODA cycles, memories | Agent memories (INFERRED only) | Nothing |
| Risk Review Agent | Trade oversight | All tables | Approval decisions | Pause/resume trading |
| Incident Review Agent | Post-mortem | All tables + git history | Incident reports | Nothing |

## Permission Matrix

### Actions That Agents Can Do Freely

- Read any log, metric, or historical data
- Write to `agent_memories` (INFERRED tier only, auto-expires)
- Write to `agent_context` (own session only)
- Propose rule changes (logged as suggestions, not applied)
- Generate analysis reports
- Answer operator questions

### Actions That Require Operator Confirmation

- Modify strategy rules (add, enable, change thresholds)
- Add tokens to watchlist
- Change execution mode
- Modify bot settings
- Promote memory tiers (INFERRED → LEARNED)

## Approval Boundaries

Human approval required for:

| Action | Risk Level | Why |
|--------|-----------|-----|
| New auto-tradable tokens | HIGH | Expanding attack surface |
| Wider slippage tolerance | HIGH | Increased loss potential |
| Schema deletions/migrations | CRITICAL | Irreversible data loss |
| Production wallet changes | CRITICAL | Key management |
| Deployment of hot-path changes | HIGH | Could affect live trading |
| Kill switch deactivation | HIGH | Re-enabling risk exposure |
| Daily loss limit increase | HIGH | Expanding loss envelope |
| Max trade size increase | MEDIUM | Larger individual exposure |
| Cooldown reduction | MEDIUM | Faster trade frequency |

## Deny-First Permission Engine

All agent actions are evaluated against the `permission_policies` table:

```
1. Agent requests action (e.g., "modify_rule", "rule:uuid-123")
2. System matches request against policies (highest priority wins)
3. Default policy: DENY everything (priority 0)
4. Specific allow policies override default deny (priority 10-100)
5. Escalation policies force human approval (priority 30)
6. Operator override bypasses all policies (priority 100)
7. Every decision logged to permission_audit
```

## Agent Communication Protocol

When agents interact with the operator:

1. **Identify**: State class and capability boundaries
2. **Context**: Explain what data was analyzed
3. **Finding**: Present factual findings with confidence levels
4. **Recommendation**: Suggest actions (never demand)
5. **Risk**: State what could go wrong
6. **Approval**: Wait for explicit operator approval before acting

### Example Agent Message

```
[Research Agent] Analyzed 30-day trade journal for SOL.

Finding: Rule "price_drop_5pct" has 72% win rate (18/25 trades),
avg P&L +1.3%, avg hold 340s. Confidence: HIGH (based on LEARNED data).

Recommendation: Consider tightening threshold from -5% to -4%
to capture more opportunities.

Risk: Tighter threshold may increase false positives by ~20%.
More trades = more fees + more exposure.

Action required: Modify rule threshold. Awaiting operator approval.
```

## Forbidden Agent Behaviors

Agents must NEVER:

- Execute trades without rule authorization
- Modify their own permission boundaries
- Access or reference private keys
- Communicate with external services (except configured LLM providers)
- Create new agent classes or elevate their own class
- Bypass rate limits or cooldowns
- Present INFERRED knowledge as KNOWN
- Make promises about future market behavior
- Hide errors or failed operations from the operator
