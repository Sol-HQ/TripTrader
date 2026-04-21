/**
 * Inference provider factory — picks the fastest available backend.
 *
 * Priority: Ollama (local, your hardware, no rate limits) → Groq (cloud fallback)
 *
 * Both use the OpenAI SDK — Groq's API is fully compatible.
 * Tools still execute locally on TEO regardless of inference provider.
 */

import OpenAI from 'openai';

export type InferenceProvider = 'groq' | 'ollama';

export interface InferenceConfig {
  client: OpenAI;
  provider: InferenceProvider;
  systemModel: string;
  projectModel: string;
  /**
   * Trading-guru model. Separate slot so we can pull a reasoning-heavy
   * model (e.g. `hermes-3-llama-3.1-8b`) without swapping out the fast
   * coding model used by the System/Project agents.
   *
   * Pre-wired for the unborn "trading guru" agent — see
   * docs/research/AGENT-LIVENESS-AND-HERMES-2026-04-21.md and
   * docs/runbooks/hermes-setup.md. Live traffic lands once the
   * trading-guru scaffold is wired into POST /api/guru.
   */
  guruModel: string;
  /** Per-request timeout in ms — Groq is fast, Ollama is slow */
  timeoutMs: number;
  /**
   * Guru-specific timeout. Hermes-3-8B on CPU takes noticeably longer
   * for deliberative trade reasoning than the fast Q&A path used by
   * the project agent. Defaults to 4 minutes so we don't 504 during a
   * legitimate 30-bar analysis.
   */
  guruTimeoutMs: number;
}

let _config: InferenceConfig | null = null;

/**
 * Check if Ollama is reachable (fast — 2s timeout).
 * Returns true if the Ollama API responds.
 */
async function isOllamaUp(base: string): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2000);
    const res = await fetch(`${base}/api/tags`, { signal: controller.signal });
    clearTimeout(timeout);
    return res.ok;
  } catch {
    return false;
  }
}

export async function getInference(): Promise<InferenceConfig> {
  if (_config) return _config;

  const ollamaBase = process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434';
  const groqKey = process.env.GROQ_API_KEY;
  const explicit = process.env.INFERENCE_PROVIDER; // 'ollama' | 'groq' to force

  // Explicit override
  if (explicit === 'groq' && groqKey) {
    console.log('[inference] Forced to Groq via INFERENCE_PROVIDER env');
    _config = makeGroq(groqKey);
  } else if (explicit === 'ollama') {
    console.log('[inference] Forced to Ollama via INFERENCE_PROVIDER env');
    _config = makeOllama(ollamaBase);
  } else {
    // Auto-detect: Ollama first → Groq fallback
    const ollamaAlive = await isOllamaUp(ollamaBase);
    if (ollamaAlive) {
      console.log(`[inference] Ollama is up at ${ollamaBase} — using local inference`);
      _config = makeOllama(ollamaBase);
    } else if (groqKey) {
      console.log('[inference] Ollama not reachable — falling back to Groq (cloud)');
      _config = makeGroq(groqKey);
    } else {
      console.log('[inference] Ollama not reachable and no GROQ_API_KEY — using Ollama anyway (will retry)');
      _config = makeOllama(ollamaBase);
    }
  }

  console.log(`[inference] Provider: ${_config.provider}`);
  console.log(`[inference] System model: ${_config.systemModel}`);
  console.log(`[inference] Project model: ${_config.projectModel}`);
  console.log(`[inference] Guru model: ${_config.guruModel}`);
  console.log(`[inference] Timeout: ${_config.timeoutMs / 1000}s (guru: ${_config.guruTimeoutMs / 1000}s)`);

  return _config;
}

function readGuruTimeout(fallback: number): number {
  const raw = process.env.TRADING_GURU_TIMEOUT_MS;
  const n = raw ? parseInt(raw, 10) : NaN;
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function makeOllama(base: string): InferenceConfig {
  return {
    client: new OpenAI({
      baseURL: `${base}/v1`,
      apiKey: 'ollama',
    }),
    provider: 'ollama',
    systemModel: process.env.SYSTEM_MODEL ?? 'qwen2.5:7b',
    projectModel: process.env.PROJECT_MODEL ?? 'qwen2.5:7b',
    // Hermes-3-Llama-3.1-8B is our recommended default; see
    // docs/runbooks/hermes-setup.md. Operator can override with
    // TRADING_GURU_MODEL once a different tag is pulled.
    guruModel: process.env.TRADING_GURU_MODEL ?? 'hermes3:8b',
    timeoutMs: 180_000,
    guruTimeoutMs: readGuruTimeout(240_000),
  };
}

function makeGroq(apiKey: string): InferenceConfig {
  return {
    client: new OpenAI({
      baseURL: 'https://api.groq.com/openai/v1',
      apiKey,
    }),
    provider: 'groq',
    systemModel: process.env.SYSTEM_MODEL ?? 'llama-3.1-8b-instant',
    projectModel: process.env.PROJECT_MODEL ?? 'llama-3.1-8b-instant',
    // Groq doesn't host Hermes at time of writing; we leave the slot
    // unset so the guru route can 503 with a clear "configure Ollama"
    // hint. Operator can override via TRADING_GURU_MODEL if Groq adds it.
    guruModel: process.env.TRADING_GURU_MODEL ?? '',
    timeoutMs: 90_000,
    guruTimeoutMs: readGuruTimeout(120_000),
  };
}
