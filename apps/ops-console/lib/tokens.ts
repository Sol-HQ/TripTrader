/**
 * Unified token registry — single source of truth for all token metadata.
 *
 * Two layers:
 *   1. `KNOWN_TOKENS`  — compile-time seeds (the pill row you always want).
 *   2. Runtime registry — additive tokens pushed in from the watchlist
 *      (Supabase `watchlists` table) on page load and every Quick-Add.
 *
 * Every UI surface that lists tokens (header pills, Autopilot dropdowns,
 * User Pilot alert dropdowns, RuleBuilder, agent prompts) consumes the
 * *merged* list via `useTokenRegistry()` / `getAllTokens()`. That means
 * adding a mint through the `+ Add Token` form in the sidebar makes the
 * token appear everywhere without a code change.
 *
 * Server-side code (API routes, tool handlers) that only needs the
 * compile-time seeds keeps importing `KNOWN_TOKENS` directly — runtime
 * registration is a client-only concept and is a no-op on the server.
 *
 * See docs/TOKEN-INTEGRATION.md for the full integration map.
 */

import { useEffect, useState } from 'react';

export interface TokenInfo {
  mint: string;
  symbol: string;
  name: string;
  decimals: number;
  /** Used for chart iframe embeds on GeckoTerminal */
  coingeckoId: string;
  /**
   * Marks tokens that came from the runtime watchlist (not the compile-time
   * seeds). Useful if a surface wants to show a small badge for "custom"
   * tokens, or exclude them from the seed-only header row.
   */
  custom?: boolean;
  /**
   * Watchlist tier (A blue-chip, B mid, C risky). Only set for runtime
   * tokens — seeded tokens are implicitly tier A by convention.
   */
  tier?: 'A' | 'B' | 'C';
}

/** Native SOL mint address — used across wallet, swap, and rule logic */
export const SOL_MINT = 'So11111111111111111111111111111111111111112';

/**
 * All tokens the terminal can display and trade.
 * Order matters — first token is the default when watchlist is empty.
 */
export const KNOWN_TOKENS: TokenInfo[] = [
  {
    mint: 'So11111111111111111111111111111111111111112',
    symbol: 'SOL',
    name: 'Solana',
    decimals: 9,
    coingeckoId: 'solana',
  },
  {
    mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    symbol: 'USDC',
    name: 'USD Coin',
    decimals: 6,
    coingeckoId: 'usd-coin',
  },
  {
    mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
    symbol: 'JUP',
    name: 'Jupiter',
    decimals: 6,
    coingeckoId: 'jupiter-exchange-solana',
  },
  {
    mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
    symbol: 'BONK',
    name: 'Bonk',
    decimals: 5,
    coingeckoId: 'bonk',
  },
  {
    mint: 'rndrizKT3MK1iimdxRdWabcF7Zg7AR5T4nud4EkHBof',
    symbol: 'RENDER',
    name: 'Render',
    decimals: 8,
    coingeckoId: 'render-token',
  },
  {
    mint: 'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL',
    symbol: 'JTO',
    name: 'Jito',
    decimals: 9,
    coingeckoId: 'jito-governance-token',
  },
  {
    mint: 'HZ1JovNiVvGrGNiiYvEozEVgZ58xaU3RKwX8eACQBCt3',
    symbol: 'PYTH',
    name: 'Pyth Network',
    decimals: 6,
    coingeckoId: 'pyth-network',
  },
];

/* ─────────────────────────────────────────────────────────────────────
 * Runtime registry (client-only)
 *
 * Mirrors the pub/sub pattern used by StickyNotes and clock-timers so that
 * every component re-renders when the set of tokens changes — e.g. when a
 * user adds BURNIE through the sidebar.
 * ──────────────────────────────────────────────────────────────────── */

let _runtimeTokens: TokenInfo[] = [];
const _registryListeners = new Set<(tokens: TokenInfo[]) => void>();

function _emitRegistry() {
  const merged = getAllTokens();
  _registryListeners.forEach((l) => l(merged));
}

/**
 * Replace the runtime-registered token list.
 *
 * Call once after the watchlist loads and any time it changes (add/remove).
 * Seeded tokens are never overwritten — if a watchlist entry's mint
 * collides with a `KNOWN_TOKENS` entry, the seed wins (prevents the
 * watchlist symbol from overriding canonical metadata like SOL decimals).
 */
export function registerRuntimeTokens(tokens: TokenInfo[]): void {
  const seedMints = new Set(KNOWN_TOKENS.map((t) => t.mint));
  _runtimeTokens = tokens
    .filter((t) => !seedMints.has(t.mint))
    .map((t) => ({ ...t, custom: true }));
  _emitRegistry();
}

/** Subscribe to runtime registry changes. Returns an unsub function. */
export function subscribeTokenRegistry(
  listener: (tokens: TokenInfo[]) => void,
): () => void {
  _registryListeners.add(listener);
  listener(getAllTokens());
  return () => {
    _registryListeners.delete(listener);
  };
}

/** Merged token list: seeds first, then watchlist-added tokens. */
export function getAllTokens(): TokenInfo[] {
  return [...KNOWN_TOKENS, ..._runtimeTokens];
}

/**
 * React hook — subscribe to the merged registry.
 *
 * Usage:
 *   const tokens = useTokenRegistry();
 *   tokens.map((t) => <option value={t.mint}>{t.symbol}</option>)
 */
export function useTokenRegistry(): TokenInfo[] {
  const [tokens, setTokens] = useState<TokenInfo[]>(() => getAllTokens());
  useEffect(() => {
    return subscribeTokenRegistry(setTokens);
  }, []);
  return tokens;
}

/**
 * Look up a token by mint address across both seeds and runtime registry.
 *
 * Safe to call from server-side code — on the server `_runtimeTokens` is
 * always `[]`, so this reduces to a seed lookup.
 */
export function findToken(mint: string): TokenInfo | undefined {
  const seed = KNOWN_TOKENS.find((t) => t.mint === mint);
  if (seed) return seed;
  return _runtimeTokens.find((t) => t.mint === mint);
}

/** Look up a token by symbol (case-insensitive) across seeds + runtime. */
export function findTokenBySymbol(symbol: string): TokenInfo | undefined {
  const target = symbol.toLowerCase();
  const seed = KNOWN_TOKENS.find((t) => t.symbol.toLowerCase() === target);
  if (seed) return seed;
  return _runtimeTokens.find((t) => t.symbol.toLowerCase() === target);
}

/** Format a mint address for display: first 4...last 4 */
export function shortMint(mint: string): string {
  if (mint.length <= 12) return mint;
  return `${mint.slice(0, 4)}...${mint.slice(-4)}`;
}
