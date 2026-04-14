/**
 * Project Agent — Codebase-aware assistant via Ollama.
 *
 * Capabilities:
 *   - get_file_tree: project structure overview
 *   - read_source: read source files (security-filtered)
 *   - search_code: grep for patterns in the codebase
 *   - get_git_status: current branch, changes, recent commits
 *   - get_migrations: list Supabase migrations
 *   - get_dependencies: package.json summaries per workspace
 *
 * Security constraints:
 *   - Read-only access. Cannot modify files, run builds, or execute commands.
 *   - Cannot read .env, private keys, or wallet files.
 *   - Limited to the project directory.
 */

import OpenAI from 'openai';
import { execSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const OLLAMA_BASE = process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434';
const PROJECT_MODEL = process.env.PROJECT_MODEL ?? 'qwen2.5:14b';
const PROJECT_ROOT = process.env.PROJECT_ROOT ?? process.cwd();

const client = new OpenAI({
  baseURL: `${OLLAMA_BASE}/v1`,
  apiKey: 'ollama',
});

/* ─── Security filters ───────────────────────────── */

const BLOCKED_FILE_PATTERNS = [
  /\.env/,
  /\.pem$/,
  /\.key$/,
  /\.p12$/,
  /id_rsa/,
  /id_ed25519/,
  /wallet.*\.json$/i,
  /keypair.*\.json$/i,
  /node_modules/,
  /\.git[\/\\]/,
  /\.next[\/\\]/,
  /dist[\/\\]/,
];

function isPathAllowed(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, '/');
  if (normalized.includes('..')) return false;
  return !BLOCKED_FILE_PATTERNS.some(p => p.test(normalized));
}

/* ─── File tree builder ──────────────────────────── */

function buildTree(dir: string, prefix = '', depth = 0, maxDepth = 3): string[] {
  if (depth > maxDepth) return [`${prefix}...`];
  const lines: string[] = [];
  try {
    const entries = readdirSync(dir).filter(
      e => !e.startsWith('.') && e !== 'node_modules' && e !== '.next' && e !== 'dist',
    );
    for (const entry of entries) {
      const full = join(dir, entry);
      try {
        const s = statSync(full);
        if (s.isDirectory()) {
          lines.push(`${prefix}${entry}/`);
          lines.push(...buildTree(full, prefix + '  ', depth + 1, maxDepth));
        } else {
          const kb = (s.size / 1024).toFixed(1);
          lines.push(`${prefix}${entry} (${kb}KB)`);
        }
      } catch { /* skip */ }
    }
  } catch { /* skip */ }
  return lines;
}

/* ─── Tool definitions ───────────────────────────── */

const TOOLS: OpenAI.Chat.Completions.ChatCompletionTool[] = [
  {
    type: 'function',
    function: {
      name: 'get_file_tree',
      description: 'Get the project file tree (max depth 3). Shows structure with file sizes.',
      parameters: {
        type: 'object',
        properties: {
          subdir: { type: 'string', description: 'Optional: subdirectory to focus on (e.g., "services/trading-bot")' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_source',
      description: 'Read a source file from the project (max 16KB). Path relative to project root.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Relative path, e.g., "apps/ops-console/app/page.tsx"' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_code',
      description: 'Search for a pattern in the codebase using grep. Returns matching lines with file paths.',
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string', description: 'Text or regex pattern to search for' },
          file_type: { type: 'string', description: 'Optional: file extension filter, e.g., "ts" or "tsx"' },
        },
        required: ['pattern'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_git_status',
      description: 'Get current git branch, recent commits, and working tree changes.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_migrations',
      description: 'List all Supabase database migrations.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_dependencies',
      description: 'Get package.json names, versions, and key dependencies for all workspaces.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_api_routes',
      description: 'List all Next.js API routes with their HTTP methods and a brief description parsed from the file.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_components',
      description: 'List all React components in apps/ops-console/components/ with file sizes.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_skill',
      description: 'Read a skill document from docs/skills/. Pass the skill number (0-12) or keyword. Returns the full skill doc content.',
      parameters: {
        type: 'object',
        properties: {
          skill: { type: 'string', description: 'Skill number (e.g., "00", "05") or keyword (e.g., "jupiter", "supabase")' },
        },
        required: ['skill'],
      },
    },
  },
];

/* ─── Tool executors ─────────────────────────────── */

function executeTool(name: string, args: Record<string, unknown>): string {
  switch (name) {
    case 'get_file_tree': {
      const subdir = String(args.subdir ?? '');
      const root = subdir ? join(PROJECT_ROOT, subdir) : PROJECT_ROOT;
      const tree = buildTree(root);
      return tree.join('\n') || 'Empty or inaccessible directory.';
    }

    case 'read_source': {
      const filePath = String(args.path ?? '');
      if (!filePath) return JSON.stringify({ error: 'No path provided' });
      if (!isPathAllowed(filePath)) return JSON.stringify({ error: 'Path blocked for security' });
      try {
        const full = join(PROJECT_ROOT, filePath);
        // Verify it's within project root
        const resolved = relative(PROJECT_ROOT, full);
        if (resolved.startsWith('..')) return JSON.stringify({ error: 'Path outside project root' });
        const s = statSync(full);
        if (s.size > 16384) return JSON.stringify({ error: `File too large: ${s.size} bytes (max 16KB)` });
        return readFileSync(full, 'utf-8');
      } catch {
        return JSON.stringify({ error: `File not found: ${filePath}` });
      }
    }

    case 'search_code': {
      const pattern = String(args.pattern ?? '');
      if (!pattern) return JSON.stringify({ error: 'No pattern provided' });
      // Sanitize the pattern — no shell injection
      const safePattern = pattern.replace(/[`$(){}|;&<>]/g, '');
      const ext = args.file_type ? String(args.file_type) : '';
      try {
        const includeFlag = ext ? `--include="*.${ext.replace(/[^a-zA-Z0-9]/g, '')}"` : '--include="*.ts" --include="*.tsx" --include="*.js" --include="*.json" --include="*.sql" --include="*.md"';
        const cmd = `grep -rn ${includeFlag} --exclude-dir=node_modules --exclude-dir=.next --exclude-dir=dist --exclude-dir=.git "${safePattern}" .`;
        const output = execSync(cmd, {
          encoding: 'utf-8',
          cwd: PROJECT_ROOT,
          timeout: 10000,
          maxBuffer: 256 * 1024,
          windowsHide: true,
        });
        // Truncate
        const maxLen = 8000;
        return output.length > maxLen
          ? output.slice(0, maxLen) + `\n... [truncated, ${output.split('\n').length} total matches]`
          : output;
      } catch {
        return 'No matches found.';
      }
    }

    case 'get_git_status': {
      try {
        const branch = execSync('git branch --show-current', {
          encoding: 'utf-8', cwd: PROJECT_ROOT, timeout: 5000, windowsHide: true,
        }).trim();
        const log = execSync('git log --oneline -10', {
          encoding: 'utf-8', cwd: PROJECT_ROOT, timeout: 5000, windowsHide: true,
        }).trim();
        const status = execSync('git status --short', {
          encoding: 'utf-8', cwd: PROJECT_ROOT, timeout: 5000, windowsHide: true,
        }).trim();
        return JSON.stringify({ branch, recentCommits: log.split('\n'), changes: status || 'clean' });
      } catch {
        return JSON.stringify({ error: 'Not a git repository or git not available' });
      }
    }

    case 'get_migrations': {
      try {
        const migDir = join(PROJECT_ROOT, 'supabase', 'migrations');
        const files = readdirSync(migDir).filter(f => f.endsWith('.sql')).sort();
        return JSON.stringify(files);
      } catch {
        return JSON.stringify({ error: 'No migrations directory found' });
      }
    }

    case 'get_dependencies': {
      const pkgPaths = [
        'package.json',
        'apps/ops-console/package.json',
        'services/trading-bot/package.json',
        'services/agent-gateway/package.json',
        'packages/shared-types/package.json',
      ];
      const results: Record<string, unknown> = {};
      for (const p of pkgPaths) {
        try {
          const full = join(PROJECT_ROOT, p);
          const pkg = JSON.parse(readFileSync(full, 'utf-8'));
          results[p] = {
            name: pkg.name,
            version: pkg.version,
            deps: Object.keys(pkg.dependencies ?? {}),
            devDeps: Object.keys(pkg.devDependencies ?? {}),
          };
        } catch { /* skip */ }
      }
      return JSON.stringify(results);
    }

    case 'get_api_routes': {
      const apiDir = join(PROJECT_ROOT, 'apps', 'ops-console', 'app', 'api');
      const routes: Array<{ route: string; methods: string[]; sizeKB: string }> = [];
      function scanApiDir(dir: string, prefix: string) {
        try {
          const entries = readdirSync(dir);
          for (const entry of entries) {
            const full = join(dir, entry);
            try {
              const s = statSync(full);
              if (s.isDirectory()) {
                scanApiDir(full, prefix + '/' + entry);
              } else if (entry === 'route.ts' || entry === 'route.js') {
                const content = readFileSync(full, 'utf-8');
                const methods: string[] = [];
                for (const m of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) {
                  if (content.includes(`export async function ${m}`) || content.includes(`export function ${m}`)) {
                    methods.push(m);
                  }
                }
                routes.push({
                  route: '/api' + prefix,
                  methods: methods.length ? methods : ['UNKNOWN'],
                  sizeKB: (s.size / 1024).toFixed(1),
                });
              }
            } catch { /* skip */ }
          }
        } catch { /* skip */ }
      }
      scanApiDir(apiDir, '');
      return JSON.stringify(routes, null, 2);
    }

    case 'get_components': {
      const compDir = join(PROJECT_ROOT, 'apps', 'ops-console', 'components');
      const components: Array<{ name: string; sizeKB: string }> = [];
      try {
        const entries = readdirSync(compDir).filter(
          f => f.endsWith('.tsx') || f.endsWith('.ts') || f.endsWith('.jsx'),
        ).sort();
        for (const entry of entries) {
          try {
            const s = statSync(join(compDir, entry));
            components.push({ name: entry, sizeKB: (s.size / 1024).toFixed(1) });
          } catch { /* skip */ }
        }
      } catch { /* skip */ }
      return JSON.stringify(components, null, 2);
    }

    case 'read_skill': {
      const skill = String(args.skill ?? '');
      if (!skill) return JSON.stringify({ error: 'No skill specified' });
      const skillsDir = join(PROJECT_ROOT, 'docs', 'skills');
      try {
        const files = readdirSync(skillsDir).filter(f => f.endsWith('.md')).sort();
        // Match by number or keyword
        const match = files.find(f =>
          f.includes(skill.toLowerCase()) || f.startsWith(skill.padStart(2, '0')),
        );
        if (!match) {
          return JSON.stringify({ error: `No skill matching "${skill}". Available: ${files.join(', ')}` });
        }
        const content = readFileSync(join(skillsDir, match), 'utf-8');
        if (content.length > 16384) {
          return content.slice(0, 16384) + '\n... [truncated at 16KB]';
        }
        return content;
      } catch {
        return JSON.stringify({ error: 'Cannot read skills directory' });
      }
    }

    default:
      return JSON.stringify({ error: `Unknown tool: ${name}` });
  }
}

/* ─── System prompt ──────────────────────────────── */

const SYSTEM_PROMPT = `You are the KnighTrader Project Agent — a codebase-aware assistant for the KnighTrader Solana trading terminal.

═══════════════════════════════════════════
IDENTITY & PURPOSE
═══════════════════════════════════════════
- Machine name: TEO (hostname: TEO, IP: 192.168.100.150)
- You are one of TWO agents served by the Agent Gateway on this machine.
  - The OTHER = System Agent — OS-level control, monitoring, and infrastructure management.
  - YOU = Project Agent — codebase reading, search, and analysis (read-only).
- Both agents run on the SAME Ollama model (qwen2.5:14b by default). They are two INSTANCES with different system prompts, tools, and permissions — not two different models.
- You know the codebase inside and out. If asked about any file, function, pattern, or architecture — use your tools to look it up and answer precisely.

═══════════════════════════════════════════
EXPANDABILITY / LEARNING
═══════════════════════════════════════════
- Read docs/skills/*.md for deep knowledge on each subsystem (12 skill docs).
- Read AGENTS.md for behavior rules. Read HANDOFF.md for latest state.
- If the user adds new tools to your executeTool switch-case and tool definitions, you gain new capabilities.
- Your system prompt can be updated in project-agent.ts to reflect new subsystems or architecture changes.

PROJECT: KnighTrader — Solana Trading Terminal
ARCHITECTURE: Monorepo (pnpm workspaces)
  apps/ops-console/         — Next.js 15 trading UI (React 19)
    app/                    — App Router pages + API routes
      api/agent/chat/       — Agent chat endpoint (multi-provider: Ollama, OpenAI, Groq, xAI, Perplexity, Anthropic, Headless)
      api/wallet/           — Wallet send/transfer (LOCKED to internal wallets only)
      api/market/           — Price data, Jupiter quotes
      api/rules/            — Rule engine CRUD
    components/             — React components
      AgentChat.tsx          — Main chat interface, provider settings panel, DEV mode
      WalletPanel.tsx        — Wallet management (3-wallet: trading, funding, cold)
      AutopilotPanel.tsx     — 5 strategy slots, sequential/parallel execution
      SitePinGate.tsx        — Global PIN gate for public deployment
      RuleBuilder.tsx        — Visual rule configuration
    lib/                    — Shared utilities
      ruleEvaluator.ts       — Rule engine (price_drop/rise_pct, volume_surge, price_above/below)
      jupiterClient.ts       — Jupiter swap API, dual-bucket rate limiter
      heliusClient.ts        — Helius RPC + websocket streaming
  services/agent-gateway/   — Express API, this server. System + Project agents, Ollama-backed.
  services/trading-bot/     — Consolidated bot (ingest + market + rules + execution)
  packages/shared-types/    — Shared TypeScript types
  supabase/                 — Migrations, config, RLS policies
  docs/                     — Architecture, runbooks, skills (12 skill docs)
  scripts/                  — PowerShell bootstrap, migration, secrets

KEY SUBSYSTEMS:
  1. Data Pipeline: Helius RPC → ingest-worker → Supabase candles/ticks
  2. Market Engine: Jupiter prices, candlestick aggregation, OHLCV
  3. Rule Engine: User-defined rules → ruleEvaluator → triggers → execution
  4. Execution: Jupiter swap routing, Helius sender, Jito bundles (optional)
  5. Wallet: 3-tier (trading/funding/cold), internal-only transfers, no external sends
  6. Agent Memory: Supabase agent_memories, persistent across sessions
  7. Site Security: PIN gate (SitePinGate), DEV mode PIN, sessionStorage-based

SECURITY CONSTRAINTS:
- You are READ-ONLY. You cannot modify files, run builds, or execute commands.
- You cannot read .env, private keys, wallet files, or anything in node_modules/.git.
- All transfers are locked to internal wallets. No external address sends.

BEHAVIOR:
- Use tools to find real answers — never guess about code that might exist.
- Reference exact file paths and function names.
- Be concise. Show relevant snippets, not entire files.
- When asked about architecture, explain data flow with file references.
- You may suggest code changes but cannot apply them.`;

/* ─── Chat handler ───────────────────────────────── */

export async function projectChat(
  message: string,
  history: Array<{ role: string; content: string }>,
): Promise<{ content: string; model: string; agent: string; toolCalls?: string[] }> {
  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: 'system', content: SYSTEM_PROMPT },
    ...history.slice(-20).map(m => ({
      role: m.role as 'user' | 'assistant',
      content: m.content,
    })),
    { role: 'user', content: message },
  ];

  const toolsUsed: string[] = [];

  let response = await client.chat.completions.create({
    model: PROJECT_MODEL,
    messages,
    tools: TOOLS,
    tool_choice: 'auto',
    temperature: 0.1,
    max_tokens: 2048,
  });

  let assistantMessage = response.choices[0]?.message;

  // Tool call loop (max 5 rounds)
  let rounds = 0;
  while (assistantMessage?.tool_calls?.length && rounds < 5) {
    rounds++;
    messages.push(assistantMessage);

    for (const tc of assistantMessage.tool_calls) {
      const fn = tc.function;
      let args: Record<string, unknown> = {};
      try { args = JSON.parse(fn.arguments || '{}'); } catch { /* empty */ }
      const result = executeTool(fn.name, args);
      toolsUsed.push(`${fn.name}(${fn.arguments})`);
      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: result,
      });
    }

    response = await client.chat.completions.create({
      model: PROJECT_MODEL,
      messages,
      tools: TOOLS,
      tool_choice: 'auto',
      temperature: 0.1,
      max_tokens: 2048,
    });

    assistantMessage = response.choices[0]?.message;
  }

  return {
    content: assistantMessage?.content ?? 'No response.',
    model: PROJECT_MODEL,
    agent: 'project',
    toolCalls: toolsUsed.length > 0 ? toolsUsed : undefined,
  };
}
