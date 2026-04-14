/**
 * Inference provider factory — picks the fastest available backend.
 *
 * Priority: Groq (cloud, 300 tok/s, free) → Ollama (local, 7 tok/s on CPU)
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

export function getInference(): InferenceConfig {
  if (_config) return _config;

  const groqKey = process.env.GROQ_API_KEY;

  if (groqKey) {
    console.log('[inference] Using Groq (cloud) — expect 2-5s responses');
    _config = {
      client: new OpenAI({
        baseURL: 'https://api.groq.com/openai/v1',
        apiKey: groqKey,
      }),
      provider: 'groq',
      systemModel: process.env.SYSTEM_MODEL ?? 'llama-3.3-70b-versatile',
      projectModel: process.env.PROJECT_MODEL ?? 'llama-3.3-70b-versatile',
      timeoutMs: 90_000,
    };
  } else {
    const ollamaBase = process.env.OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434';
    console.log(`[inference] Using Ollama (${ollamaBase}) — expect 30-120s responses`);
    _config = {
      client: new OpenAI({
        baseURL: `${ollamaBase}/v1`,
        apiKey: 'ollama',
      }),
      provider: 'ollama',
      systemModel: process.env.SYSTEM_MODEL ?? 'qwen2.5:7b',
      projectModel: process.env.PROJECT_MODEL ?? 'qwen2.5:7b',
      timeoutMs: 180_000,
    };
  }

  console.log(`[inference] System model: ${_config.systemModel}`);
  console.log(`[inference] Project model: ${_config.projectModel}`);
  console.log(`[inference] Timeout: ${_config.timeoutMs / 1000}s`);

  return _config;
}
