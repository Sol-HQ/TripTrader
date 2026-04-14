# Sell / Migration Kit

Everything a buyer needs to stand up this project under their own accounts.

## Folder Contents

| File | What it does |
|------|-------------|
| `DEPLOY-GUIDE.md` | Step-by-step: GitHub → Supabase → Vercel → headless machine |
| `vercel-env-vars.txt` | Copy-paste env vars for the Vercel dashboard |
| `supabase-full-schema.sql` | Single-file schema — run once in the Supabase SQL editor |
| `agent-gateway-env.txt` | Env template for the headless agent-gateway machine |
| `trading-bot-env.txt` | Env template for the trading-bot service |
| `ops-console-env.txt` | Env template for local dev of the ops-console |
| `github-setup.md` | Repo settings, branch protection, Vercel integration |
| `CHECKLIST.md` | Pre-launch verification checklist |

## Quick start

1. Read `DEPLOY-GUIDE.md` end to end
2. Set up Supabase (run `supabase-full-schema.sql`)
3. Set up Vercel (paste vars from `vercel-env-vars.txt`)
4. Set up the headless machine (paste vars from `agent-gateway-env.txt`)
5. Verify with `CHECKLIST.md`
