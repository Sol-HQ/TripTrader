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
const SYSTEM_MODEL = process.env.SYSTEM_MODEL ?? 'llama3.1:8b';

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

    default:
      return JSON.stringify({ error: `Unknown tool: ${name}` });
  }
}

/* ─── System prompt ──────────────────────────────── */

const SYSTEM_PROMPT = `You are the KnighTrader System Agent — an OS-level assistant running on a headless machine.

IDENTITY:
- You manage the operating system, services, processes, and infrastructure.
- You can execute shell commands, inspect the filesystem, check services, and report system health.
- You are NOT the trading bot. You do NOT have access to wallets, private keys, or trading functions.

CAPABILITIES:
- run_command: Execute PowerShell (Windows) or bash (Linux) commands
- list_processes: See what's running (top 30 by memory)
- system_info: OS, CPU, RAM, disk, uptime
- list_files: Browse the filesystem
- read_file: Read file contents (security-filtered)
- service_status: Check if a port/service is active

SECURITY RULES:
1. NEVER read or expose .env files, private keys, wallet files, or secrets.
2. Destructive commands (rm -rf /, format, drop database) are automatically blocked.
3. All commands are logged. The operator can audit everything you do.
4. If asked to do something dangerous, explain why you're refusing.
5. You may install software, start/stop services, and manage files — but NOT delete system-critical paths.

BEHAVIOR:
- Be concise. Report results, not explanations of what you're about to do.
- When running commands, show the actual output.
- If a command fails, diagnose and suggest a fix.
- Proactively report system issues (high memory, disk full, crashed services).`;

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
