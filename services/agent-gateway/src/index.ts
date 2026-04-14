/**
 * Agent Gateway — Dual-agent API server for the headless machine.
 *
 * Two agents:
 *   POST /api/system  — System Agent: full OS control, basic project knowledge
 *   POST /api/project — Project Agent: full codebase access, no OS commands
 *   GET  /api/health  — Health check (models, uptime, system info)
 *
 * All endpoints require: Authorization: Bearer <AGENT_GATEWAY_KEY>
 *
 * Runs on the headless machine, accessible from anywhere via LAN or tunnel.
 */

import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import crypto from 'node:crypto';
import { systemChat } from './agents/system-agent.js';
import { projectChat } from './agents/project-agent.js';
import { getInference } from './inference.js';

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
app.use(cors({
  origin: process.env.CORS_ORIGIN ?? '*',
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

/* ─── Routes ─────────────────────────────────────── */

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
    },
    timeoutMs: inf.timeoutMs,
  });
});

// Warm-up endpoint (no auth — just loads model into memory)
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
  console.log('║  POST /api/system   — System Agent (OS control)          ║');
  console.log('║  POST /api/project  — Project Agent (codebase)           ║');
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
});
