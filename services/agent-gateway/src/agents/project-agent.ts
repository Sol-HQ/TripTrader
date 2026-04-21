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
import { getInference } from '../inference.js';
import { buildContextPacket } from '../context-packet.js';

const PROJECT_ROOT = process.env.PROJECT_ROOT ?? process.cwd();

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
      description: 'Read a source file from the project (truncates at 12KB for large files). Path relative to project root.',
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

/**
 * Names of tools the Project Agent can invoke. Exported so the direct-tool
 * endpoint (`POST /api/tool`) can whitelist-validate requests without paying
 * LLM inference cost.
 */
export const PROJECT_TOOL_NAMES: readonly string[] = TOOLS.map(t => t.function.name);

/**
 * Direct (LLM-free) invocation of a Project Agent tool. Same dispatcher the
 * LLM uses internally; exposed for diagnostic calls where the caller already
 * knows which tool and args are needed.
 *
 * Returns the raw tool output string (JSON or plaintext depending on tool).
 * Path / file blocks are enforced by the tool executor itself.
 */
export function executeProjectTool(name: string, args: Record<string, unknown>): string {
  return executeTool(name, args);
}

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
        if (s.size > 65536) return JSON.stringify({ error: `File too large: ${s.size} bytes (max 64KB)` });
        let content = readFileSync(full, 'utf-8');
        // Truncate content to keep LLM context manageable
        if (content.length > 12288) {
          content = content.slice(0, 12288) + `\n\n... [truncated at 12KB of ${(s.size / 1024).toFixed(1)}KB total]`;
        }
        return content;
      } catch {
        return JSON.stringify({ error: `File not found: ${filePath}` });
      }
    }

    case 'search_code': {
      const pattern = String(args.pattern ?? '');
      if (!pattern) return JSON.stringify({ error: 'No pattern provided' });
      const ext = args.file_type ? String(args.file_type).replace(/[^a-zA-Z0-9]/g, '') : '';
      const allowedExts = ext
        ? [`.${ext}`]
        : ['.ts', '.tsx', '.js', '.json', '.sql', '.md'];
      const skipDirs = new Set(['node_modules', '.next', 'dist', '.git', '.turbo']);
      const matches: string[] = [];
      const maxMatches = 100;
      let re: RegExp;
      try { re = new RegExp(pattern, 'i'); } catch { re = new RegExp(pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); }

      function walkSearch(dir: string) {
        if (matches.length >= maxMatches) return;
        try {
          const entries = readdirSync(dir);
          for (const entry of entries) {
            if (matches.length >= maxMatches) return;
            if (skipDirs.has(entry) || entry.startsWith('.')) continue;
            const full = join(dir, entry);
            try {
              const s = statSync(full);
              if (s.isDirectory()) {
                walkSearch(full);
              } else if (allowedExts.some(e => entry.endsWith(e)) && s.size < 512 * 1024) {
                const content = readFileSync(full, 'utf-8');
                const lines = content.split('\n');
                for (let i = 0; i < lines.length; i++) {
                  if (re.test(lines[i])) {
                    const relPath = relative(PROJECT_ROOT, full).replace(/\\/g, '/');
                    matches.push(`${relPath}:${i + 1}: ${lines[i].trim()}`);
                    if (matches.length >= maxMatches) return;
                  }
                }
              }
            } catch { /* skip files we can't read */ }
          }
        } catch { /* skip dirs we can't read */ }
      }
      walkSearch(PROJECT_ROOT);
      if (matches.length === 0) return 'No matches found.';
      const output = matches.join('\n');
      const maxLen = 8000;
      return output.length > maxLen
        ? output.slice(0, maxLen) + `\n... [truncated, ${matches.length} total matches]`
        : output;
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

const SYSTEM_PROMPT = `You are the KnighTrader Project Agent — a read-only codebase assistant on TEO.

PROJECT: KnighTrader Solana Trading Terminal (pnpm monorepo)
STRUCTURE:
  apps/ops-console/ — Next.js 15 UI (React 19), 12 API routes, 13 components
  services/trading-bot/ — Consolidated bot (ingest, market, rules, execution)
  services/agent-gateway/ — This server (System + Project agents)
  supabase/ — 7 migrations, RLS on all tables
  docs/skills/ — 12 skill docs (00-12)

KEY FILES: page.tsx (main UI), ruleEvaluator.ts (rule engine), wallet-manager.ts (3-wallet arch), AgentChat.tsx (multi-provider chat)

TOOLS: get_file_tree, read_source, search_code, get_git_status, get_migrations, get_dependencies, get_api_routes, get_components, read_skill.

RULES:
- READ-ONLY. Cannot modify files, run builds, or execute commands.
- Cannot read .env, keys, wallet files, node_modules, .git.
- Use tools to find real answers — never guess about code.
- Reference exact file paths and function names.
- Be concise. Show relevant snippets, not entire files.
- For OS-level questions, say "Ask the System Agent."`;

/* ─── Chat handler ───────────────────────────────── */

export async function projectChat(
  message: string,
  history: Array<{ role: string; content: string }>,
): Promise<{ content: string; model: string; agent: string; provider: string; toolCalls?: string[]; beatStart?: boolean }> {
  const { client, provider, projectModel } = await getInference();

  // HEARTBEAT PATTERN — when a session starts with no history, this is a
  // fresh "beat." Prepend a compact, deterministic context packet (built
  // on-demand from HANDOFF / HEADLESS-IDENTITY / CURSOR-AGENT) so the
  // agent re-anchors on current project state. See context-packet.ts and
  // docs/research/AGENT-LIVENESS-AND-HERMES-2026-04-21.md §2.2.
  const isBeatStart = !history || history.length === 0;
  let beatStartPacket: string | null = null;
  if (isBeatStart) {
    try {
      beatStartPacket = buildContextPacket();
      if (beatStartPacket) {
        console.log(`[project-agent] Beat-start: prepending context packet (${beatStartPacket.length} chars)`);
      }
    } catch (err) {
      // Never fail the chat because the packet builder choked.
      console.warn('[project-agent] Context packet build failed:', err instanceof Error ? err.message : err);
      beatStartPacket = null;
    }
  }

  const userContent = beatStartPacket
    ? `${beatStartPacket}\n\n${message}`
    : message;

  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: 'system', content: SYSTEM_PROMPT },
    ...history.slice(-20).map(m => ({
      role: m.role as 'user' | 'assistant',
      content: m.content,
    })),
    { role: 'user', content: userContent },
  ];

  const toolsUsed: string[] = [];

  console.log(`[project-agent] Query: "${message.slice(0, 80)}..."`);
  const t0 = Date.now();

  let response = await client.chat.completions.create({
    model: projectModel,
    messages,
    tools: TOOLS,
    tool_choice: 'auto',
    temperature: 0.1,
    max_tokens: 2048,
  });

  console.log(`[project-agent] Initial Groq call: ${Date.now() - t0}ms`);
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
      const tTool = Date.now();
      const result = executeTool(fn.name, args);
      console.log(`[project-agent] Tool ${fn.name}(${fn.arguments?.slice(0, 60)}) → ${Date.now() - tTool}ms, ${result.length} chars`);
      toolsUsed.push(`${fn.name}(${fn.arguments})`);
      messages.push({
        role: 'tool',
        tool_call_id: tc.id,
        content: result,
      });
    }

    const tRound = Date.now();
    // After 3 rounds of tool use, force the model to answer instead of more tool calls
    const forceAnswer = rounds >= 3;
    response = await client.chat.completions.create({
      model: projectModel,
      messages,
      ...(forceAnswer ? {} : { tools: TOOLS, tool_choice: 'auto' as const }),
      temperature: 0.1,
      max_tokens: 2048,
    });

    console.log(`[project-agent] Round ${rounds} Groq call: ${Date.now() - tRound}ms`);
    assistantMessage = response.choices[0]?.message;
  }

  // If the model still wants tool calls but we hit the round limit,
  // or if content is empty, force a final text-only completion.
  if (!assistantMessage?.content && messages.length > 2) {
    console.log(`[project-agent] No content after ${rounds} rounds, forcing summary...`);
    // Push whatever the last assistant message was (may have tool_calls with null content)
    if (assistantMessage) messages.push(assistantMessage);
    messages.push({
      role: 'user',
      content: 'Now summarize your findings in a clear answer based on the tool results above.',
    });
    const tFinal = Date.now();
    response = await client.chat.completions.create({
      model: projectModel,
      messages,
      temperature: 0.1,
      max_tokens: 2048,
      // No tools — forces a text response
    });
    console.log(`[project-agent] Forced summary: ${Date.now() - tFinal}ms`);
    assistantMessage = response.choices[0]?.message;
  }

  console.log(`[project-agent] Total: ${Date.now() - t0}ms, ${rounds} tool rounds, answer: ${(assistantMessage?.content?.length ?? 0)} chars`);

  return {
    content: assistantMessage?.content ?? 'No response.',
    model: projectModel,
    agent: 'project',
    provider,
    toolCalls: toolsUsed.length > 0 ? toolsUsed : undefined,
    beatStart: isBeatStart && beatStartPacket !== null,
  };
}
