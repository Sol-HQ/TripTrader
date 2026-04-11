/**
 * Trading bot types — all internal contracts in one place.
 * Shared-types package has the cross-package contracts (TokenTier, WatchlistItem, RuleRecord).
 * This file has the bot-internal types only.
 */

// ── Helius / Ingest ─────────────────────────────────────────────

export type StreamHealth = 'starting' | 'healthy' | 'degraded' | 'down';

export interface NormalizedTradeEvent {
  source: string;
  tokenMint: string;
  quoteMint: string;
  price: number;
  baseSize: number;
  quoteSize: number;
  slot: number;
  signature: string;
  receivedAtMs: number;
}

// ── Candles ──────────────────────────────────────────────────────

export interface Candle1s {
  tokenMint: string;
  bucketStartMs: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volumeBase: number;
  volumeQuote: number;
  tradeCount: number;
  synthetic: boolean;
}

// ── Rules / Intents ─────────────────────────────────────────────

export type ExecutionMode = 'observe' | 'alert' | 'auto';

export interface ExecutionIntent {
  tokenMint: string;
  side: 'buy' | 'sell';
  amount: number;
  reason: string;
  mode: ExecutionMode;
  dryRun: boolean;
}

export interface AlertEvent {
  tokenMint: string;
  ruleId: string;
  triggerType: string;
  message: string;
  candleSnapshot: Candle1s | null;
  timestamp: number;
}

// ── Positions ───────────────────────────────────────────────────

export interface Position {
  tokenMint: string;
  symbol: string;
  entryPrice: number;
  size: number;
  side: 'long' | 'short';
  entryTime: number;
  unrealizedPnl: number | null;
}

// ── Config ──────────────────────────────────────────────────────

export interface BotConfig {
  heliusApiKey: string;
  heliusWsUrl: string;
  heliusStreamEnabled: boolean;
  supabaseUrl: string;
  supabaseServiceKey: string;
  retentionHours: number;
  candleFlushIntervalMs: number;
}
