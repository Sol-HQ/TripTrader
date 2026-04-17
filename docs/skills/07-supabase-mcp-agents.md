# 07 Supabase MCP and Agents

## Purpose

Supabase stores durable bot state and exposes a controlled surface for internal assistants.
It is the single source of truth for configuration, trade history, and agent memory.

## Schema Overview

| Table | Purpose | Write Access |
|-------|---------|-------------|
| `watchlists` | Tokens being monitored | Operator via API |
| `strategy_rules` | Rule definitions + thresholds | Operator via API |
| `bot_settings` | KV store for all config knobs | Operator via API |
| `execution_attempts` | Every trade attempt (success or fail) | Trading bot |
| `positions` | Open and closed positions | Trading bot |
| `incident_log` | Errors, anomalies, incidents | Trading bot, agents |
| `agent_conversations` | Chat history with AI | Ops console |
| `agent_memories` | 3-tier memory (KNOWN/LEARNED/INFERRED) | Agents, system |
| `agent_context` | Session state, reasoning logs | Agents |
| `agent_tasks` | Cross-machine task queue | Any service |
| `ooda_cycles` | OODA phase tracking | Trading bot |
| `trade_journal` | Full trade context + P&L | Trading bot |
| `wallet_snapshots` | Periodic balance captures | Cron, pre/post trade |
| `performance_metrics` | Aggregated rule/token metrics | Daily rollup |
| `permission_audit` | Deny-first permission decisions | System |
| `permission_policies` | Policy rules for deny-first engine | Operator |
| `memory_promotions` | Memory tier change audit trail | System, operator |

## Data Flow

```
Trading Bot ──writes──▶ execution_attempts, positions, ooda_cycles, trade_journal
                        incident_log, agent_memories (KNOWN tier)

Ops Console ──reads───▶ all tables (via anon key + RLS)
            ──writes──▶ watchlists, strategy_rules, bot_settings (via API routes)

Agent Gateway ──reads──▶ all tables (via service_role)
              ──writes─▶ agent_conversations, agent_context, agent_tasks

Cron Jobs ────writes──▶ wallet_snapshots, performance_metrics
            ──deletes─▶ purge_old_data(), purge_old_ooda_cycles()
```

## Agent Policy

- Agents should access Supabase through MCP-aware tool boundaries where possible.
- Agents may read logs and propose actions.
- Agents may not directly relax risk limits without approval.
- Agents write to `agent_memories` with appropriate tier classification.
- KNOWN tier: only written by system after on-chain verification.
- LEARNED tier: written by agents after pattern confirmation.
- INFERRED tier: written by agents freely, auto-expires after 7 days.

## MCP Tool Boundaries

When agents interact with Supabase via MCP tools:

| Tool | Allowed | Denied |
|------|---------|--------|
| `read_table` | Any table | — |
| `insert_row` | agent_memories, agent_context, agent_tasks | watchlists, bot_settings, positions |
| `update_row` | agent_tasks (own tasks only) | strategy_rules, bot_settings |
| `delete_row` | agent_memories (own, INFERRED only) | Everything else |
| `run_rpc` | get_daily_pnl, get_rule_performance, retention_preview | purge_old_data, any DDL |

## Data Retention

| Table | Retention | Policy |
|-------|----------|--------|
| `ooda_cycles` | 30 days | `purge_old_ooda_cycles()` |
| `execution_attempts` | 90 days | `purge_old_data()` |
| `incident_log` | 365 days | `purge_old_data()` |
| `agent_memories` (INFERRED) | 7 days | Auto-expire trigger |
| `agent_memories` (LEARNED) | Indefinite | Manual review |
| `agent_memories` (KNOWN) | Indefinite | Never deleted |
| `permission_audit` (low/medium) | 90 days | `purge_old_permission_audit()` |
| `permission_audit` (high/critical) | Indefinite | Never deleted |
| `trade_journal` | Indefinite | Core audit trail |
| `wallet_snapshots` | 90 days | `purge_old_data()` |

## Security

- Ops console uses **anon key** with RLS policies.
- Trading bot and agent gateway use **service_role key** (server-side only).
- Service role key never exposed to browser.
- All API routes validate PIN auth before any write operation.
- `pg_safeupdate` enabled — prevents unqualified UPDATEs/DELETEs.
