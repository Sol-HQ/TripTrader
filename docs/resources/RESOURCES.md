# Resources — KnighTrader / Solana Trading Agent Stack

Every external tool, library, reference, and pattern resource used or evaluated for this project.

---

## ADOPTED — Active in Project

| Resource | What | Where Used | Link |
|----------|------|------------|------|
| Next.js 15 | App framework | `apps/ops-console/` | https://nextjs.org |
| Supabase | Database + realtime | All API routes, agent memory | https://supabase.com |
| Jupiter V2 API | Swap execution + price feeds | `api/trade/execute`, `api/chart/stream` | https://docs.jup.ag |
| OpenAI SDK | Universal AI provider client | `api/agent/chat` (Groq/GitHub/Ollama/OpenAI/xAI/Perplexity/Anthropic) | https://github.com/openai/openai-node |
| Solana web3.js | Wallet ops + transaction signing | `lib/wallet-manager.ts` | https://solana-labs.github.io/solana-web3.js |
| Helius RPC | Solana RPC provider | RPC fallback chain | https://helius.dev |
| pnpm Workspaces | Monorepo package management | Root `pnpm-workspace.yaml` | https://pnpm.io/workspaces |

## MCP SERVERS — Wired in `.vscode/mcp.json`

| Server | Type | What | Tools | Link |
|--------|------|------|-------|------|
| **Supabase** | HTTP | Database queries, schema, RLS | Full Supabase toolset | https://mcp.supabase.com |
| **Helius** | stdio (npx) | Solana RPC + DAS via agents | `get_asset`, `get_assets_by_owner`, `search_assets`, `get_token_accounts`, `get_signatures`, `get_parsed_transactions`, `get_current_tps`, `get_priority_fee_estimate` | https://github.com/AntonyDevs/helius-mcp-server |
| **Jupiter** | stdio (npx) | Swap quote + execution via agents | `get-ultra-order`, `execute-ultra-order` | https://github.com/kukapay/jupiter-mcp |
| **1inch** | HTTP | Multi-chain DeFi data (quotes, portfolio, gas) | Read-only DeFi analytics | https://api.1inch.com/mcp/protocol |
| **Solscan** | stdio (npx) | On-chain analytics, accounts, txs | Block explorer tools | https://github.com/wowinter13/solscan-mcp |

## RECOMMENDED — Evaluated, Ready to Integrate

| Resource | What | Why | Safety | Link |
|----------|------|-----|--------|------|
| **qmd** (Tobi Lütke) | Local hybrid BM25+vector search for markdown | Index `docs/` folder, MCP server for agent queries over knowledge base. MIT license. Best-in-class local search. | SAFE | https://github.com/tobi/qmd |
| **superpowers** (obra) | Agent workflow methodology as composable skills | Brainstorming → spec → plan → subagent-driven-development → TDD. Prevents runaway agents. MIT. 148k stars. | SAFE | https://github.com/obra/superpowers |

## CHERRY-PICK — Selectively Useful

| Resource | What | Useful Patterns | Safety | Link |
|----------|------|----------------|--------|------|
| **everything-claude-code** | Comprehensive agent harness (48 agents, 183 skills) | `strategic-compact` skill, `continuous-learning-v2`, `database-reviewer` agent, token optimization configs. MIT. 152k stars. | SAFE | https://github.com/affaan-m/everything-claude-code |
| **antigravity-awesome-skills** | 1,410+ agentic skills catalog | Browse web catalog, pick 5-10 relevant skills (security-auditor, api-design, debugging-strategies). MIT. | SAFE | https://github.com/sickn33/antigravity-awesome-skills |
| **LightRAG** | Graph-based RAG for document retrieval | Knowledge graph extraction pattern for structured domains. Python-heavy. | SAFE | https://github.com/HKUDS/LightRAG |

## EVALUATED — Not Adopted (and Why)

| Resource | What | Why Skipped | Safety |
|----------|------|-------------|--------|
| **claude-mem** | Persistent memory compression for Claude Code | AGPL license (viral copyleft), $CMEM memecoin attached. We already have working memory. | CAUTION |
| **awesome-claude-plugins** | Top 100 Claude Code plugin index | Reference list only, no actionable code. Good for discovery. | SAFE |
| **Claude-Code-Projects-Index** | Personal project catalog | Empty catalog, no value. | SAFE |
| **consicousness_solved** | Unknown/undocumented repo | Empty README, no docs, misspelled name, zero relevance. | CAUTION |

## KNOWLEDGE BASE PATTERN — qmd Architecture

The recommended approach for agent knowledge management (based on Tobi Lütke / @shannholmberg pattern):

```
1. Write knowledge as markdown files (docs/, runbooks/, skills/)
2. Index with qmd: `qmd index docs/ --collection knightrader`
3. Agents query via MCP: `qmd query "Jupiter swap latency budget"`
4. Hybrid search: BM25 full-text + vector semantic + LLM re-ranking
5. All local — no API calls, no cloud dependency
```

### Why This Matters
- Agent reads relevant docs BEFORE starting work
- Works across projects (global knowledge base)
- Token-efficient (returns chunks, not full files)
- AST-aware code chunking for TypeScript files

### Install
```bash
npm install -g @tobilu/qmd
qmd index docs/ --collection knightrader-docs
qmd mcp  # starts MCP server for agent integration
```

---

## AI Provider Stack (Current)

| Provider | Role | Free Tier | Model |
|----------|------|-----------|-------|
| Ollama | PRIMARY (local) | Unlimited | llama3.1 |
| Groq | Cloud fallback #1 | 30 RPM, 14.4K RPD | llama-3.1-8b-instant |
| GitHub Models | Cloud fallback #2 | 15 RPM | gpt-4o-mini |
| OpenAI | Cloud fallback #3 | Paid | gpt-4o-mini |
| xAI | Cloud fallback #4 | Paid | grok-3-mini |
| Perplexity | Cloud fallback #5 | Paid | sonar |
| Anthropic | Cloud fallback #6 | Paid | claude-sonnet-4 |

---

*Last updated: 2026-04-15*
