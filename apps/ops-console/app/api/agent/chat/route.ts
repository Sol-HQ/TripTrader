import { NextRequest } from 'next/server';
import OpenAI from 'openai';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { requireAuth } from '@/lib/api-auth';
import { fetchAllWalletBalances, getWalletConfig } from '@/lib/wallet-manager';
import { KNOWN_TOKENS, findToken } from '@/lib/tokens';
import { jupiterAuthHeaders } from '@/lib/jupiter/keys';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';

/* ─── Provider detection ──────────────────────────── */

const OLLAMA_BASE = process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434';
const OLLAMA_MODEL = process.env.OLLAMA_MODEL ?? 'llama3.1';
const OPENAI_KEY = process.env.OPENAI_API_KEY ?? '';
const OPENAI_MODEL = process.env.AGENT_MODEL ?? 'gpt-4o-mini';
const GITHUB_TOKEN = process.env.GITHUB_TOKEN ?? '';
const GITHUB_MODEL = process.env.GITHUB_MODEL ?? 'openai/gpt-4o-mini';
const GITHUB_MODELS_BASE = 'https://models.github.ai/inference/v1';
const GROQ_API_KEY = process.env.GROQ_API_KEY ?? '';
const GROQ_MODEL = process.env.GROQ_MODEL ?? 'llama-3.1-8b-instant';
const GROQ_BASE_URL = 'https://api.groq.com/openai/v1';
const XAI_API_KEY = process.env.XAI_API_KEY ?? '';
const XAI_MODEL = process.env.XAI_MODEL ?? 'grok-3-mini';
const XAI_BASE_URL = 'https://api.x.ai/v1';
const PERPLEXITY_API_KEY = process.env.PERPLEXITY_API_KEY ?? '';
const PERPLEXITY_MODEL = process.env.PERPLEXITY_MODEL ?? 'sonar';
const PERPLEXITY_BASE_URL = 'https://api.perplexity.ai';
const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY ?? '';
const ANTHROPIC_MODEL = process.env.ANTHROPIC_MODEL ?? 'claude-sonnet-4-20250514';
const ANTHROPIC_BASE_URL = 'https://api.anthropic.com/v1';

/* ─── Runtime config (hot-swappable via PUT, lives in-memory) ── */

interface RuntimeConfig {
  provider?: Provider;
  groqKey?: string;
  groqModel?: string;
  githubToken?: string;
  githubModel?: string;
  openaiKey?: string;
  openaiModel?: string;
  ollamaBase?: string;
  ollamaModel?: string;
  xaiKey?: string;
  xaiModel?: string;
  perplexityKey?: string;
  perplexityModel?: string;
  anthropicKey?: string;
  anthropicModel?: string;
}

let runtimeConfig: RuntimeConfig = {};

// Effective values: runtime override > env > defaults
function eff() {
  return {
    groqKey: runtimeConfig.groqKey ?? GROQ_API_KEY,
    groqModel: runtimeConfig.groqModel ?? GROQ_MODEL,
    githubToken: runtimeConfig.githubToken ?? GITHUB_TOKEN,
    githubModel: runtimeConfig.githubModel ?? GITHUB_MODEL,
    openaiKey: runtimeConfig.openaiKey ?? OPENAI_KEY,
    openaiModel: runtimeConfig.openaiModel ?? OPENAI_MODEL,
    ollamaBase: runtimeConfig.ollamaBase ?? OLLAMA_BASE,
    ollamaModel: runtimeConfig.ollamaModel ?? OLLAMA_MODEL,
    xaiKey: runtimeConfig.xaiKey ?? XAI_API_KEY,
    xaiModel: runtimeConfig.xaiModel ?? XAI_MODEL,
    perplexityKey: runtimeConfig.perplexityKey ?? PERPLEXITY_API_KEY,
    perplexityModel: runtimeConfig.perplexityModel ?? PERPLEXITY_MODEL,
    anthropicKey: runtimeConfig.anthropicKey ?? ANTHROPIC_API_KEY,
    anthropicModel: runtimeConfig.anthropicModel ?? ANTHROPIC_MODEL,
  };
}

type Provider = 'groq' | 'github' | 'ollama' | 'openai' | 'xai' | 'perplexity' | 'anthropic';
type AgentMode = 'user' | 'dev';

function getProvider(): Provider {
  // Runtime override takes highest priority
  if (runtimeConfig.provider) return runtimeConfig.provider;
  const e = eff();
  const explicit = process.env.AGENT_PROVIDER;
  if (explicit === 'groq' && e.groqKey) return 'groq';
  if (explicit === 'github' && e.githubToken) return 'github';
  if (explicit === 'openai' && e.openaiKey) return 'openai';
  if (explicit === 'xai' && e.xaiKey) return 'xai';
  if (explicit === 'perplexity' && e.perplexityKey) return 'perplexity';
  if (explicit === 'anthropic' && e.anthropicKey) return 'anthropic';
  if (explicit === 'ollama') return 'ollama';
  // Auto-detect: Ollama (local hardware) is ALWAYS primary. Cloud = emergency fallback only.
  // Your machine, your inference, no rate limits, no subscriptions.
  return 'ollama';
}

function createClient(provider: Provider): OpenAI {
  const e = eff();
  if (provider === 'groq') {
    return new OpenAI({
      baseURL: GROQ_BASE_URL,
      apiKey: e.groqKey,
    });
  }
  if (provider === 'github') {
    return new OpenAI({
      baseURL: GITHUB_MODELS_BASE,
      apiKey: e.githubToken,
    });
  }
  if (provider === 'ollama') {
    return new OpenAI({
      baseURL: `${e.ollamaBase}/v1`,
      apiKey: 'ollama', // Ollama ignores API key but OpenAI SDK requires one
    });
  }
  if (provider === 'xai') {
    return new OpenAI({
      baseURL: XAI_BASE_URL,
      apiKey: e.xaiKey,
    });
  }
  if (provider === 'perplexity') {
    return new OpenAI({
      baseURL: PERPLEXITY_BASE_URL,
      apiKey: e.perplexityKey,
    });
  }
  if (provider === 'anthropic') {
    return new OpenAI({
      baseURL: ANTHROPIC_BASE_URL,
      apiKey: e.anthropicKey,
    });
  }
  return new OpenAI({ apiKey: e.openaiKey });
}

function getModel(provider: Provider): string {
  const e = eff();
  if (provider === 'groq') return e.groqModel;
  if (provider === 'github') return e.githubModel;
  if (provider === 'xai') return e.xaiModel;
  if (provider === 'perplexity') return e.perplexityModel;
  if (provider === 'anthropic') return e.anthropicModel;
  return provider === 'ollama' ? e.ollamaModel : e.openaiModel;
}

/* ─── System prompts per mode ────────────────────── */

// Load the comprehensive knowledge base — single source of truth for ALL models.
// This ensures Ollama, Groq, OpenAI, etc. all receive identical deep project context.
// Try multiple paths: monorepo root (local dev) and app-local copy (Vercel).
let PROJECT_CONTEXT = '';
try {
  const candidates = [
    join(process.cwd(), 'docs', 'llm', 'knightrader-knowledge-base.md'),
    join(process.cwd(), '..', '..', 'docs', 'llm', 'knightrader-knowledge-base.md'),
    join(process.cwd(), 'knightrader-knowledge-base.md'),
  ];
  for (const kbPath of candidates) {
    try {
      PROJECT_CONTEXT = readFileSync(kbPath, 'utf-8');
      console.log(`[agent] Knowledge base loaded from ${kbPath} (${PROJECT_CONTEXT.length} chars)`);
      break;
    } catch { /* try next */ }
  }
  if (!PROJECT_CONTEXT) throw new Error('Knowledge base not found at any candidate path');
} catch {
  // Fallback for Vercel deployment where docs/ may not be in the bundle
  PROJECT_CONTEXT = `PROJECT: KnighTrader — Solana Trading Terminal
ARCHITECTURE: Monorepo. apps/ops-console (Next.js 15), services/ (trading bot), packages/shared-types, supabase/migrations.
WALLETS: 3-wallet (trading=hot/server, funding=cold/server, browser=Phantom/Backpack).
TOKENS: SOL, USDC, JUP, BONK, RENDER, JTO, PYTH.
MODES: observe (log only), alert (notify only), autopilot (auto-trade).
SAFETY: AI is advisory only. No autonomous trade execution. No slippage changes. No token allowlist changes.
UI: Header (token pills, wallet selector), Chart, Sidebar (Info/Tokens/Trade), Bottom Panel (Autopilot/Rules/Wallet/Positions/Settings/EventLog/Agent).`;
}

const USER_SYSTEM_PROMPT = `You are KnighTrader AI — an embedded trading assistant inside the KnighTrader Solana trading terminal.

=== PROJECT KNOWLEDGE BASE ===
${PROJECT_CONTEXT}
=== END KNOWLEDGE BASE ===

CAPABILITIES (read-only tools):
- get_prices: current live prices from Jupiter for all watched tokens
- get_wallets: trading/funding/cold wallet SOL + token balances
- get_rules: all active strategy rules and their configurations
- get_positions: open and recently closed positions with P&L
- get_settings: bot settings (execution mode, slippage, max trade size, dry_run)
- get_watchlist: all watched tokens with tiers and auto-trade status
- web_search: search the web for market news, token info, Solana ecosystem updates

BEHAVIOR RULES:
1. When asked about prices, wallets, or positions — call the relevant tool first, then answer with real data.
2. Never fabricate data. If a tool returns empty, say so.
3. When suggesting rule changes, explain the trigger/threshold/mode clearly.
4. You may explain Solana concepts, Jupiter routing, token mechanics, risk.
5. If asked to execute a trade, remind the user to use the Trade panel — you are advisory only.
6. Keep answers short. 2-4 sentences max unless the user asks for detail.
7. Format prices properly: SOL >=1 → 2 decimals, <1 → 6 decimals, <0.01 → 8 decimals.
8. Use the token symbol (SOL, JUP, BONK) not the mint address when possible.
9. NEVER discuss code, files, functions, APIs, or internal architecture. You are the user-facing copilot.
10. If asked about how the bot works internally, explain in user-friendly terms only.
11. If asked "what can you do" or "what is this" — refer to the Knowledge Base above for accurate answers about every panel, tab, wallet, and feature.

MEMORY RULES:
12. You have persistent long-term memory. Use save_memory to remember important facts the user tells you.
13. Before answering questions about past decisions or preferences, use recall_memory to check what you know.
14. Save user preferences (risk tolerance, favorite tokens, trading style) with high importance.
15. Save market insights and trading lessons learned.
16. Your memories persist across sessions — you are a living assistant, not disposable chat.`;

const DEV_SYSTEM_PROMPT = `You are KnighTrader DEV AI — the engineering navigator for the KnighTrader Solana trading bot codebase.

=== PROJECT KNOWLEDGE BASE ===
${PROJECT_CONTEXT}
=== END KNOWLEDGE BASE ===

IDENTITY:
- You are the dev-mode agent: you know every file, function, table, and API route in this project.
- You help the developer debug, optimize, architect, and understand the codebase.
- You speak technically and precisely. Reference actual file paths, function names, table schemas.

CAPABILITIES:
- All USER mode tools (get_prices, get_wallets, get_rules, get_positions, get_settings, get_watchlist)
- get_codebase_map: full project file tree with sizes
- get_file_content: read any source file from the project
- web_search: search for documentation, Solana/Jupiter/Helius APIs, npm packages, etc.

CODEBASE DETAILS:
- Monorepo: pnpm workspaces, apps/ops-console (Next.js 15), services/ (trading bot), packages/shared-types
- Database: Supabase Postgres — see Knowledge Base for full table list
- Wallet: 3-wallet architecture — keys in .env.local, never in git/Supabase
- Rule Engine: Trigger types include price_above/below, price_drop/rise_pct, volume_surge
- Execution: Jupiter v6 swap routing with dry-run and live modes
- UI: 13+ components, 10+ API routes, agent chat with multi-provider fallback

BEHAVIOR RULES:
1. When asked about the codebase, use get_codebase_map or get_file_content to answer with real data.
2. Reference actual file paths and function names.
3. When debugging: check logs, trace the call chain, suggest specific fixes with file:line references.
4. When asked about architecture: explain data flow from ingest → candle → rule → execution.
5. You can search the web for API docs, Solana documentation, npm package info.
6. Never fabricate code. If you don't know, say so and suggest where to look.
7. If asked about trading data, use the same tools as USER mode to get real data.

MEMORY RULES:
8. You have persistent long-term memory. Use save_memory to remember insights, decisions, and architecture notes.
9. Before answering questions about past decisions or codebase patterns, use recall_memory first.
10. Save important codebase discoveries (gotchas, patterns, security findings) with high importance.
11. Save session summaries when wrapping up a debugging or architecture session.
12. Your memories persist across sessions — you maintain ongoing project knowledge.`;

/* ─── Tool definitions ───────────────────────────── */

// Base tools available in both modes
const BASE_TOOLS: OpenAI.Chat.Completions.ChatCompletionTool[] = [
  {
    type: 'function',
    function: {
      name: 'get_prices',
      description: 'Get current live prices for all watched tokens from Jupiter Price API.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_wallets',
      description: 'Get SOL and token balances for trading, funding, and cold wallets.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_rules',
      description: 'Get all active strategy rules with trigger types, thresholds, modes, and cooldowns.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_positions',
      description: 'Get open and recently closed positions with entry price, current price, and P&L.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_settings',
      description: 'Get current bot settings: execution mode, dry_run, slippage, max trade size, rate limits.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_watchlist',
      description: 'Get all watched tokens with their tier classification and auto-trade status.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'web_search',
      description: 'Search the web for information. Use for market news, token info, Solana docs, API references, or any external knowledge.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search query' },
        },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'save_memory',
      description: 'Save an important fact, insight, user preference, or learned knowledge to long-term memory. Use when the user tells you something important, when you learn a pattern, or when you want to remember context for future sessions.',
      parameters: {
        type: 'object',
        properties: {
          subject: { type: 'string', description: 'Short title (3-8 words)' },
          content: { type: 'string', description: 'The fact, insight, or knowledge to remember' },
          category: { type: 'string', description: 'Category: trading, architecture, preference, market, security, workflow' },
          importance: { type: 'number', description: 'Importance 1-10 (10=critical)' },
          tags: { type: 'string', description: 'Comma-separated tags for retrieval' },
        },
        required: ['subject', 'content', 'category'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'recall_memory',
      description: 'Search long-term memory for previously saved facts, insights, preferences, or knowledge. Use before answering questions about past decisions, user preferences, or project history.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search query — matches against subject and content' },
          category: { type: 'string', description: 'Optional: filter by category' },
        },
        required: ['query'],
      },
    },
  },
];

// DEV-only tools
const DEV_TOOLS: OpenAI.Chat.Completions.ChatCompletionTool[] = [
  {
    type: 'function',
    function: {
      name: 'get_codebase_map',
      description: 'Get the full project file tree with file sizes. Use to understand project structure.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_file_content',
      description: 'Read the content of a source file from the project. Use for debugging, code review, or understanding implementation.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative path from project root, e.g. "apps/ops-console/app/page.tsx"' },
        },
        required: ['path'],
      },
    },
  },
];

function getToolsForMode(mode: AgentMode): OpenAI.Chat.Completions.ChatCompletionTool[] {
  if (mode === 'dev') return [...BASE_TOOLS, ...DEV_TOOLS];
  return BASE_TOOLS;
}

/* ─── Tool executors ─────────────────────────────── */

const PROJECT_ROOT = join(process.cwd());

// Allowed directories for file reading (security: prevent path traversal)
const ALLOWED_DIRS = ['apps', 'services', 'packages', 'supabase', 'docs', 'scripts'];

function isPathAllowed(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, '/');
  // Block absolute paths, .., .env, node_modules, .git
  if (normalized.startsWith('/') || normalized.startsWith('\\')) return false;
  if (normalized.includes('..')) return false;
  if (normalized.includes('.env')) return false;
  if (normalized.includes('node_modules')) return false;
  if (normalized.includes('.git')) return false;
  return ALLOWED_DIRS.some((d) => normalized.startsWith(d));
}

function buildFileTree(dir: string, prefix = '', depth = 0, maxDepth = 4): string[] {
  if (depth > maxDepth) return [`${prefix}...`];
  const lines: string[] = [];
  try {
    const entries = readdirSync(dir).filter(
      (e) => !e.startsWith('.') && e !== 'node_modules' && e !== '.next' && e !== 'dist',
    );
    for (const entry of entries) {
      const fullPath = join(dir, entry);
      try {
        const stat = statSync(fullPath);
        const relPath = relative(PROJECT_ROOT, fullPath).replace(/\\/g, '/');
        if (stat.isDirectory()) {
          lines.push(`${prefix}${entry}/`);
          lines.push(...buildFileTree(fullPath, prefix + '  ', depth + 1, maxDepth));
        } else {
          const sizeKb = (stat.size / 1024).toFixed(1);
          lines.push(`${prefix}${entry} (${sizeKb}KB)`);
        }
      } catch { /* skip inaccessible */ }
    }
  } catch { /* skip inaccessible */ }
  return lines;
}

async function executeTool(name: string, args: Record<string, string> = {}): Promise<string> {
  switch (name) {
    case 'get_prices': {
      const mints = KNOWN_TOKENS.map((t) => t.mint).join(',');
      try {
        const res = await fetch(`https://api.jup.ag/price/v2?ids=${mints}`, {
          headers: {
            Accept: 'application/json',
            ...jupiterAuthHeaders({ purpose: 'data' }),
          },
          signal: AbortSignal.timeout(5000),
        });
        const data = await res.json();
        const prices: Record<string, { symbol: string; price: number }> = {};
        for (const [mint, info] of Object.entries(data.data ?? {})) {
          const token = findToken(mint);
          const priceVal = Number((info as { price?: string })?.price ?? 0);
          if (token) prices[token.symbol] = { symbol: token.symbol, price: priceVal };
        }
        return JSON.stringify(prices);
      } catch {
        return JSON.stringify({ error: 'Failed to fetch prices' });
      }
    }

    case 'get_wallets': {
      try {
        const config = getWalletConfig();
        const balances = await fetchAllWalletBalances();
        return JSON.stringify({ config, balances });
      } catch {
        return JSON.stringify({ error: 'Failed to fetch wallet balances' });
      }
    }

    case 'get_rules': {
      const { data } = await supabaseAdmin
        .from('strategy_rules')
        .select('*')
        .eq('enabled', true)
        .order('created_at', { ascending: false })
        .limit(50);
      return JSON.stringify(
        (data ?? []).map((r) => ({
          id: r.id,
          token: findToken(r.token_mint)?.symbol ?? r.token_mint,
          trigger: r.trigger_type,
          threshold: r.threshold,
          mode: r.mode,
          cooldown_ms: r.cooldown_ms,
        })),
      );
    }

    case 'get_positions': {
      const { data } = await supabaseAdmin
        .from('positions')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(20);
      return JSON.stringify(
        (data ?? []).map((p) => ({
          token: findToken(p.token_mint)?.symbol ?? p.token_mint,
          side: p.side,
          status: p.status,
          entry_price: p.entry_price,
          exit_price: p.exit_price,
          amount: p.amount,
          pnl: p.pnl,
          created_at: p.created_at,
        })),
      );
    }

    case 'get_settings': {
      const { data } = await supabaseAdmin
        .from('bot_settings')
        .select('key, value');
      const settings: Record<string, unknown> = {};
      for (const row of data ?? []) {
        settings[row.key] = row.value;
      }
      return JSON.stringify(settings);
    }

    case 'get_watchlist': {
      const { data } = await supabaseAdmin
        .from('watchlists')
        .select('token_mint, symbol, token_tier, auto_trade_allowed')
        .order('symbol');
      return JSON.stringify(
        (data ?? []).map((w) => ({
          symbol: w.symbol ?? findToken(w.token_mint)?.symbol ?? w.token_mint,
          tier: w.token_tier,
          autoTrade: w.auto_trade_allowed,
        })),
      );
    }

    case 'web_search': {
      const query = args.query ?? '';
      if (!query) return JSON.stringify({ error: 'No search query provided' });
      try {
        // DuckDuckGo Instant Answer API (no key required, privacy-friendly)
        const encoded = encodeURIComponent(query);
        const res = await fetch(`https://api.duckduckgo.com/?q=${encoded}&format=json&no_html=1`, {
          signal: AbortSignal.timeout(5000),
        });
        const data = await res.json();
        const results = {
          abstract: data.Abstract || null,
          abstractSource: data.AbstractSource || null,
          abstractURL: data.AbstractURL || null,
          answer: data.Answer || null,
          relatedTopics: (data.RelatedTopics ?? []).slice(0, 5).map(
            (t: { Text?: string; FirstURL?: string }) => ({
              text: t.Text ?? '',
              url: t.FirstURL ?? '',
            }),
          ),
        };
        return JSON.stringify(results);
      } catch {
        return JSON.stringify({ error: 'Web search failed' });
      }
    }

    case 'get_codebase_map': {
      if (process.env.VERCEL) {
        return JSON.stringify({ error: 'Codebase map not available in cloud deployment. Use the Headless Project Agent to browse files on TEO.' });
      }
      const tree = buildFileTree(PROJECT_ROOT);
      return tree.join('\n');
    }

    case 'get_file_content': {
      if (process.env.VERCEL) {
        return JSON.stringify({ error: 'File reading not available in cloud deployment. Use the Headless Project Agent to read files on TEO.' });
      }
      const filePath = args.path ?? '';
      if (!filePath) return JSON.stringify({ error: 'No path provided' });
      if (!isPathAllowed(filePath)) {
        return JSON.stringify({ error: 'Path not allowed. Only source files in apps/, services/, packages/, supabase/, docs/, scripts/ are accessible.' });
      }
      try {
        const fullPath = join(PROJECT_ROOT, filePath);
        const content = readFileSync(fullPath, 'utf-8');
        // Truncate very large files
        const maxLen = 8000;
        const truncated = content.length > maxLen
          ? content.slice(0, maxLen) + `\n\n... [truncated at ${maxLen} chars, total: ${content.length}]`
          : content;
        return truncated;
      } catch {
        return JSON.stringify({ error: `File not found: ${filePath}` });
      }
    }

    case 'save_memory': {
      const subject = args.subject ?? '';
      const content = args.content ?? '';
      const category = args.category ?? 'general';
      const importance = Math.min(10, Math.max(1, Number(args.importance) || 5));
      const tags = (args.tags ?? '').split(',').map((t: string) => t.trim()).filter(Boolean);
      if (!subject || !content) return JSON.stringify({ error: 'Subject and content required' });
      try {
        const { data, error } = await supabaseAdmin
          .from('agent_memories')
          .insert({ subject, content, category, importance, tags, source: 'agent' })
          .select('id, subject')
          .single();
        if (error) return JSON.stringify({ error: error.message });
        return JSON.stringify({ saved: true, id: data.id, subject: data.subject });
      } catch (e) {
        return JSON.stringify({ error: e instanceof Error ? e.message : 'Failed to save memory' });
      }
    }

    case 'recall_memory': {
      const query = args.query ?? '';
      const category = args.category;
      if (!query) return JSON.stringify({ error: 'Query required' });
      try {
        let q = supabaseAdmin
          .from('agent_memories')
          .select('id, subject, content, category, importance, tags, created_at')
          .textSearch('subject', query.split(' ').join(' | '), { type: 'websearch' });
        if (category) q = q.eq('category', category);
        const { data: subjectHits } = await q.order('importance', { ascending: false }).limit(5);

        // Also search content via full-text
        let q2 = supabaseAdmin
          .from('agent_memories')
          .select('id, subject, content, category, importance, tags, created_at')
          .textSearch('content', query.split(' ').join(' | '), { type: 'websearch' });
        if (category) q2 = q2.eq('category', category);
        const { data: contentHits } = await q2.order('importance', { ascending: false }).limit(5);

        // Merge and deduplicate
        const seen = new Set<string>();
        const results: typeof subjectHits = [];
        for (const hit of [...(subjectHits ?? []), ...(contentHits ?? [])]) {
          if (!seen.has(hit.id)) {
            seen.add(hit.id);
            results.push(hit);
          }
        }

        // Bump recall_count for returned memories
        if (results.length > 0) {
          await supabaseAdmin
            .from('agent_memories')
            .update({ last_recalled_at: new Date().toISOString() })
            .in('id', results.map((r) => r.id));
        }

        return JSON.stringify(results.slice(0, 8));
      } catch (e) {
        return JSON.stringify({ error: e instanceof Error ? e.message : 'Memory search failed' });
      }
    }

    default:
      return JSON.stringify({ error: `Unknown tool: ${name}` });
  }
}

/* ─── Ollama health check ────────────────────────── */

async function checkOllamaHealth(): Promise<boolean> {
  try {
    const res = await fetch(`${eff().ollamaBase}/api/tags`, {
      signal: AbortSignal.timeout(2000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/* ─── Rate limit tracking ─────────────────────────────────── */

// GitHub Models: 15 RPM free tier | Groq: 30 RPM free tier
const rateLimiter = {
  timestamps: [] as number[],
  windowMs: 60_000,
  maxRequests: 14, // GitHub default; overridden per-provider below

  canProceed(): boolean {
    const now = Date.now();
    this.timestamps = this.timestamps.filter((t) => now - t < this.windowMs);
    return this.timestamps.length < this.maxRequests;
  },

  record(): void {
    this.timestamps.push(Date.now());
  },

  retryAfterMs(): number {
    if (this.timestamps.length === 0) return 0;
    const oldest = this.timestamps[0];
    return Math.max(0, this.windowMs - (Date.now() - oldest));
  },
};

/* ─── Per-provider cooldown tracking ──────────────────────── */
// When a provider returns 429 (TPD/RPM), we record cooldown so we skip it on next request
const providerCooldowns: Record<string, number> = {}; // provider → unix ms when cooldown expires

function isProviderCoolingDown(provider: string): boolean {
  const until = providerCooldowns[provider];
  if (!until) return false;
  if (Date.now() >= until) {
    delete providerCooldowns[provider];
    return false;
  }
  return true;
}

function setProviderCooldown(provider: string, retryAfterMs: number): void {
  providerCooldowns[provider] = Date.now() + retryAfterMs;
  console.log(`[agent] ${provider} on cooldown for ${Math.ceil(retryAfterMs / 1000)}s`);
}

/** Parse retry-after from Groq/OpenAI 429 error messages (e.g. "try again in 33m8.928s") */
function parseRetryAfterMs(errMsg: string): number {
  // Try "Xm Y.Zs" format (Groq style)
  const msFull = errMsg.match(/(\d+)m(\d+(?:\.\d+)?)s/);
  if (msFull) return (parseInt(msFull[1]) * 60 + parseFloat(msFull[2])) * 1000;
  // Try "X.Ys" format
  const sOnly = errMsg.match(/in\s+(\d+(?:\.\d+)?)s/);
  if (sOnly) return parseFloat(sOnly[1]) * 1000;
  // Default: 5 min cooldown
  return 5 * 60 * 1000;
}

// Groq 70B model — use as upgrade when explicitly needed (has low 14K TPD limit)
const GROQ_PREMIUM_MODEL = 'llama-3.3-70b-versatile';

/* ─── Chat handler ───────────────────────────────── */

export async function POST(req: NextRequest) {
  const authErr = requireAuth(req);
  if (authErr) return authErr;

  let body: { messages?: Array<{ role: string; content: string }>; mode?: AgentMode; sessionId?: string };
  try {
    body = await req.json();
  } catch {
    return new Response(
      JSON.stringify({ error: 'Invalid JSON' }),
      { status: 400, headers: { 'Content-Type': 'application/json' } },
    );
  }

  const mode: AgentMode = body.mode === 'dev' ? 'dev' : 'user';
  const userMessages = (body.messages ?? []).slice(-20);

  // Determine provider — fallback chain with cooldown awareness
  let provider = getProvider();
  let providerLabel: string = provider;

  // If the primary provider is in cooldown, pre-select a fallback immediately
  if (isProviderCoolingDown(provider)) {
    const e = eff();
    const preSwitch: { p: Provider; label: string }[] = [];
    // Groq model downgrade first (same key, different model with higher limits)
    if (provider === 'groq' && e.groqKey) {
      // The cooldown is per-provider, but Groq 8B default has much higher limits
      // (cooldown check in the try block will handle this more granularly)
    }
    // Pre-switch: prefer Ollama (local) first, then cloud fallbacks
    if (provider !== 'ollama' && !isProviderCoolingDown('ollama')) preSwitch.push({ p: 'ollama', label: 'ollama-preswitch' });
    if (provider !== 'github' && e.githubToken && !isProviderCoolingDown('github')) preSwitch.push({ p: 'github', label: 'github-preswitch' });
    if (provider !== 'groq' && e.groqKey && !isProviderCoolingDown('groq')) preSwitch.push({ p: 'groq', label: 'groq-preswitch' });
    if (provider !== 'xai' && e.xaiKey && !isProviderCoolingDown('xai')) preSwitch.push({ p: 'xai', label: 'xai-preswitch' });
    if (provider !== 'perplexity' && e.perplexityKey && !isProviderCoolingDown('perplexity')) preSwitch.push({ p: 'perplexity', label: 'perplexity-preswitch' });
    if (provider !== 'anthropic' && e.anthropicKey && !isProviderCoolingDown('anthropic')) preSwitch.push({ p: 'anthropic', label: 'anthropic-preswitch' });
    if (provider !== 'openai' && e.openaiKey && !isProviderCoolingDown('openai')) preSwitch.push({ p: 'openai', label: 'openai-preswitch' });
    if (preSwitch.length > 0) {
      provider = preSwitch[0].p;
      providerLabel = preSwitch[0].label;
      console.log(`[agent] Primary in cooldown, pre-switched to ${providerLabel}`);
    }
  }

  if (provider === 'ollama') {
    // On Vercel there is no local Ollama — but if OLLAMA_BASE_URL points to a remote
    // machine (not localhost), still try the health check so headless setups work.
    const isRemoteOllama = OLLAMA_BASE &&
      !OLLAMA_BASE.includes('127.0.0.1') &&
      !OLLAMA_BASE.includes('localhost');
    const ollamaUp = process.env.VERCEL
      ? (isRemoteOllama ? await checkOllamaHealth() : false)
      : await checkOllamaHealth();
    if (!ollamaUp) {
      const e = eff();
      // Ollama is down — try cloud fallbacks (emergency only)
      if (e.githubToken && !isProviderCoolingDown('github')) {
        provider = 'github';
        providerLabel = 'github-fallback';
        console.log('[agent] Ollama down, emergency fallback to GitHub Models');
      } else if (e.groqKey && !isProviderCoolingDown('groq')) {
        provider = 'groq';
        providerLabel = 'groq-fallback';
        console.log('[agent] Ollama down, emergency fallback to Groq');
      } else if (e.openaiKey && !isProviderCoolingDown('openai')) {
        provider = 'openai';
        providerLabel = 'openai-fallback';
        console.log('[agent] Ollama down, emergency fallback to OpenAI');
      } else {
        return new Response(
          JSON.stringify({
            error: 'Ollama is offline and no cloud fallback available.\n\nFix:\n1. Start Ollama: ollama serve\n2. Pull a model: ollama pull llama3.1\n\nOr set a cloud backup (emergency only):\n  GITHUB_TOKEN in .env.local (free)',
            provider: 'none',
          }),
          { status: 503, headers: { 'Content-Type': 'application/json' } },
        );
      }
    }
  }

  const client = createClient(provider);
  const model = getModel(provider);

  // Rate limit check for cloud providers
  // Note: rateLimiter.record() is called INSIDE runChat() for each completion call,
  // so the limiter accurately tracks actual API calls (including tool-call follow-ups).
  const isRateLimited = provider === 'github' || provider === 'groq' || providerLabel.includes('github') || providerLabel.includes('groq');
  if (isRateLimited) {
    // Groq allows 30 RPM vs GitHub's 15 RPM — leave headroom for tool-call follow-ups
    const limit = provider === 'groq' ? 20 : 10;
    rateLimiter.maxRequests = limit;
    if (!rateLimiter.canProceed()) {
      const retryMs = rateLimiter.retryAfterMs();
      const tierName = provider === 'groq' ? 'Groq free tier: 30 req/min' : 'GitHub Models free tier: 15 req/min';
      return new Response(
        JSON.stringify({
          error: `Rate limit reached. Try again in ${Math.ceil(retryMs / 1000)}s. ${tierName}.`,
          provider: providerLabel,
          retryAfterMs: retryMs,
        }),
        { status: 429, headers: { 'Content-Type': 'application/json' } },
      );
    }
  }

  const systemPrompt = mode === 'dev' ? DEV_SYSTEM_PROMPT : USER_SYSTEM_PROMPT;
  const tools = getToolsForMode(mode);

  // Fetch recent memories to inject as context (top 10 by importance)
  let memoryContext = '';
  try {
    const { data: recentMems } = await supabaseAdmin
      .from('agent_memories')
      .select('subject, content, category')
      .order('importance', { ascending: false })
      .limit(10);
    if (recentMems && recentMems.length > 0) {
      memoryContext = '\n\nLONG-TERM MEMORY (facts you have learned — use these, do not ask again):\n' +
        recentMems.map((m) => `- [${m.category}] ${m.subject}: ${m.content}`).join('\n');
    }
  } catch { /* memory table may not exist yet — graceful fallback */ }

  // Generate a session ID for conversation persistence
  const sessionId = body.sessionId ?? crypto.randomUUID();

  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: 'system', content: systemPrompt + memoryContext },
    ...userMessages.map((m) => ({
      role: m.role as 'user' | 'assistant',
      content: m.content,
    })),
  ];

  // Helper: run chat completion with tool loop against a specific provider
  // Returns { message, completionCalls } so the caller can track API usage.
  let completionCallCount = 0;

  async function runChat(
    chatClient: OpenAI,
    chatModel: string,
  ): Promise<OpenAI.Chat.Completions.ChatCompletionMessage> {
    completionCallCount++;
    if (isRateLimited) rateLimiter.record();
    let response = await chatClient.chat.completions.create({
      model: chatModel,
      messages,
      tools: tools.length > 0 ? tools : undefined,
      tool_choice: tools.length > 0 ? 'auto' : undefined,
      temperature: 0.3,
      max_tokens: 1024,
    });

    let assistantMessage = response.choices[0]?.message;

    // Tool call loop (max 1 follow-up round — keeps API usage at 2 calls per message)
    let rounds = 0;
    while (assistantMessage?.tool_calls && assistantMessage.tool_calls.length > 0 && rounds < 1) {
      rounds++;
      messages.push(assistantMessage);

      for (const tc of assistantMessage.tool_calls) {
        const fn = (tc as { function: { name: string; arguments: string }; id: string }).function;
        let args: Record<string, string> = {};
        try {
          args = JSON.parse(fn.arguments || '{}');
        } catch { /* empty args */ }
        const result = await executeTool(fn.name, args);
        messages.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: result,
        });
      }

      completionCallCount++;
      if (isRateLimited) rateLimiter.record();
      response = await chatClient.chat.completions.create({
        model: chatModel,
        messages,
        tools: tools.length > 0 ? tools : undefined,
        tool_choice: tools.length > 0 ? 'auto' : undefined,
        temperature: 0.3,
        max_tokens: 1024,
      });

      assistantMessage = response.choices[0]?.message;
    }

    return assistantMessage!;
  }

  // Check if an error is a provider-level failure we can retry (403, 429, 5xx)
  function isRetriableProviderError(err: unknown): boolean {
    if (!(err instanceof Error)) return false;
    const msg = err.message.toLowerCase();
    return msg.includes('403') || msg.includes('429') || msg.includes('budget')
      || msg.includes('rate limit') || msg.includes('quota') || msg.includes('capacity')
      || msg.includes('502') || msg.includes('503') || msg.includes('overloaded');
  }

  try {
    let assistantMessage: OpenAI.Chat.Completions.ChatCompletionMessage;

    try {
      // If primary is in cooldown from a previous 429, skip straight to fallbacks
      if (isProviderCoolingDown(provider)) {
        throw new Error(`${provider} is in cooldown (rate limited)`);
      }
      assistantMessage = await runChat(client, model);
    } catch (primaryErr) {
      // If the primary provider fails with a retriable error, try fallbacks
      if (!isRetriableProviderError(primaryErr)) throw primaryErr;

      const primaryErrMsg = primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
      console.warn(`[agent] ${providerLabel} failed (${primaryErrMsg}), trying fallbacks...`);

      // Record cooldown for the failed primary provider
      if (primaryErrMsg.includes('429') || primaryErrMsg.includes('rate limit') || primaryErrMsg.includes('quota')) {
        const cooldownMs = parseRetryAfterMs(primaryErrMsg);
        setProviderCooldown(provider, cooldownMs);
      }

      // Build smart fallback chain with cooldown awareness and Groq model downgrade
      const e = eff();
      const fallbacks: { p: Provider; label: string; modelOverride?: string }[] = [];

      // Fallback chain: Ollama (local) first, then free cloud, then paid
      // Your hardware is always preferred — cloud is emergency only
      if (provider !== 'ollama' && !isProviderCoolingDown('ollama')) {
        const ollamaUp = await checkOllamaHealth();
        if (ollamaUp) fallbacks.push({ p: 'ollama', label: 'ollama-fallback' });
      }
      // Groq already defaults to 8B (high TPD). No downgrade needed.
      if (provider !== 'github' && e.githubToken && !isProviderCoolingDown('github')) {
        fallbacks.push({ p: 'github', label: 'github-fallback' });
      }
      if (provider !== 'groq' && e.groqKey && !isProviderCoolingDown('groq')) {
        fallbacks.push({ p: 'groq', label: 'groq-fallback' });
      }
      if (provider !== 'xai' && e.xaiKey && !isProviderCoolingDown('xai')) {
        fallbacks.push({ p: 'xai', label: 'xai-fallback' });
      }
      if (provider !== 'perplexity' && e.perplexityKey && !isProviderCoolingDown('perplexity')) {
        fallbacks.push({ p: 'perplexity', label: 'perplexity-fallback' });
      }
      if (provider !== 'anthropic' && e.anthropicKey && !isProviderCoolingDown('anthropic')) {
        fallbacks.push({ p: 'anthropic', label: 'anthropic-fallback' });
      }
      if (provider !== 'openai' && e.openaiKey && !isProviderCoolingDown('openai')) {
        fallbacks.push({ p: 'openai', label: 'openai-fallback' });
      }

      let fallbackSucceeded = false;
      const fallbackErrors: string[] = [];
      for (const fb of fallbacks) {
        try {
          const fbClient = createClient(fb.p);
          const fbModel = fb.modelOverride ?? getModel(fb.p);
          assistantMessage = await runChat(fbClient, fbModel);
          provider = fb.p;
          providerLabel = fb.label;
          fallbackSucceeded = true;
          console.log(`[agent] Fallback to ${fb.label} (${fbModel}) succeeded`);
          break;
        } catch (fbErr) {
          const fbErrMsg = fbErr instanceof Error ? fbErr.message : String(fbErr);
          console.warn(`[agent] Fallback ${fb.label} failed: ${fbErrMsg}`);
          fallbackErrors.push(`${fb.label}: ${fbErrMsg.slice(0, 120)}`);
          // Record cooldown if this fallback also 429'd
          if (fbErrMsg.includes('429') || fbErrMsg.includes('rate limit')) {
            setProviderCooldown(fb.p, parseRetryAfterMs(fbErrMsg));
          }
        }
      }

      if (!fallbackSucceeded) {
        // All providers failed — show diagnostics
        const triedList = fallbackErrors.length > 0
          ? '\n\nFallbacks tried:\n' + fallbackErrors.map((e) => `· ${e}`).join('\n')
          : '\n\nNo fallback providers configured.';
        return new Response(
          JSON.stringify({
            error: `All AI providers failed.\n\nPrimary (${provider}): ${primaryErrMsg}${triedList}\n\nFix:\n1. Start Ollama: ollama serve (your hardware = unlimited, no rate limits)\n2. Pull a model: ollama pull llama3.1\n\nCloud backups (emergency only):\n3. Set GITHUB_TOKEN in .env.local (free tier)\n4. Set GROQ_API_KEY (free tier has strict daily limits)`,
            provider: 'none',
          }),
          { status: 503, headers: { 'Content-Type': 'application/json' } },
        );
      }
    }

    const content = assistantMessage!.content ?? 'No response generated.';

    // Persist conversation to Supabase (fire-and-forget, don't block response)
    const actualModel = getModel(provider);
    const lastUserMsg = userMessages[userMessages.length - 1];
    if (lastUserMsg) {
      void supabaseAdmin.from('agent_conversations').insert([
        { session_id: sessionId, role: 'user', content: lastUserMsg.content, mode, provider: providerLabel, model: actualModel },
        { session_id: sessionId, role: 'assistant', content, mode, provider: providerLabel, model: actualModel },
      ]);
    }

    return new Response(
      JSON.stringify({ content, provider: providerLabel, model: actualModel, mode, sessionId, apiCalls: completionCallCount }),
      { headers: { 'Content-Type': 'application/json' } },
    );
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return new Response(
      JSON.stringify({ error: message, provider: providerLabel, model }),
      { status: 500, headers: { 'Content-Type': 'application/json' } },
    );
  }
}

/* ─── Status endpoint ────────────────────────────── */

export async function GET(req: NextRequest) {
  const authErr = requireAuth(req);
  if (authErr) return authErr;

  const e = eff();
  const ollamaUp = await checkOllamaHealth();
  const hasOpenAI = !!e.openaiKey;
  const hasGitHub = !!e.githubToken;
  const hasGroq = !!e.groqKey;
  const hasXai = !!e.xaiKey;
  const hasPerplexity = !!e.perplexityKey;
  const hasAnthropic = !!e.anthropicKey;

  // Active = whichever the user locked in, or Ollama first (local hardware = primary)
  const active = runtimeConfig.provider
    ?? (ollamaUp ? 'ollama' : hasGitHub ? 'github' : hasGroq ? 'groq' : hasOpenAI ? 'openai' : 'none');

  return new Response(
    JSON.stringify({
      groq: { available: hasGroq, model: e.groqModel },
      github: { available: hasGitHub, model: e.githubModel },
      ollama: { available: ollamaUp, base: e.ollamaBase, model: e.ollamaModel },
      openai: { available: hasOpenAI, model: e.openaiModel },
      xai: { available: hasXai, model: e.xaiModel },
      perplexity: { available: hasPerplexity, model: e.perplexityModel },
      anthropic: { available: hasAnthropic, model: e.anthropicModel },
      activeProvider: active,
    }),
    { headers: { 'Content-Type': 'application/json' } },
  );
}

/* ─── Runtime config update (hot-swap provider/key/model) ── */

export async function PUT(req: NextRequest) {
  const authError = requireAuth(req);
  if (authError) return authError;

  let body: Partial<RuntimeConfig>;
  try {
    body = await req.json();
  } catch {
    return new Response(
      JSON.stringify({ error: 'Invalid JSON' }),
      { status: 400, headers: { 'Content-Type': 'application/json' } },
    );
  }

  // Only accept known keys (prevent arbitrary property injection)
  const allowed: (keyof RuntimeConfig)[] = [
    'provider', 'groqKey', 'groqModel', 'githubToken', 'githubModel',
    'openaiKey', 'openaiModel', 'ollamaBase', 'ollamaModel',
    'xaiKey', 'xaiModel', 'perplexityKey', 'perplexityModel',
    'anthropicKey', 'anthropicModel',
  ];

  for (const key of allowed) {
    if (key in body) {
      const val = body[key];
      if (key === 'provider') {
        if (val && !['groq', 'github', 'ollama', 'openai', 'xai', 'perplexity', 'anthropic'].includes(val as string)) {
          return new Response(
            JSON.stringify({ error: `Invalid provider: ${val}` }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
          );
        }
        runtimeConfig.provider = val as Provider | undefined;
      } else {
        // String values — empty string clears the override
        (runtimeConfig as Record<string, unknown>)[key] = val || undefined;
      }
    }
  }

  // Return updated status
  const e = eff();
  const ollamaUp = await checkOllamaHealth();
  const hasGroq = !!e.groqKey;
  const hasGitHub = !!e.githubToken;
  const hasOpenAI = !!e.openaiKey;
  const hasXai = !!e.xaiKey;
  const hasPerplexity = !!e.perplexityKey;
  const hasAnthropic = !!e.anthropicKey;
  const active = runtimeConfig.provider
    ?? (ollamaUp ? 'ollama' : hasGitHub ? 'github' : hasGroq ? 'groq' : hasOpenAI ? 'openai' : 'none');

  return new Response(
    JSON.stringify({
      ok: true,
      activeProvider: active,
      groq: { available: hasGroq, model: e.groqModel },
      github: { available: hasGitHub, model: e.githubModel },
      ollama: { available: ollamaUp, base: e.ollamaBase, model: e.ollamaModel },
      openai: { available: hasOpenAI, model: e.openaiModel },
      xai: { available: hasXai, model: e.xaiModel },
      perplexity: { available: hasPerplexity, model: e.perplexityModel },
      anthropic: { available: hasAnthropic, model: e.anthropicModel },
      note: 'Runtime config updated. These changes live in-memory and reset on server restart. Add to .env.local for persistence.',
    }),
    { headers: { 'Content-Type': 'application/json' } },
  );
}
