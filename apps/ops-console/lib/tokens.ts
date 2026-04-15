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
