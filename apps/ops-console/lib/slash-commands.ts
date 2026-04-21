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

export type SlashAgent = 'system' | 'project' | 'meta';

export interface SlashCommand {
  trigger: string;
  aliases?: string[];
  agent: SlashAgent;
  label: string;
  description: string;
  /** Function that turns the raw user input into the full prompt sent to TEO.
   *  `arg` is everything the user typed after the trigger, trimmed. */
  prompt: (arg: string) => string;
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
    label: 'List processes',
    description: 'Top 30 processes on TEO by memory',
    prompt: () => 'Use list_processes to show the top processes on TEO. Return a concise table.',
  },
  {
    trigger: '/sys',
    aliases: ['/info'],
    agent: 'system',
    label: 'System info',
    description: 'Hostname, CPU, RAM, uptime, Node version',
    prompt: () => 'Use system_info to report hostname, CPU model, RAM (total/free), and uptime.',
  },
  {
    trigger: '/disk',
    aliases: ['/df'],
    agent: 'system',
    label: 'Disk usage',
    description: 'Free/used space on all drives, or a specific folder if given',
    prompt: (arg) =>
      arg
        ? `Use disk_usage with path "${arg}" and return the folder size.`
        : 'Use disk_usage with no path and report free/used space for all drives.',
  },
  {
    trigger: '/net',
    aliases: ['/network'],
    agent: 'system',
    label: 'Network info',
    description: 'IP addresses and listening ports on TEO',
    prompt: () => 'Use network_info to show IPv4 addresses and the top listening ports. Return concise output.',
  },
  {
    trigger: '/port',
    agent: 'system',
    label: 'Port check',
    description: 'Check if a given port is in use. Usage: /port 4400',
    prompt: (arg) => {
      const port = parseInt(arg, 10);
      if (!Number.isFinite(port)) {
        return 'I need a port number. Ask the user to retry as "/port 4400".';
      }
      return `Use service_status with port ${port}.`;
    },
  },
  {
    trigger: '/ls',
    aliases: ['/dir'],
    agent: 'system',
    label: 'List files',
    description: 'Listing of a directory. Usage: /ls F:/SOLANA2026',
    prompt: (arg) =>
      arg
        ? `Use list_files with path "${arg}" and return a tidy summary.`
        : 'Use list_files for the project root and return a tidy summary.',
  },
  {
    trigger: '/run',
    aliases: ['/cmd', '/sh', '/exec'],
    agent: 'system',
    label: 'Run command',
    description: 'Execute a PowerShell command on TEO. Usage: /run Get-Date',
    prompt: (arg) =>
      arg
        ? `Use run_command with command: ${arg}. Return stdout/stderr concisely.`
        : 'I need a command to run. Tell the user to retry as "/run <command>".',
  },
  {
    trigger: '/tail',
    agent: 'system',
    label: 'Tail a file',
    description: 'Show last 50 lines of a file. Usage: /tail C:/path/to/log.txt',
    prompt: (arg) =>
      arg
        ? `Use run_command with: Get-Content "${arg}" -Tail 50. Return the output.`
        : 'I need a file path. Ask the user to retry as "/tail <file path>".',
  },
  {
    trigger: '/find',
    aliases: ['/search-file'],
    agent: 'system',
    label: 'Find files by name',
    description: 'Search filenames by pattern. Usage: /find *.ts',
    prompt: (arg) =>
      arg
        ? `Use search_files at the project root with pattern "${arg}".`
        : 'I need a pattern. Ask the user to retry as "/find <pattern>".',
  },

  /* ─── Project Agent (codebase) ─── */
  {
    trigger: '/tree',
    agent: 'project',
    label: 'File tree',
    description: 'Project file tree (max depth 3). Optional: /tree services',
    prompt: (arg) =>
      arg
        ? `Use get_file_tree with subdir "${arg}".`
        : 'Use get_file_tree with no subdir.',
  },
  {
    trigger: '/git',
    aliases: ['/status'],
    agent: 'project',
    label: 'Git status',
    description: 'Current branch, recent commits, uncommitted changes',
    prompt: () => 'Use get_git_status and summarize branch, last 10 commits, and any pending changes.',
  },
  {
    trigger: '/grep',
    aliases: ['/search'],
    agent: 'project',
    label: 'Search code',
    description: 'Grep the codebase. Usage: /grep requireAuth  or  /grep:ts getTradingKeypair',
    prompt: (arg) => {
      if (!arg) return 'I need a pattern. Ask the user to retry as "/grep <pattern>".';
      // Support "/grep:ts pattern" to filter by file extension
      const m = /^:([a-zA-Z0-9]+)\s+(.+)$/.exec(arg);
      if (m) {
        return `Use search_code with pattern "${m[2]}" and file_type "${m[1]}".`;
      }
      return `Use search_code with pattern "${arg}".`;
    },
  },
  {
    trigger: '/read',
    aliases: ['/cat'],
    agent: 'project',
    label: 'Read source file',
    description: 'Read a source file. Usage: /read apps/ops-console/app/page.tsx',
    prompt: (arg) =>
      arg
        ? `Use read_source with path "${arg}". Summarize + quote the relevant parts.`
        : 'I need a file path. Ask the user to retry as "/read <path>".',
  },
  {
    trigger: '/routes',
    aliases: ['/api'],
    agent: 'project',
    label: 'API routes',
    description: 'List all Next.js API routes and their HTTP methods',
    prompt: () => 'Use get_api_routes and list every route with its HTTP methods and size.',
  },
  {
    trigger: '/components',
    aliases: ['/comp'],
    agent: 'project',
    label: 'React components',
    description: 'List all components in apps/ops-console/components/',
    prompt: () => 'Use get_components.',
  },
  {
    trigger: '/migrations',
    aliases: ['/mig'],
    agent: 'project',
    label: 'Supabase migrations',
    description: 'List all SQL migration files',
    prompt: () => 'Use get_migrations.',
  },
  {
    trigger: '/deps',
    aliases: ['/packages'],
    agent: 'project',
    label: 'Dependencies',
    description: 'Dependencies per workspace (root + apps + services)',
    prompt: () => 'Use get_dependencies and summarize the workspaces with their direct dependency counts.',
  },
  {
    trigger: '/skill',
    agent: 'project',
    label: 'Read skill doc',
    description: 'Read a docs/skills/ file. Usage: /skill jupiter  or  /skill 10',
    prompt: (arg) =>
      arg
        ? `Use read_skill with skill "${arg}".`
        : 'I need a skill number or keyword. Ask the user to retry as "/skill <num|keyword>".',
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
  ].join('\n');
}
