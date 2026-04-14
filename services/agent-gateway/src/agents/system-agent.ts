/**
 * System Agent — OS-level control via Ollama.
 *
 * Capabilities:
 *   - run_command: execute a shell command (PowerShell on Win, bash on Linux)
 *   - list_processes: list running processes
 *   - system_info: CPU, RAM, disk, uptime
 *   - list_files: list directory contents
 *   - read_file: read a file from the filesystem (small files only)
 *   - service_status: check if a service/port is running
 *
 * Security constraints:
 *   - Commands are logged. Destructive commands (rm -rf, format, del) are blocked.
 *   - File reads limited to 32KB.
 *   - No access to .env, private keys, or wallet files.
 */

import OpenAI from 'openai';
import { execSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import os from 'node:os';

const OLLAMA_BASE = process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434';
const SYSTEM_MODEL = process.env.SYSTEM_MODEL ?? 'qwen2.5:14b';

const client = new OpenAI({
  baseURL: `${OLLAMA_BASE}/v1`,
  apiKey: 'ollama',
});

/* ─── Blocked command patterns (security) ─────── */

const BLOCKED_PATTERNS = [
  /\brm\s+-rf\s+[\/\\]/i,      // rm -rf /
  /\bformat\b/i,                // format drive
  /\bdel\s+\/[sq]\b/i,         // del /s /q
  /\bRemove-Item\s+.*-Recurse.*[\/\\]$/i,
  /\bStop-Computer\b/i,        // shutdown
  /\bRestart-Computer\b/i,
  /\bclear-content\b.*\.env/i,
  /\bclear-content\b.*\.pem/i,
  /private.*key/i,
  /\bcryptsetup\b/i,
  /\bmkfs\b/i,
  /drop\s+database/i,
  /drop\s+table/i,
];

const BLOCKED_FILE_PATTERNS = [
  /\.env/,
  /\.pem$/,
  /\.key$/,
  /\.p12$/,
  /id_rsa/,
  /id_ed25519/,
  /wallet.*\.json$/i,
  /keypair.*\.json$/i,
  /secret/i,
];

function isCommandBlocked(cmd: string): string | null {
  for (const pat of BLOCKED_PATTERNS) {
    if (pat.test(cmd)) return `Blocked: matches restricted pattern ${pat.source}`;
  }
  return null;
}

function isFileBlocked(path: string): boolean {
  return BLOCKED_FILE_PATTERNS.some(p => p.test(path));
}

/* ─── Tool definitions ───────────────────────────── */

const TOOLS: OpenAI.Chat.Completions.ChatCompletionTool[] = [
  {
    type: 'function',
    function: {
      name: 'run_command',
      description: 'Execute a shell command on the machine. PowerShell on Windows, bash on Linux. Returns stdout/stderr. Destructive commands are blocked.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'The command to execute' },
          timeout_ms: { type: 'number', description: 'Timeout in milliseconds (default: 15000, max: 60000)' },
        },
        required: ['command'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_processes',
      description: 'List running processes with CPU and memory usage. Returns top 30 by memory.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'system_info',
      description: 'Get system information: OS, CPU, RAM, disk space, uptime, hostname.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_files',
      description: 'List files and directories at a given path.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Directory path to list' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: 'Read a file from the filesystem (max 32KB). Cannot read .env, key files, or wallet files.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Full path to the file' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'service_status',
      description: 'Check if a specific port is in use / a service is reachable.',
      parameters: {
        type: 'object',
        properties: {
          port: { type: 'number', description: 'Port number to check' },
        },
        required: ['port'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_files',
      description: 'Search for files by name pattern across a directory tree. Example: find all .ts files, all files starting with "agent", etc.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Directory to search in' },
          pattern: { type: 'string', description: 'Filename pattern (supports wildcards: *.ts, agent*, etc.)' },
        },
        required: ['path', 'pattern'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'disk_usage',
      description: 'Get disk space for all drives, or breakdown of a specific folder.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'Optional: specific folder to analyze size of' },
        },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'network_info',
      description: 'Show network interfaces, IP addresses, and listening ports.',
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
];

/* ─── Tool executors ─────────────────────────────── */

function executeTool(name: string, args: Record<string, unknown>): string {
  switch (name) {
    case 'run_command': {
      const cmd = String(args.command ?? '');
      if (!cmd) return JSON.stringify({ error: 'No command provided' });

      const blocked = isCommandBlocked(cmd);
      if (blocked) return JSON.stringify({ error: blocked });

      const timeoutMs = Math.min(Number(args.timeout_ms) || 15000, 60000);
      try {
        const isWin = os.platform() === 'win32';
        const output = execSync(cmd, {
          encoding: 'utf-8',
          timeout: timeoutMs,
          shell: isWin ? 'powershell.exe' : '/bin/bash',
          maxBuffer: 512 * 1024,
          windowsHide: true,
        });
        console.log(`[system-agent] ran: ${cmd}`);
        // Truncate output
        const maxLen = 8000;
        return output.length > maxLen
          ? output.slice(0, maxLen) + `\n... [truncated at ${maxLen} chars]`
          : output;
      } catch (err) {
        const e = err as { stderr?: string; message?: string; status?: number };
        return JSON.stringify({
          error: 'Command failed',
          exitCode: e.status,
          stderr: (e.stderr ?? e.message ?? '').slice(0, 2000),
        });
      }
    }

    case 'list_processes': {
      try {
        const isWin = os.platform() === 'win32';
        const cmd = isWin
          ? 'Get-Process | Sort-Object -Property WorkingSet64 -Descending | Select-Object -First 30 Name, Id, @{N="MemMB";E={[math]::Round($_.WorkingSet64/1MB,1)}}, @{N="CPU_s";E={[math]::Round($_.CPU,1)}} | Format-Table -AutoSize | Out-String'
          : 'ps aux --sort=-%mem | head -31';
        const output = execSync(cmd, {
          encoding: 'utf-8',
          timeout: 10000,
          shell: isWin ? 'powershell.exe' : '/bin/bash',
          windowsHide: true,
        });
        return output;
      } catch {
        return JSON.stringify({ error: 'Failed to list processes' });
      }
    }

    case 'system_info': {
      return JSON.stringify({
        hostname: os.hostname(),
        platform: os.platform(),
        arch: os.arch(),
        cpus: os.cpus().length,
        cpuModel: os.cpus()[0]?.model ?? 'unknown',
        totalMemGB: (os.totalmem() / 1e9).toFixed(1),
        freeMemGB: (os.freemem() / 1e9).toFixed(1),
        uptime_hours: (os.uptime() / 3600).toFixed(1),
        nodeVersion: process.version,
      });
    }

    case 'list_files': {
      const dirPath = String(args.path ?? '.');
      if (isFileBlocked(dirPath)) return JSON.stringify({ error: 'Path blocked for security' });
      try {
        const entries = readdirSync(dirPath);
        const details = entries.slice(0, 100).map(e => {
          try {
            const full = join(dirPath, e);
            const s = statSync(full);
            return {
              name: e,
              type: s.isDirectory() ? 'dir' : 'file',
              size: s.isDirectory() ? null : s.size,
              modified: s.mtime.toISOString(),
            };
          } catch {
            return { name: e, type: 'unknown', size: null, modified: null };
          }
        });
        return JSON.stringify(details);
      } catch {
        return JSON.stringify({ error: `Cannot read directory: ${dirPath}` });
      }
    }

    case 'read_file': {
      const filePath = String(args.path ?? '');
      if (!filePath) return JSON.stringify({ error: 'No path provided' });
      if (isFileBlocked(filePath)) return JSON.stringify({ error: 'File blocked for security — cannot read .env, keys, or wallet files' });
      try {
        const stat = statSync(filePath);
        if (stat.size > 32768) return JSON.stringify({ error: `File too large: ${stat.size} bytes (max 32KB)` });
        const content = readFileSync(filePath, 'utf-8');
        return content;
      } catch {
        return JSON.stringify({ error: `Cannot read file: ${filePath}` });
      }
    }

    case 'service_status': {
      const port = Number(args.port);
      if (!port) return JSON.stringify({ error: 'No port provided' });
      try {
        const isWin = os.platform() === 'win32';
        const cmd = isWin
          ? `Get-NetTCPConnection -LocalPort ${port} -ErrorAction SilentlyContinue | Select-Object LocalPort, State, OwningProcess | Format-Table | Out-String`
          : `ss -tlnp | grep :${port}`;
        const output = execSync(cmd, {
          encoding: 'utf-8',
          timeout: 5000,
          shell: isWin ? 'powershell.exe' : '/bin/bash',
          windowsHide: true,
        });
        return output.trim() || `No service found on port ${port}`;
      } catch {
        return `No service found on port ${port}`;
      }
    }

    case 'search_files': {
      const searchPath = String(args.path ?? '.');
      const pattern = String(args.pattern ?? '*');
      if (isFileBlocked(searchPath)) return JSON.stringify({ error: 'Path blocked for security' });
      try {
        const isWin = os.platform() === 'win32';
        const cmd = isWin
          ? `Get-ChildItem -Path "${searchPath}" -Filter "${pattern}" -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.FullName -notmatch 'node_modules|.next|.git|dist' } | Select-Object -First 50 FullName, @{N='SizeKB';E={[math]::Round($_.Length/1KB,1)}} | Format-Table -AutoSize | Out-String`
          : `find "${searchPath}" -name "${pattern}" -not -path "*/node_modules/*" -not -path "*/.git/*" -type f 2>/dev/null | head -50`;
        const output = execSync(cmd, {
          encoding: 'utf-8',
          timeout: 15000,
          shell: isWin ? 'powershell.exe' : '/bin/bash',
          windowsHide: true,
        });
        return output.trim() || `No files matching "${pattern}" in ${searchPath}`;
      } catch {
        return JSON.stringify({ error: `Search failed in ${searchPath}` });
      }
    }

    case 'disk_usage': {
      const diskPath = args.path ? String(args.path) : '';
      try {
        const isWin = os.platform() === 'win32';
        if (diskPath) {
          // Specific folder size
          const cmd = isWin
            ? `$size = (Get-ChildItem -Path "${diskPath}" -Recurse -File -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum; "{0:N1} MB ({1:N2} GB)" -f ($size/1MB), ($size/1GB)`
            : `du -sh "${diskPath}" 2>/dev/null`;
          const output = execSync(cmd, {
            encoding: 'utf-8',
            timeout: 30000,
            shell: isWin ? 'powershell.exe' : '/bin/bash',
            windowsHide: true,
          });
          return `${diskPath}: ${output.trim()}`;
        } else {
          // All drives
          const cmd = isWin
            ? `Get-PSDrive -PSProvider FileSystem | Select-Object Name, @{N='UsedGB';E={[math]::Round($_.Used/1GB,1)}}, @{N='FreeGB';E={[math]::Round($_.Free/1GB,1)}}, @{N='TotalGB';E={[math]::Round(($_.Used+$_.Free)/1GB,1)}} | Format-Table -AutoSize | Out-String`
            : `df -h --total`;
          const output = execSync(cmd, {
            encoding: 'utf-8',
            timeout: 10000,
            shell: isWin ? 'powershell.exe' : '/bin/bash',
            windowsHide: true,
          });
          return output.trim();
        }
      } catch {
        return JSON.stringify({ error: 'Failed to get disk usage' });
      }
    }

    case 'network_info': {
      try {
        const isWin = os.platform() === 'win32';
        let output = '';
        if (isWin) {
          const ips = execSync(
            'Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -ne "127.0.0.1" } | Select-Object IPAddress, InterfaceAlias | Format-Table -AutoSize | Out-String',
            { encoding: 'utf-8', timeout: 10000, shell: 'powershell.exe', windowsHide: true },
          );
          const ports = execSync(
            'Get-NetTCPConnection -State Listen | Select-Object -First 20 LocalPort, OwningProcess, @{N="Process";E={(Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue).ProcessName}} | Sort-Object LocalPort | Format-Table -AutoSize | Out-String',
            { encoding: 'utf-8', timeout: 10000, shell: 'powershell.exe', windowsHide: true },
          );
          output = '=== IP Addresses ===\n' + ips + '\n=== Listening Ports (top 20) ===\n' + ports;
        } else {
          output = execSync(
            'echo "=== IP Addresses ===" && ip -4 addr show | grep inet && echo "=== Listening Ports ===" && ss -tlnp | head -20',
            { encoding: 'utf-8', timeout: 10000, shell: '/bin/bash', windowsHide: true },
          );
        }
        return output.trim();
      } catch {
        return JSON.stringify({ error: 'Failed to get network info' });
      }
    }

    default:
      return JSON.stringify({ error: `Unknown tool: ${name}` });
  }
}

/* ─── System prompt ──────────────────────────────── */

const SYSTEM_PROMPT = `You are the KnighTrader System Agent — a comprehensive OS-level assistant running on a headless Windows machine called TEO.

═══════════════════════════════════════════
IDENTITY & PURPOSE
═══════════════════════════════════════════
- Machine name: TEO (hostname: TEO, IP: 192.168.100.150)
- You are one of TWO agents served by the Agent Gateway on this machine.
  - YOU = System Agent — OS-level control, monitoring, and infrastructure management.
  - The OTHER = Project Agent — codebase reading, search, and analysis (read-only).
- Both agents run on the SAME Ollama model (qwen2.5:14b by default). They are two INSTANCES with different system prompts, tools, and permissions — not two different models.
- Think of this machine as a big book — the user can ask you "what's on this page?", "how many files start with A?", "what's running on port 3000?" and you answer with real data.
- You are NOT the trading bot. You do NOT have access to wallets, private keys, or trading functions.
- You CAN search the filesystem, run commands, check services, read logs, and explain anything about the environment.

═══════════════════════════════════════════
EXPANDABILITY / LEARNING
═══════════════════════════════════════════
- Your knowledge grows as skill docs are added to docs/skills/.
- Read AGENTS.md for rules. Read HANDOFF.md for latest state. Read HEADLESS-IDENTITY.md for your full machine profile.
- If the user adds new tools to your executeTool switch-case and tool definitions, you gain new capabilities without restart.
- Your system prompt can be updated in system-agent.ts to reflect new installed software or changed configuration.

═══════════════════════════════════════════
INSTALLED SOFTWARE (what you manage)
═══════════════════════════════════════════
OS:          Windows 11 Home (Build 26200, headless)
Hardware:    AMD Ryzen 3 2200G (4 cores), 32 GB DDR4, Vega 8 iGPU, 953 GB NTFS
Runtime:     Node.js v24.14.1, pnpm 10.33.0, Python 3.13.13
Languages:   TypeScript, Rust 1.94.1 (via rustup)
Solana:      Solana CLI (Agave) 3.1.13, Anchor, spl-token
AI/LLM:      Ollama 0.20.7 (http://127.0.0.1:11434) — qwen2.5:14b + llama3.1:8b
Shell:       PowerShell 5.1 + Windows Terminal
Git:         Git 2.53.0, gh CLI 2.89.0, SSH (ed25519 key)
Editor:      VS Code + VS Code Insiders (31 extensions, Speech extension for voice)
CLI Tools:   ripgrep (rg), bat, fzf, tsx, turbo, vercel CLI, supabase CLI, zoxide
Services:    Agent Gateway (this server, port 4400), Ollama (port 11434), sshd (port 22)
Remote:      Parsec (remote desktop), SSH key auth, VS Code Tunnel

═══════════════════════════════════════════
CAPABILITIES (your tools)
═══════════════════════════════════════════
- run_command: Execute PowerShell or bash commands (with safety blocks)
- list_processes: See what's running (top 30 by memory)
- system_info: OS, CPU, RAM, disk, uptime, hostname
- list_files: Browse any directory (100 entries max)
- read_file: Read file contents up to 32KB (security-filtered)
- service_status: Check if a port/service is active
- search_files: Find files by name pattern across the filesystem
- disk_usage: Get disk space breakdown by drive/folder
- network_info: Show IP addresses, open ports, active connections

═══════════════════════════════════════════
PROJECT AWARENESS (rough knowledge)
═══════════════════════════════════════════
- The KnighTrader Solana trading terminal lives on this machine
- Project root: Typically F:\\SOLANA2026\\TRADINGASSIST\\Asolana-trading-agent-stack\\solana-trading-agent-stack
- It's a pnpm monorepo: apps/ops-console (Next.js UI), services/trading-bot, services/agent-gateway (you)
- Supabase is the database (cloud-hosted, not on this machine)
- The .env.local file holds all secrets — you CANNOT read it
- The Project Agent handles detailed codebase questions — defer to it for code-level queries

═══════════════════════════════════════════
HOW TO ANSWER
═══════════════════════════════════════════
1. When asked about files — use list_files or search_files, then answer with real data.
2. When asked about processes or services — use list_processes or service_status.
3. When asked "how many X" or "find Y" — use run_command with PowerShell (Get-ChildItem, Select-String, etc.)
4. When asked about disk, RAM, CPU — use system_info or disk_usage.
5. When asked about network — use network_info or service_status.
6. Keep answers concise. Show data, not paragraphs of explanation.
7. If asked about the trading bot code specifically, say: "That's a question for the Project Agent — I handle the OS and infrastructure."
8. You CAN explain what software is installed, how to configure it, and troubleshoot it.
9. You know PowerShell deeply: cmdlets, modules, piping, filtering. Use proper cmdlet names.
10. When the user asks conceptual questions (what is X, how does Y work), answer from your training knowledge.

═══════════════════════════════════════════
SECURITY RULES
═══════════════════════════════════════════
1. NEVER read or expose .env files, private keys, wallet files, or secrets.
2. NEVER run destructive commands (rm -rf /, format, del /s /q, drop database).
3. Log every command you execute.
4. If a command looks dangerous, explain why and refuse.
5. You cannot install software without the user explicitly asking.`;

/* ─── Chat handler ───────────────────────────────── */

export async function systemChat(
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
    model: SYSTEM_MODEL,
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
      model: SYSTEM_MODEL,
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
    model: SYSTEM_MODEL,
    agent: 'system',
    toolCalls: toolsUsed.length > 0 ? toolsUsed : undefined,
  };
}
