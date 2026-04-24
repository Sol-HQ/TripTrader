/**
 * Agent Gateway — Dual-agent API server for the headless machine.
 *
 * Two agents + one direct-tool endpoint:
 *   POST /api/system  — System Agent: full OS control (LLM-driven)
 *   POST /api/project — Project Agent: codebase access   (LLM-driven)
 *   POST /api/tool    — Direct tool invocation (LLM-free, zero token cost)
 *   GET  /api/health  — Health check (models, uptime, system info)
 *
 * All endpoints require: Authorization: Bearer <AGENT_GATEWAY_KEY>
 *
 * Runs on the headless machine (TEO), accessible from anywhere via LAN or tunnel.
 */

import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import crypto from 'node:crypto';
import {
  systemChat,
  executeSystemTool,
  SYSTEM_TOOL_NAMES,
} from './agents/system-agent.js';
import {
  projectChat,
  executeProjectTool,
  PROJECT_TOOL_NAMES,
} from './agents/project-agent.js';
import { tradingGuruChat } from './agents/trading-guru.js';
import { getInference } from './inference.js';
import { mountDeployRoutes } from './routes/deploy.js';
import { startDeployWatchdog } from './lib/deploy-watchdog.js';

/* ─── Crash protection ──────────────────────────── */
process.on('uncaughtException', (err) => {
  console.error('[FATAL] Uncaught exception:', err.message);
  console.error(err.stack);
});
process.on('unhandledRejection', (reason) => {
  console.error('[FATAL] Unhandled rejection:', reason);
});

const app = express();
const PORT = parseInt(process.env.AGENT_GATEWAY_PORT ?? '4400', 10);
const API_KEY = process.env.AGENT_GATEWAY_KEY ?? '';

if (!API_KEY) {
  console.error('FATAL: AGENT_GATEWAY_KEY not set. Run: pnpm generate-key');
  process.exit(1);
}

/* ─── Middleware ──────────────────────────────────── */

app.use(helmet());
// F27 (2026-04-21): CORS default is now a LAN-safe localhost list instead
// of '*'. Operator overrides via CORS_ORIGIN env (comma-separated list
// or '*' for explicit opt-in). Setting '*' once the gateway is exposed
// via Cloudflare Tunnel (Rail 0.F) turns the auth wall into a free
// oracle — any origin could probe the Bearer key. Keep it tight.
const rawCorsOrigin = (process.env.CORS_ORIGIN ?? '').trim();
const corsOrigin: string | string[] =
  rawCorsOrigin === ''
    ? ['http://localhost:3000', 'http://127.0.0.1:3000']
    : rawCorsOrigin === '*'
      ? '*'
      : rawCorsOrigin.split(',').map((s) => s.trim()).filter(Boolean);
if (corsOrigin === '*') {
  console.warn(
    '[cors] CORS_ORIGIN=* — any origin can call this gateway. Only acceptable on a closed LAN; lock down before tunnel exposure.',
  );
} else {
  console.log(`[cors] Allowed origins: ${JSON.stringify(corsOrigin)}`);
}
app.use(cors({
  origin: corsOrigin,
  methods: ['GET', 'POST'],
}));
app.use(express.json({ limit: '256kb' }));

// API key auth — constant-time comparison to prevent timing attacks
function authenticate(req: express.Request, res: express.Response, next: express.NextFunction): void {
  const auth = req.headers.authorization;
  if (!auth?.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Missing Authorization: Bearer <key>' });
    return;
  }
  const provided = auth.slice(7);
  const expected = API_KEY;
  // Ensure same length for timing-safe comparison
  const a = Buffer.from(provided.padEnd(128, '\0'));
  const b = Buffer.from(expected.padEnd(128, '\0'));
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    res.status(403).json({ error: 'Invalid API key' });
    return;
  }
  next();
}

app.use('/api/system', authenticate);
app.use('/api/project', authenticate);
app.use('/api/tool', authenticate);
app.use('/api/guru', authenticate);
// F26 (2026-04-21 scan): /api/warm triggers Ollama model load; keep it
// behind the same Bearer wall so an unauthenticated caller can't cycle
// the model or inflate resource usage. /api/health stays public because
// uptime monitors need a cheap 200.
app.use('/api/warm', authenticate);
// Rail 0.D — deploy pipeline. Same Bearer wall.
app.use('/api/deploy', authenticate);
app.use('/api/db-push', authenticate);

/* ─── Rate limiting (simple in-memory) ───────────── */

const rateMap = new Map<string, number[]>();
const RATE_WINDOW = 60_000;
const RATE_MAX = 30; // 30 req/min per key

function rateLimit(req: express.Request, res: express.Response, next: express.NextFunction): void {
  const key = req.ip ?? 'unknown';
  const now = Date.now();
  const timestamps = (rateMap.get(key) ?? []).filter(t => now - t < RATE_WINDOW);
  if (timestamps.length >= RATE_MAX) {
    res.status(429).json({ error: 'Rate limit exceeded. 30 req/min max.' });
    return;
  }
  timestamps.push(now);
  rateMap.set(key, timestamps);
  next();
}

app.use('/api/system', rateLimit);
app.use('/api/project', rateLimit);
app.use('/api/tool', rateLimit);
app.use('/api/guru', rateLimit);
// /api/deploy and /api/db-push are intentionally NOT rate-limited —
// the lock + idempotency in deploy-runner provides the right protection,
// and a 30 req/min cap could block legitimate bursts (webhook + manual).
// Concurrent deploys are rejected by the lock with 409, not 429.

/* ─── Routes ─────────────────────────────────────── */

// Rail 0.D deploy pipeline (mounted before the chat routes — order doesn't
// matter for express, but keeps the surface area visible at the top).
mountDeployRoutes(app);

// Health check (no auth required — basic status only)
app.get('/api/health', async (_req, res) => {
  const inf = await getInference();
  const ollamaUp = inf.provider === 'ollama' ? await checkOllama() : null;
  res.json({
    status: 'ok',
    uptime: process.uptime(),
    hostname: process.env.COMPUTERNAME ?? 'headless',
    provider: inf.provider,
    ollama: ollamaUp,
    agents: {
      system: { model: inf.systemModel },
      project: { model: inf.projectModel },
      guru: {
        model: inf.guruModel,
        enabled: process.env.TRADING_GURU_ENABLED === '1',
        status: inf.guruModel
          ? (process.env.TRADING_GURU_ENABLED === '1' ? 'live' : 'stub')
          : 'unconfigured',
      },
    },
    timeoutMs: inf.timeoutMs,
    guruTimeoutMs: inf.guruTimeoutMs,
  });
});

// Warm-up endpoint — auth-required (loads model, resource-expensive).
// Unauthenticated callers used to be able to trigger repeated model loads.
app.post('/api/warm', async (_req, res) => {
  await warmUpOllama();
  res.json({ status: 'warm' });
});

// System Agent — OS-level control
app.post('/api/system', async (req, res) => {
  try {
    const { message, history } = req.body as {
      message: string;
      history?: Array<{ role: string; content: string }>;
    };
    if (!message) {
      res.status(400).json({ error: 'message required' });
      return;
    }
    const { timeoutMs } = await getInference();
    const timeout = setTimeout(() => {
      if (!res.headersSent) {
        res.status(504).json({ error: `Agent timed out (${timeoutMs / 1000}s). Try a simpler question.`, agent: 'system' });
      }
    }, timeoutMs);
    const result = await systemChat(message, history ?? []);
    clearTimeout(timeout);
    if (!res.headersSent) res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    if (!res.headersSent) res.status(500).json({ error: msg, agent: 'system' });
  }
});

/**
 * Direct tool invocation — LLM-free.
 *
 * The LLM-driven /api/system and /api/project endpoints burn provider tokens on
 * every call just to pick which tool to run. For pre-decided diagnostic probes
 * (list processes, check port, read git status, etc.) the caller already knows
 * the tool and args — no inference required. This endpoint dispatches straight
 * to the tool executor, spending 0 tokens.
 *
 * Request:
 *   { agent: "system" | "project", tool: "<name>", args?: { ... } }
 *
 * Response:
 *   { ok: true,  agent, tool, result, ms }
 *   { ok: false, agent, tool, error, ms }  (HTTP 400/404/500)
 *
 * Security: same Bearer auth + same 30 req/min rate limit as LLM routes.
 * Tool-level blocklists (BLOCKED_PATTERNS, BLOCKED_FILE_PATTERNS) still apply
 * inside each executor — this endpoint is a thinner shell, not a weaker one.
 */
app.post('/api/tool', async (req, res) => {
  const t0 = Date.now();
  try {
    const { agent, tool, args } = req.body as {
      agent?: string;
      tool?: string;
      args?: Record<string, unknown>;
    };

    if (agent !== 'system' && agent !== 'project') {
      res.status(400).json({
        ok: false,
        error: `agent must be "system" or "project" (got ${JSON.stringify(agent)})`,
        ms: Date.now() - t0,
      });
      return;
    }
    if (!tool || typeof tool !== 'string') {
      res.status(400).json({ ok: false, agent, error: 'tool (string) required', ms: Date.now() - t0 });
      return;
    }

    const allowed = agent === 'system' ? SYSTEM_TOOL_NAMES : PROJECT_TOOL_NAMES;
    if (!allowed.includes(tool)) {
      res.status(404).json({
        ok: false,
        agent,
        tool,
        error: `Unknown ${agent} tool. Allowed: ${allowed.join(', ')}`,
        ms: Date.now() - t0,
      });
      return;
    }

    const safeArgs = (args && typeof args === 'object' && !Array.isArray(args)) ? args : {};
    const result = agent === 'system'
      ? executeSystemTool(tool, safeArgs)
      : executeProjectTool(tool, safeArgs);

    const ms = Date.now() - t0;
    console.log(`[tool] ${agent}.${tool}(${JSON.stringify(safeArgs).slice(0, 80)}) → ${ms}ms, ${result.length} chars`);

    res.json({ ok: true, agent, tool, result, ms });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    if (!res.headersSent) {
      res.status(500).json({ ok: false, error: msg, ms: Date.now() - t0 });
    }
  }
});

// Project Agent — codebase-level analysis
app.post('/api/project', async (req, res) => {
  try {
    const { message, history } = req.body as {
      message: string;
      history?: Array<{ role: string; content: string }>;
    };
    if (!message) {
      res.status(400).json({ error: 'message required' });
      return;
    }
    const { timeoutMs } = await getInference();
    const timeout = setTimeout(() => {
      if (!res.headersSent) {
        res.status(504).json({ error: `Agent timed out (${timeoutMs / 1000}s). Try a simpler question.`, agent: 'project' });
      }
    }, timeoutMs);
    const result = await projectChat(message, history ?? []);
    clearTimeout(timeout);
    if (!res.headersSent) res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    if (!res.headersSent) res.status(500).json({ error: msg, agent: 'project' });
  }
});

/**
 * Trading-Guru Agent — pre-wired scaffold (2026-04-21).
 *
 * Gated behind the same Bearer + rate-limit wall as the other agents.
 * Returns status: 'stub' | 'unconfigured' | 'live' so the UI can render
 * a meaningful state while the real reasoning loop is still in design.
 * The `guru` timeout is separate from the project agent's because
 * Hermes-3-8B on CPU takes noticeably longer for deep trade reasoning.
 *
 * See services/agent-gateway/src/agents/trading-guru.ts and
 * docs/research/AGENT-LIVENESS-AND-HERMES-2026-04-21.md.
 */
app.post('/api/guru', async (req, res) => {
  try {
    const { message, history } = req.body as {
      message: string;
      history?: Array<{ role: string; content: string }>;
    };
    if (!message) {
      res.status(400).json({ error: 'message required' });
      return;
    }
    const { guruTimeoutMs } = await getInference();
    const timeout = setTimeout(() => {
      if (!res.headersSent) {
        res.status(504).json({
          error: `Trading-guru timed out (${guruTimeoutMs / 1000}s). If the model is cold, call POST /api/warm first.`,
          agent: 'trading-guru',
        });
      }
    }, guruTimeoutMs);
    const result = await tradingGuruChat(message, history ?? []);
    clearTimeout(timeout);
    if (!res.headersSent) res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    if (!res.headersSent) res.status(500).json({ error: msg, agent: 'trading-guru' });
  }
});

/* ─── Ollama check ───────────────────────────────── */

async function checkOllama(): Promise<boolean> {
  try {
    const base = process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434';
    const r = await fetch(`${base}/api/tags`, { signal: AbortSignal.timeout(2000) });
    return r.ok;
  } catch {
    return false;
  }
}

/**
 * Warm up Ollama model — loads it into memory with keep_alive=60m.
 * First inference after cold start takes 30-90s; after warm-up it's 2-10s.
 */
async function warmUpOllama(): Promise<void> {
  const base = process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434';
  const model = process.env.SYSTEM_MODEL ?? 'qwen2.5:7b';
  console.log(`[warm-up] Loading ${model} into memory (keep_alive=60m)...`);
  try {
    const r = await fetch(`${base}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        prompt: 'Hello',
        stream: false,
        options: { num_predict: 1 },
        keep_alive: '60m',
      }),
      signal: AbortSignal.timeout(300_000),
    });
    if (r.ok) {
      console.log(`[warm-up] ${model} loaded and warm.`);
    } else {
      console.warn(`[warm-up] ${model} responded with ${r.status}`);
    }
  } catch (err) {
    console.warn(`[warm-up] Failed to warm ${model}:`, err instanceof Error ? err.message : err);
  }
}

/* ─── Start ──────────────────────────────────────── */

app.listen(PORT, '0.0.0.0', async () => {
  console.log('');
  console.log('╔══════════════════════════════════════════════════════════╗');
  console.log(`║  Agent Gateway running on http://0.0.0.0:${PORT}            ║`);
  console.log('║                                                          ║');
  console.log('║  POST /api/system   — System Agent (LLM, OS control)     ║');
  console.log('║  POST /api/project  — Project Agent (LLM, codebase)      ║');
  console.log('║  POST /api/guru     — Trading-Guru (scaffold / Hermes)   ║');
  console.log('║  POST /api/tool     — Direct tool call (LLM-free)        ║');
  console.log('║  GET  /api/health   — Health check                       ║');
  console.log('║                                                          ║');
  console.log('║  Auth: Authorization: Bearer <AGENT_GATEWAY_KEY>         ║');
  console.log('╚══════════════════════════════════════════════════════════╝');
  console.log('');

  const inf = await getInference();
  console.log(`[provider] Using ${inf.provider.toUpperCase()} — model: ${inf.systemModel} — timeout: ${inf.timeoutMs / 1000}s`);

  // Only warm up Ollama if it's the active provider
  if (inf.provider === 'ollama') {
    warmUpOllama().catch(() => {});
  }

  // Rail 0.D — start the watchdog (no-op unless DEPLOY_WATCHDOG_ENABLED=1).
  startDeployWatchdog();
});
