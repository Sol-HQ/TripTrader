/**
 * Heartbeat context packet for the Project Agent.
 *
 * Why this exists (see docs/research/AGENT-LIVENESS-AND-HERMES-2026-04-21.md):
 * LLM agents that run for hours drift — their working memory degrades,
 * identity fragments, and they forget why they're here. The fix is the
 * "heartbeat pattern": every new conversation session starts with a
 * compact, deterministic context packet that re-anchors:
 *
 *   1. Who the agent is (identity line from CURSOR-MANTRA).
 *   2. Where the project is right now (top of HANDOFF).
 *   3. What shipped recently (last 1-2 CURSOR-AGENT session entries).
 *
 * We compile the packet on-demand from disk; no caching so the agent
 * sees the actual current state on every beat. We cap each source to
 * keep the packet under ~4 KB so it fits comfortably inside the 8 KB
 * inference budget of a fast local model.
 *
 * When to emit:
 *   - History is empty → emit at the top of the user turn.
 *   - Callers can also force a re-anchor mid-session (not wired yet;
 *     we'll hook this into long tool-call chains in a future pass).
 *
 * Fail-open: if any file is missing we return what we have. The agent
 * can still answer; it just won't have the shipping context.
 */

import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const PROJECT_ROOT = process.env.PROJECT_ROOT ?? process.cwd();

const IDENTITY_PATH = 'HEADLESS-IDENTITY.md';
const HANDOFF_PATH = 'HANDOFF.md';
const AGENT_LOG_PATH = 'CURSOR-AGENT.md';

const MAX_IDENTITY_CHARS = 1200;
const MAX_HANDOFF_CHARS = 1800;
const MAX_AGENT_LOG_CHARS = 1800;

function safeRead(path: string, maxChars: number): string | null {
  try {
    const full = join(PROJECT_ROOT, path);
    const s = statSync(full);
    if (!s.isFile() || s.size === 0) return null;
    // Read the first `maxChars * 2` bytes — we'll trim after slicing
    // so we don't pull megabytes into memory on a big HANDOFF.md.
    const content = readFileSync(full, 'utf-8');
    if (content.length <= maxChars) return content;
    return content.slice(0, maxChars) + '\n… [truncated]';
  } catch {
    return null;
  }
}

function extractFirstH1(markdown: string): string | null {
  const match = markdown.match(/^#\s+(.+)$/m);
  return match ? match[1].trim() : null;
}

function extractCurrentState(handoff: string): string {
  // HANDOFF.md starts with a "Current State" block pinned at the top.
  // We grab from the top down to the first `---` divider or 1800 chars,
  // whichever comes first.
  const idx = handoff.indexOf('\n---');
  const slice = idx > 0 ? handoff.slice(0, idx) : handoff;
  return slice.length > MAX_HANDOFF_CHARS
    ? slice.slice(0, MAX_HANDOFF_CHARS) + '\n… [truncated]'
    : slice;
}

function extractLatestSession(agentLog: string): string {
  // CURSOR-AGENT.md sessions are separated by `## Session N —` headings.
  // Grab the most recent one. The file grows top-down (newest at bottom),
  // so we find the LAST `## Session` and take from there to EOF.
  const idx = agentLog.lastIndexOf('## Session ');
  const slice = idx >= 0 ? agentLog.slice(idx) : agentLog.slice(-MAX_AGENT_LOG_CHARS);
  return slice.length > MAX_AGENT_LOG_CHARS
    ? slice.slice(0, MAX_AGENT_LOG_CHARS) + '\n… [truncated]'
    : slice;
}

/**
 * Compile the beat-start context packet. Returns null if every source
 * file was missing — the caller should skip prepending in that case
 * rather than confuse the agent with an empty packet.
 */
export function buildContextPacket(): string | null {
  const identity = safeRead(IDENTITY_PATH, MAX_IDENTITY_CHARS);
  const handoffRaw = safeRead(HANDOFF_PATH, 60_000);
  const agentLogRaw = safeRead(AGENT_LOG_PATH, 200_000);

  const identityLine = identity ? extractFirstH1(identity) : null;
  const handoffSnapshot = handoffRaw ? extractCurrentState(handoffRaw) : null;
  const lastSession = agentLogRaw ? extractLatestSession(agentLogRaw) : null;

  if (!identityLine && !handoffSnapshot && !lastSession) return null;

  const parts: string[] = ['## BEAT-START CONTEXT'];
  if (identityLine) {
    parts.push(`Identity: ${identityLine}`);
  }
  if (handoffSnapshot) {
    parts.push('');
    parts.push('### Current state (from HANDOFF.md)');
    parts.push(handoffSnapshot.trim());
  }
  if (lastSession) {
    parts.push('');
    parts.push('### Last shipped session (from CURSOR-AGENT.md)');
    parts.push(lastSession.trim());
  }
  parts.push('');
  parts.push('Use this context only as grounding — answer the user question below.');
  parts.push('## USER QUESTION');
  return parts.join('\n');
}

export const HEARTBEAT_TTL_MS = 30 * 60 * 1000; // 30-minute session TTL
