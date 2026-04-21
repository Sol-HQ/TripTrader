/**
 * Trading-Guru Agent — pre-wired scaffold for the "unborn" agent.
 *
 * Status: stub. The real reasoning loop (tool calls, structured outputs,
 * decision journaling into `agent_context`) lands in a later rail. This
 * file exists so the plumbing is ready:
 *
 *   - POST /api/guru is behind the same Bearer + rate-limit wall as the
 *     other agents.
 *   - The inference config carries `guruModel` and `guruTimeoutMs`
 *     separately from the code-assist models so the operator can swap
 *     to Hermes-3-8B without rebooting the System/Project agents.
 *   - When the model slot is empty (e.g. Groq path), we return a
 *     structured 503 explaining exactly what's missing.
 *
 * See:
 *   docs/research/AGENT-LIVENESS-AND-HERMES-2026-04-21.md — why Hermes,
 *     what tier Hermes fits, and the memory architecture plan.
 *   docs/runbooks/hermes-setup.md — operator instructions for pulling
 *     the model into Ollama.
 */

import OpenAI from 'openai';
import { getInference } from '../inference.js';
import { buildContextPacket } from '../context-packet.js';

export interface TradingGuruResponse {
  content: string;
  model: string;
  agent: 'trading-guru';
  provider: string;
  status: 'stub' | 'live' | 'unconfigured';
  /** True if we prepended the beat-start context packet. */
  beatStart: boolean;
  /** Free-form reason when status !== 'live'. */
  note?: string;
}

const GURU_SYSTEM_PROMPT = `You are the KnighTrader Trading-Guru — a deliberative reasoning agent for Solana spot trading.

Your job is to reason about single trade decisions:
  - Is the current setup worth taking?
  - What's the invalidation level?
  - What size fits the stated risk budget?
  - What should the watch-for conditions be?

RULES:
  - You are NOT the execution engine. Never claim to have placed a trade.
  - When you lack data, SAY so and name the tool / query you'd need.
  - Cite the specific bar / metric / level you're reasoning from.
  - Hold to the operator's stated risk limits (from the provided context).
  - Prefer fewer, clearer words over long essays.`;

/**
 * Entry point for the trading-guru agent. Returns a structured response
 * even in the stub / unconfigured cases so the client UI can render a
 * meaningful state.
 */
export async function tradingGuruChat(
  message: string,
  history: Array<{ role: string; content: string }>,
): Promise<TradingGuruResponse> {
  const { client, provider, guruModel, guruTimeoutMs } = await getInference();

  if (!guruModel) {
    return {
      content:
        'Trading-guru is not configured on the current inference provider. ' +
        "Set TRADING_GURU_MODEL in services/agent-gateway/.env, pull the model " +
        "(see docs/runbooks/hermes-setup.md), and restart the gateway.",
      model: '',
      agent: 'trading-guru',
      provider,
      status: 'unconfigured',
      beatStart: false,
    };
  }

  // STUB: the real loop is not yet wired. We still exercise the beat-start
  // context packet so we can observe the heartbeat behavior end-to-end
  // the moment we flip this to 'live'.
  const isBeatStart = !history || history.length === 0;
  let beatStartPacket: string | null = null;
  if (isBeatStart) {
    try {
      beatStartPacket = buildContextPacket();
    } catch {
      beatStartPacket = null;
    }
  }

  const userContent = beatStartPacket
    ? `${beatStartPacket}\n\n${message}`
    : message;

  const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [
    { role: 'system', content: GURU_SYSTEM_PROMPT },
    ...history.slice(-20).map(m => ({
      role: m.role as 'user' | 'assistant',
      content: m.content,
    })),
    { role: 'user', content: userContent },
  ];

  // Gate behind an explicit enable flag so a typo in TRADING_GURU_MODEL
  // doesn't accidentally start burning inference on malformed prompts.
  // Operator flips this when they're ready to take the guru live.
  const liveEnabled = process.env.TRADING_GURU_ENABLED === '1';
  if (!liveEnabled) {
    return {
      content:
        `Trading-guru scaffold ready. Model slot: ${guruModel}. ` +
        'Set TRADING_GURU_ENABLED=1 to take the agent live. ' +
        'Until then this endpoint echoes a stub so the UI can render.',
      model: guruModel,
      agent: 'trading-guru',
      provider,
      status: 'stub',
      beatStart: beatStartPacket !== null,
      note: 'TRADING_GURU_ENABLED=1 not set',
    };
  }

  const t0 = Date.now();
  const response = await client.chat.completions.create(
    {
      model: guruModel,
      messages,
      temperature: 0.2,
      max_tokens: 1024,
    },
    { timeout: guruTimeoutMs },
  );
  console.log(`[trading-guru] ${guruModel} round-trip: ${Date.now() - t0}ms`);

  return {
    content: response.choices[0]?.message?.content ?? 'No response.',
    model: guruModel,
    agent: 'trading-guru',
    provider,
    status: 'live',
    beatStart: beatStartPacket !== null,
  };
}
