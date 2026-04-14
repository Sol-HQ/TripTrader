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
  /** Per-request timeout in ms — Groq is fast, Ollama is slow */
  timeoutMs: number;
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
  console.log(`[inference] Timeout: ${_config.timeoutMs / 1000}s`);

  return _config;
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
    timeoutMs: 180_000,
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
    timeoutMs: 90_000,
  };
}
