'use client';

/**
 * Client-only hook for the merged token list (seeds + runtime watchlist).
 *
 * Kept separate from `lib/tokens.ts` so API routes and other server code can
 * import `KNOWN_TOKENS`, `findToken`, etc. without pulling in React hooks —
 * Next.js 15 fails the build if a server module's dependency graph includes
 * `useState`/`useEffect` without a client boundary.
 */

import { useEffect, useState } from 'react';
import { getAllTokens, subscribeTokenRegistry, type TokenInfo } from './tokens';

export function useTokenRegistry(): TokenInfo[] {
  const [tokens, setTokens] = useState<TokenInfo[]>(() => getAllTokens());
  useEffect(() => {
    return subscribeTokenRegistry(setTokens);
  }, []);
  return tokens;
}
