/**
 * Shared types used across components, API routes, and lib modules.
 * Single source of truth — import from '@/types/trading' everywhere.
 */

/* ─── Rule ───────────────────────────────────────── */

export interface Rule {
  id: string;
  token_mint: string;
  mode: string;
  trigger_type: string;
  threshold: string;
  cooldown_ms: number;
  enabled: boolean;
}

/* ─── Wallet ─────────────────────────────────────── */

export type WalletRole = 'trading' | 'funding' | 'cold';

export interface WalletConfig {
  tradingAddress: string | null;
  fundingAddress: string | null;
  coldAddress: string | null;
  tradingKeyConfigured: boolean;
  fundingKeyConfigured: boolean;
  /**
   * When false (e.g. Vercel without TRADING_HOST_API_BASE), this process never signs locally.
   * If `tradesProxiedToTradingHost` is true, LIVE still works by forwarding to the trading host.
   */
  signingHost: boolean;
  /** Vercel + TRADING_HOST_API_BASE: /api/trade/execute is forwarded to the machine with the key. */
  tradesProxiedToTradingHost?: boolean;
  tradingKeyError?: string | null;
  fundingKeyError?: string | null;
}

export interface WalletDiagnostics {
  tradingKeyEnvSet: boolean;
  tradingAddrEnvSet: boolean;
  fundingKeyEnvSet: boolean;
  fundingAddrEnvSet: boolean;
  coldAddrEnvSet: boolean;
  rpcConfigured: boolean;
  tradingKeyError: string | null;
  fundingKeyError: string | null;
}

export interface TokenBalance {
  mint: string;
  amount: string;
  decimals: number;
  uiAmount: number;
}

export interface WalletBalance {
  address: string;
  role: WalletRole;
  solLamports: number;
  solBalance: number;
  tokens: TokenBalance[];
  totalTokenAccounts: number;
}

/* ─── Trigger Options ────────────────────────────── */

export interface TriggerOption {
  value: string;
  label: string;
  unit: string;
}

export const TRIGGER_OPTIONS: TriggerOption[] = [
  { value: 'price_above', label: 'Price Above', unit: 'USD' },
  { value: 'price_below', label: 'Price Below', unit: 'USD' },
  { value: 'price_drop_pct', label: 'Price Drop %', unit: '%' },
  { value: 'price_rise_pct', label: 'Price Rise %', unit: '%' },
  { value: 'volume_surge', label: 'Volume Surge', unit: 'x' },
];

export const TRIGGER_LABELS: Record<string, string> = Object.fromEntries(
  TRIGGER_OPTIONS.map((t) => [t.value, t.label])
);
