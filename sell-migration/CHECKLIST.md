# Pre-Launch Checklist

Tick each box before going live.

## GitHub

- [ ] Code pushed to Sol-HQ/TripTrader
- [ ] No `.env` files in the repo (check with `git ls-files | grep -i '\.env'`)
- [ ] No hardcoded API keys in source
- [ ] `.gitignore` covers `.env`, `.env.local`, `node_modules`, `.next`

## Supabase

- [ ] Project created
- [ ] `supabase-full-schema.sql` executed successfully
- [ ] Tables visible: watchlists, strategy_rules, market_events, candles_1s, execution_attempts, incident_log, agent_conversations, agent_memories, agent_context, bot_settings, positions, agent_tasks
- [ ] RLS enabled on: bot_settings, positions, agent_tasks
- [ ] Copied: Project URL, anon key, service_role key

## Headless Machine

- [ ] Repo cloned and `pnpm install` completed
- [ ] `services/agent-gateway/.env` configured (key, Groq, PROJECT_ROOT)
- [ ] `services/trading-bot/.env` configured (Supabase, Helius)
- [ ] Gateway starts: `http://localhost:4400/api/health` returns OK
- [ ] Gateway reachable from outside (tunnel or public IP)
- [ ] CORS_ORIGIN set to Vercel deployment URL

## Vercel

- [ ] Project imported from Sol-HQ/TripTrader
- [ ] Root Directory set to `apps/ops-console`
- [ ] All env vars from `vercel-env-vars.txt` added
- [ ] Build succeeds (green deployment)
- [ ] UI loads at Vercel URL

## Live Tests

- [ ] UI displays without errors
- [ ] Agent Chat: headless URL + key entered in settings
- [ ] Agent Chat: send test message → get project-aware answer
- [ ] Built-in AI chat: send message → get response via Groq
- [ ] Supabase: watchlists/rules pages load data
- [ ] No CORS errors in browser console (F12 → Console)
- [ ] No "connection refused" errors
