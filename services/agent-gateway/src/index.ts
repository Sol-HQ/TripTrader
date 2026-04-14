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
  const ollamaUp = await checkOllama();
  res.json({
    status: 'ok',
    uptime: process.uptime(),
    hostname: process.env.COMPUTERNAME ?? 'headless',
    ollama: ollamaUp,
    agents: {
      system: { model: process.env.SYSTEM_MODEL ?? 'llama3.1:8b' },
      project: { model: process.env.PROJECT_MODEL ?? 'knightrader' },
    },
  });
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
    const result = await systemChat(message, history ?? []);
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    res.status(500).json({ error: msg, agent: 'system' });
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
    const result = await projectChat(message, history ?? []);
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    res.status(500).json({ error: msg, agent: 'project' });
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

/* ─── Start ──────────────────────────────────────── */

app.listen(PORT, '0.0.0.0', () => {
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
});
