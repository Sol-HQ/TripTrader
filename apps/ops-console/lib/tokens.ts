/**
 * Unified token registry — single source of truth for all token metadata.
 *
 * Every part of the UI (header, chart, sidebar, trade panel, watchlist)
 * resolves token info from this registry. When you add a new token,
 * add it here and it flows everywhere automatically.
 */

export interface TokenInfo {
  mint: string;
  symbol: string;
  name: string;
  decimals: number;
  /** Used for chart iframe embeds on GeckoTerminal */
  coingeckoId: string;
}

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
    mint: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN',
    symbol: 'JUP',
    name: 'Jupiter',
    decimals: 6,
    coingeckoId: 'jupiter-exchange-solana',
  },
];

/** Look up a token by mint address */
export function findToken(mint: string): TokenInfo | undefined {
  return KNOWN_TOKENS.find((t) => t.mint === mint);
}

/** Look up a token by symbol (case-insensitive) */
export function findTokenBySymbol(symbol: string): TokenInfo | undefined {
  return KNOWN_TOKENS.find((t) => t.symbol.toLowerCase() === symbol.toLowerCase());
}

/** Format a mint address for display: first 4...last 4 */
export function shortMint(mint: string): string {
  if (mint.length <= 12) return mint;
  return `${mint.slice(0, 4)}...${mint.slice(-4)}`;
}
