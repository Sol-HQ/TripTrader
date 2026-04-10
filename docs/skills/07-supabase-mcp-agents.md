# 07 Supabase MCP and Agents

## Purpose
Supabase stores durable bot state and exposes a controlled surface for internal assistants.

## Recommended use
- watchlists
- strategy configs
- event logs
- replay datasets
- alerts
- operator notes
- incident records

## Agent policy
- Agents should access Supabase through MCP-aware tool boundaries where possible.
- Agents may read logs and propose actions.
- Agents may not directly relax risk limits without approval.
