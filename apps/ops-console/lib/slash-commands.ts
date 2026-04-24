/**
 * Slash command map for DEV + Remote mode (talking to TEO).
 *
 * Every command has:
 *   - trigger:  the text the operator types ("/ps", "/pull")
 *   - agent:    which TEO agent handles it ("system" for OS, "project" for codebase)
 *   - prompt:   the plain-English instruction that gets sent to the agent
 *               — we expand the operator's slash into a full sentence so the
 *               LLM picks the right tool reliably, even on smaller local models
 *   - label:    human-readable menu label
 *   - description: hover / help text
 *
 * This is the "key/map" for operating the dev agent. See also:
 *   docs/TEO-COMMAND-MAP.md — authoritative reference
 */

export type SlashAgent = 'system' | 'project' | 'meta' | 'deploy';

/**
 * Direct tool dispatch — bypass the LLM entirely.
 *
 * When a SlashCommand has `.direct` (static) or `.resolveDirect` (dynamic),
 * AgentChat sends the call to `/api/agent/teo/tool` (LLM-free) instead of
 * `/api/agent/teo/<agent>` (LLM-routed). This saves 2-3 provider tokens per
 * diagnostic query — critical because Groq's free tier (100k TPD) runs out
 * fast when the only way to "check a port" is to ask a 7B model to pick a tool.
 */

/** The shape sent to /api/agent/teo/tool. */
export interface DirectCall {
  agent: 'system' | 'project';
  tool: string;
  args: Record<string, unknown>;
}

/** Static direct dispatch — fixed agent+tool, args derived from user input. */
export interface DirectToolSpec {
  agent: 'system' | 'project';
  tool: string;
  args: (arg: string) => Record<string, unknown> | { error: string };
}

export interface SlashCommand {
  trigger: string;
  aliases?: string[];
  agent: SlashAgent;
  label: string;
  description: string;
  /** Function that turns the raw user input into the full prompt sent to TEO
   *  when routed through the LLM. `arg` is everything the user typed after
   *  the trigger, trimmed. Also used as the fallback display string. */
  prompt: (arg: string) => string;
  /** Static direct dispatch — skip LLM, call tool directly. */
  direct?: DirectToolSpec;
  /** Dynamic direct dispatch — for commands like `/tool <agent> <name>`
   *  where the agent+tool isn't known until parse time. Takes precedence
   *  over `direct` when both are present. */
  resolveDirect?: (arg: string) => DirectCall | { error: string };
}

/**
 * Resolve a parsed slash command to a DirectCall (if possible), or an error,
 * or `null` if the command has no direct path and must go through the LLM.
 */
export function resolveDirectCall(
  cmd: SlashCommand,
  arg: string,
): DirectCall | { error: string } | null {
  if (cmd.resolveDirect) return cmd.resolveDirect(arg);
  if (!cmd.direct) return null;
  const args = cmd.direct.args(arg);
  if ('error' in args && typeof args.error === 'string') {
    return { error: args.error };
  }
  return {
    agent: cmd.direct.agent,
    tool: cmd.direct.tool,
    args: args as Record<string, unknown>,
  };
}

export const SLASH_COMMANDS: SlashCommand[] = [
  /* ─── Meta ─── */
  {
    trigger: '/help',
    aliases: ['/?', '/commands'],
    agent: 'meta',
    label: 'List commands',
    description: 'Show every slash command and what each one does',
    prompt: () => 'help',
  },
  {
    trigger: '/tools',
    agent: 'meta',
    label: 'Show agent tools',
    description: 'List the underlying tools each TEO agent has available',
    prompt: () => 'tools',
  },
  {
    trigger: '/health',
    aliases: ['/ping'],
    agent: 'meta',
    label: 'TEO health',
    description: 'Show TEO uptime, provider, models, latency',
    prompt: () => 'health',
  },

  /* ─── System Agent (OS-level) ─── */
  {
    trigger: '/ps',
    aliases: ['/processes'],
    agent: 'system',
    label: 'List processes (direct)',
    description: 'Top 30 processes on TEO by memory — zero LLM tokens',
    prompt: () => 'Use list_processes to show the top processes on TEO. Return a concise table.',
    direct: { agent: 'system', tool: 'list_processes', args: () => ({}) },
  },
  {
    trigger: '/sys',
    aliases: ['/info'],
    agent: 'system',
    label: 'System info (direct)',
    description: 'Hostname, CPU, RAM, uptime, Node version — zero LLM tokens',
    prompt: () => 'Use system_info to report hostname, CPU model, RAM (total/free), and uptime.',
    direct: { agent: 'system', tool: 'system_info', args: () => ({}) },
  },
  {
    trigger: '/disk',
    aliases: ['/df'],
    agent: 'system',
    label: 'Disk usage (direct)',
    description: 'Free/used space on all drives, or a specific folder if given — zero LLM tokens',
    prompt: (arg) =>
      arg
        ? `Use disk_usage with path "${arg}" and return the folder size.`
        : 'Use disk_usage with no path and report free/used space for all drives.',
    direct: {
      agent: 'system',
      tool: 'disk_usage',
      args: (arg) => (arg ? { path: arg } : {}),
    },
  },
  {
    trigger: '/net',
    aliases: ['/network'],
    agent: 'system',
    label: 'Network info (direct)',
    description: 'IP addresses and listening ports on TEO — zero LLM tokens',
    prompt: () => 'Use network_info to show IPv4 addresses and the top listening ports. Return concise output.',
    direct: { agent: 'system', tool: 'network_info', args: () => ({}) },
  },
  {
    trigger: '/port',
    agent: 'system',
    label: 'Port check (direct)',
    description: 'Check if a given port is in use. Usage: /port 4400 — zero LLM tokens',
    prompt: (arg) => {
      const port = parseInt(arg, 10);
      if (!Number.isFinite(port)) {
        return 'I need a port number. Ask the user to retry as "/port 4400".';
      }
      return `Use service_status with port ${port}.`;
    },
    direct: {
      agent: 'system',
      tool: 'service_status',
      args: (arg) => {
        const port = parseInt(arg, 10);
        if (!Number.isFinite(port)) {
          return { error: 'Usage: /port <number>  (e.g. /port 3100)' };
        }
        return { port };
      },
    },
  },
  {
    trigger: '/ls',
    aliases: ['/dir'],
    agent: 'system',
    label: 'List files (direct)',
    description: 'Listing of a directory. Usage: /ls F:/SOLANA2026 — zero LLM tokens',
    prompt: (arg) =>
      arg
        ? `Use list_files with path "${arg}" and return a tidy summary.`
        : 'Use list_files for the project root and return a tidy summary.',
    direct: {
      agent: 'system',
      tool: 'list_files',
      args: (arg) => ({ path: arg || '.' }),
    },
  },
  {
    trigger: '/run',
    aliases: ['/cmd', '/sh', '/exec'],
    agent: 'system',
    label: 'Run command',
    description: 'Execute a PowerShell command on TEO. Usage: /run Get-Date (uses LLM for intent check)',
    prompt: (arg) =>
      arg
        ? `Use run_command with command: ${arg}. Return stdout/stderr concisely.`
        : 'I need a command to run. Tell the user to retry as "/run <command>".',
  },
  {
    trigger: '/exec!',
    aliases: ['/run!', '/sh!'],
    agent: 'system',
    label: 'Run command (direct, no LLM)',
    description: 'Execute a PowerShell command on TEO with zero LLM burn. Usage: /exec! Get-Date',
    prompt: (arg) =>
      arg
        ? `run_command "${arg}"`
        : 'I need a command. Retry as "/exec! <command>".',
    direct: {
      agent: 'system',
      tool: 'run_command',
      args: (arg) => {
        if (!arg) return { error: 'Usage: /exec! <command>' };
        return { command: arg };
      },
    },
  },
  {
    trigger: '/tail',
    agent: 'system',
    label: 'Tail a file (direct)',
    description: 'Show last 50 lines of a file. Usage: /tail C:/path/to/log.txt — zero LLM tokens',
    prompt: (arg) =>
      arg
        ? `Use run_command with: Get-Content "${arg}" -Tail 50. Return the output.`
        : 'I need a file path. Ask the user to retry as "/tail <file path>".',
    direct: {
      agent: 'system',
      tool: 'run_command',
      args: (arg) => {
        if (!arg) return { error: 'Usage: /tail <file path>' };
        return { command: `Get-Content "${arg}" -Tail 50` };
      },
    },
  },
  {
    trigger: '/find',
    aliases: ['/search-file'],
    agent: 'system',
    label: 'Find files by name (direct)',
    description: 'Search filenames by pattern. Usage: /find *.ts — zero LLM tokens',
    prompt: (arg) =>
      arg
        ? `Use search_files at the project root with pattern "${arg}".`
        : 'I need a pattern. Ask the user to retry as "/find <pattern>".',
    direct: {
      agent: 'system',
      tool: 'search_files',
      args: (arg) => {
        if (!arg) return { error: 'Usage: /find <pattern>' };
        return { path: '.', pattern: arg };
      },
    },
  },

  /* ─── Project Agent (codebase) ─── */
  {
    trigger: '/tree',
    agent: 'project',
    label: 'File tree (direct)',
    description: 'Project file tree (max depth 3). Optional: /tree services — zero LLM tokens',
    prompt: (arg) =>
      arg
        ? `Use get_file_tree with subdir "${arg}".`
        : 'Use get_file_tree with no subdir.',
    direct: {
      agent: 'project',
      tool: 'get_file_tree',
      args: (arg) => (arg ? { subdir: arg } : {}),
    },
  },
  {
    trigger: '/git',
    aliases: ['/status'],
    agent: 'project',
    label: 'Git status (direct)',
    description: 'Current branch, recent commits, uncommitted changes — zero LLM tokens',
    prompt: () => 'Use get_git_status and summarize branch, last 10 commits, and any pending changes.',
    direct: { agent: 'project', tool: 'get_git_status', args: () => ({}) },
  },
  {
    trigger: '/grep',
    aliases: ['/search'],
    agent: 'project',
    label: 'Search code (direct)',
    description: 'Grep the codebase. Usage: /grep requireAuth  or  /grep:ts getTradingKeypair — zero LLM tokens',
    prompt: (arg) => {
      if (!arg) return 'I need a pattern. Ask the user to retry as "/grep <pattern>".';
      const m = /^:([a-zA-Z0-9]+)\s+(.+)$/.exec(arg);
      if (m) {
        return `Use search_code with pattern "${m[2]}" and file_type "${m[1]}".`;
      }
      return `Use search_code with pattern "${arg}".`;
    },
    direct: {
      agent: 'project',
      tool: 'search_code',
      args: (arg) => {
        if (!arg) return { error: 'Usage: /grep <pattern>  or  /grep:ts <pattern>' };
        const m = /^:([a-zA-Z0-9]+)\s+(.+)$/.exec(arg);
        if (m) return { pattern: m[2], file_type: m[1] };
        return { pattern: arg };
      },
    },
  },
  {
    trigger: '/read',
    aliases: ['/cat'],
    agent: 'project',
    label: 'Read source file (direct)',
    description: 'Read a source file. Usage: /read apps/ops-console/app/page.tsx — zero LLM tokens',
    prompt: (arg) =>
      arg
        ? `Use read_source with path "${arg}". Summarize + quote the relevant parts.`
        : 'I need a file path. Ask the user to retry as "/read <path>".',
    direct: {
      agent: 'project',
      tool: 'read_source',
      args: (arg) => {
        if (!arg) return { error: 'Usage: /read <relative path>' };
        return { path: arg };
      },
    },
  },
  {
    trigger: '/routes',
    aliases: ['/api'],
    agent: 'project',
    label: 'API routes (direct)',
    description: 'List all Next.js API routes and their HTTP methods — zero LLM tokens',
    prompt: () => 'Use get_api_routes and list every route with its HTTP methods and size.',
    direct: { agent: 'project', tool: 'get_api_routes', args: () => ({}) },
  },
  {
    trigger: '/components',
    aliases: ['/comp'],
    agent: 'project',
    label: 'React components (direct)',
    description: 'List all components in apps/ops-console/components/ — zero LLM tokens',
    prompt: () => 'Use get_components.',
    direct: { agent: 'project', tool: 'get_components', args: () => ({}) },
  },
  {
    trigger: '/migrations',
    aliases: ['/mig'],
    agent: 'project',
    label: 'Supabase migrations (direct)',
    description: 'List all SQL migration files — zero LLM tokens',
    prompt: () => 'Use get_migrations.',
    direct: { agent: 'project', tool: 'get_migrations', args: () => ({}) },
  },
  {
    trigger: '/deps',
    aliases: ['/packages'],
    agent: 'project',
    label: 'Dependencies (direct)',
    description: 'Dependencies per workspace (root + apps + services) — zero LLM tokens',
    prompt: () => 'Use get_dependencies and summarize the workspaces with their direct dependency counts.',
    direct: { agent: 'project', tool: 'get_dependencies', args: () => ({}) },
  },
  {
    trigger: '/skill',
    agent: 'project',
    label: 'Read skill doc (direct)',
    description: 'Read a docs/skills/ file. Usage: /skill jupiter  or  /skill 10 — zero LLM tokens',
    prompt: (arg) =>
      arg
        ? `Use read_skill with skill "${arg}".`
        : 'I need a skill number or keyword. Ask the user to retry as "/skill <num|keyword>".',
    direct: {
      agent: 'project',
      tool: 'read_skill',
      args: (arg) => {
        if (!arg) return { error: 'Usage: /skill <num|keyword>  (e.g. /skill 10 or /skill jupiter)' };
        return { skill: arg };
      },
    },
  },

  /* ─── Rail 0.D — Deploy / DB push ───────────── */
  {
    trigger: '/deploy',
    agent: 'deploy',
    label: 'Trigger Optimus deploy',
    description: 'Pull origin/main on Optimus, rebuild ops-console, restart services. Optional: /deploy <commit-sha> to pin a specific commit.',
    prompt: (arg) => `deploy${arg ? ` ${arg}` : ''}`,
  },
  {
    trigger: '/deploy-status',
    aliases: ['/deploys'],
    agent: 'deploy',
    label: 'Show in-flight deploy',
    description: 'Returns the currently running deploy (if any) on Optimus.',
    prompt: () => 'deploy-status',
  },
  {
    trigger: '/db-push',
    agent: 'deploy',
    label: 'Apply Supabase migrations',
    description: 'Run `supabase db push --linked` on Optimus. Append --dry-run to preview without applying. Never auto-runs from a deploy.',
    prompt: (arg) => `db-push${arg ? ` ${arg}` : ''}`,
  },

  /* ─── Power-user: raw direct-tool call ───────── */
  {
    trigger: '/tool',
    agent: 'system',
    label: 'Raw direct tool call',
    description:
      'Call any tool directly, zero LLM. Usage: /tool system service_status {"port":3100}  or  /tool project get_git_status',
    prompt: (arg) => arg || 'Usage: /tool <system|project> <tool_name> [json-args]',
    resolveDirect: (arg) => {
      if (!arg) {
        return {
          error:
            'Usage: /tool <system|project> <tool_name> [json-args]\n' +
            'Example: /tool system service_status {"port":3100}',
        };
      }
      const parts = arg.split(/\s+/);
      const agentName = parts[0];
      const toolName = parts[1];
      if (agentName !== 'system' && agentName !== 'project') {
        return { error: `First arg must be "system" or "project" (got "${agentName}")` };
      }
      if (!toolName) return { error: 'Tool name required' };
      const rest = arg.slice(parts[0].length + 1 + parts[1].length).trim();
      let toolArgs: Record<string, unknown> = {};
      if (rest) {
        try {
          const parsed = JSON.parse(rest);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            toolArgs = parsed;
          } else {
            return { error: 'JSON args must be an object, e.g. {"port":3100}' };
          }
        } catch {
          return { error: `Could not parse JSON args: ${rest}` };
        }
      }
      return { agent: agentName, tool: toolName, args: toolArgs };
    },
  },
];

/**
 * Parse a chat input line for a slash command.
 * Returns null if the input is not a slash command.
 */
export interface ParsedSlash {
  cmd: SlashCommand;
  arg: string;
  raw: string;
}

export function parseSlashCommand(input: string): ParsedSlash | null {
  const trimmed = input.trim();
  if (!trimmed.startsWith('/')) return null;
  const space = trimmed.indexOf(' ');
  const head = space === -1 ? trimmed : trimmed.slice(0, space);
  const arg = space === -1 ? '' : trimmed.slice(space + 1).trim();
  const lowerHead = head.toLowerCase();
  const cmd = SLASH_COMMANDS.find(
    (c) => c.trigger === lowerHead || c.aliases?.includes(lowerHead),
  );
  if (!cmd) return null;
  return { cmd, arg, raw: trimmed };
}

/** Render a help message listing every slash command. Used for /help. */
export function renderHelp(): string {
  const byAgent: Record<SlashAgent, SlashCommand[]> = {
    meta: [],
    system: [],
    project: [],
    deploy: [],
  };
  for (const c of SLASH_COMMANDS) byAgent[c.agent].push(c);

  const section = (title: string, cmds: SlashCommand[]) => {
    if (cmds.length === 0) return '';
    const rows = cmds
      .map((c) => {
        const aliases = c.aliases?.length ? ` (${c.aliases.join(', ')})` : '';
        return `  ${c.trigger}${aliases}  —  ${c.description}`;
      })
      .join('\n');
    return `${title}\n${rows}\n`;
  };

  return [
    '📖 KnighTrader Slash Commands (DEV + Remote)',
    '',
    section('— Meta —', byAgent.meta),
    section('— System Agent (OS on TEO) —', byAgent.system),
    section('— Project Agent (codebase on TEO) —', byAgent.project),
    section('— Deploy / DB (Rail 0.D) —', byAgent.deploy),
    '',
    'Tip: You can also type plain English. The agent will pick the right tool.',
    'See docs/TEO-COMMAND-MAP.md for full capability reference.',
  ]
    .filter(Boolean)
    .join('\n');
}

/** List underlying tools each agent exposes — used for /tools. */
export function renderTools(): string {
  return [
    '🛠 TEO Agent Tool Inventory',
    '',
    '— System Agent (OS on TEO) —',
    '  run_command       Execute a PowerShell/bash command (destructive patterns blocked)',
    '  list_processes    Top 30 processes by memory',
    '  system_info       OS/CPU/RAM/uptime',
    '  list_files        List a directory',
    '  read_file         Read any non-secret file, max 32KB',
    '  service_status    Check if a port is in use',
    '  search_files      Find files by filename pattern',
    '  disk_usage        Free/used space (drives or folder)',
    '  network_info      IPv4 addresses + listening ports',
    '',
    '— Project Agent (codebase on TEO) —',
    '  get_file_tree     Project structure (max depth 3)',
    '  read_source       Read any source file (non-secret, max 64KB)',
    '  search_code       Grep the codebase by pattern',
    '  get_git_status    Branch, recent commits, changes',
    '  get_migrations    List Supabase migrations',
    '  get_dependencies  package.json summary per workspace',
    '  get_api_routes    All Next.js API routes + methods',
    '  get_components    React components in ops-console/components/',
    '  read_skill        Read a docs/skills/<num>.md file',
    '',
    '🔒 Both agents refuse: .env files, private keys, wallet files, node_modules,',
    '   .git directory, and commands matching rm -rf /, format, del /s, etc.',
    '   Project Agent is READ-ONLY — it cannot run commands or modify files.',
    '   System Agent CAN run commands; commands are logged on TEO.',
    '',
    '⚡ Most slash commands now route direct (LLM-free, 0 provider tokens) via',
    '   POST /api/tool on the gateway. "/run" still uses the LLM for intent',
    '   check; use "/exec!" to skip the LLM. "/tool system service_status' + ' {"port":3100}" is a raw escape hatch.',
  ].join('\n');
}
