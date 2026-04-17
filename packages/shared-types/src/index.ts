/**
 * @package @knightrader/shared-types
 *
 * Cross-package type contracts for the KnighTrader monorepo.
 * Consumed by: ops-console, trading-bot, agent-gateway.
 */

// ─── Token Tiers ─────────────────────────────────────────────

export type TokenTier = 'A' | 'B' | 'C';

export interface WatchlistItem {
  id: string;
  token_mint: string;
  symbol: string;
  token_tier: TokenTier;
  auto_trade_allowed: boolean;
  created_at: string;
}

// ─── Strategy Rules ──────────────────────────────────────────

export type RuleMode = 'observe' | 'alert' | 'auto';

export type TriggerType =
  | 'price_above'
  | 'price_below'
  | 'price_drop_pct'
  | 'price_rise_pct'
  | 'volume_surge'
  | 'trailing_stop'
  | 'momentum';

export interface StrategyRule {
  id: string;
  token_mint: string;
  mode: RuleMode;
  trigger_type: TriggerType;
  threshold: string;
  persistence_ms: number;
  cooldown_ms: number;
  max_notional_usd: number | null;
  enabled: boolean;
  created_at: string;
}

// ─── Market Data ─────────────────────────────────────────────

export interface Candle1s {
  token_mint: string;
  bucket_start: string;
  open: number;
  high: number;
  low: number;
  close: number;
  volume_base: number;
  volume_quote: number;
  trade_count: number;
  synthetic: boolean;
}

export interface NormalizedTradeEvent {
  tokenMint: string;
  price: number;
  volumeBase: number;
  volumeQuote: number;
  side: 'buy' | 'sell';
  slot: number;
  signature: string;
  timestamp: number;
}

// ─── Execution ───────────────────────────────────────────────

export type ExecutionMode = 'observe' | 'alert' | 'paper' | 'autopilot';
export type ExecutionBackend = 'jupiter' | 'helius_sender';
export type TradeSide = 'buy' | 'sell';

export interface ExecutionIntent {
  token_mint: string;
  side: TradeSide;
  amount_sol: number;
  reason: string;
  rule_id: string | null;
  confidence: number;
  mode: ExecutionMode;
  backend: ExecutionBackend;
}

export interface ExecutionAttempt {
  id: string;
  token_mint: string;
  side: TradeSide;
  intent_reason: string;
  order_payload: Record<string, unknown> | null;
  signed_tx_base64: string | null;
  signature: string | null;
  status: 'created' | 'submitted' | 'confirmed' | 'failed';
  created_at: string;
  updated_at: string;
}

// ─── Positions ───────────────────────────────────────────────

export interface Position {
  id: string;
  token_mint: string;
  symbol: string;
  side: TradeSide;
  entry_price: number;
  current_price: number;
  amount_sol: number;
  amount_token: number;
  unrealized_pnl: number;
  status: 'open' | 'closed';
  opened_at: string;
  closed_at: string | null;
}

// ─── OODA Cycle ──────────────────────────────────────────────

export type OodaPhase = 'observe' | 'orient' | 'decide' | 'act' | 'learn';

export interface OodaCycle {
  id: string;
  cycle_id: string;
  phase: OodaPhase;
  token_mint: string | null;
  source: string | null;
  trigger_type: TriggerType | null;
  rule_id: string | null;
  confidence: number | null;
  action: string | null;
  blocked_by: string | null;
  detail: string | null;
  latency_ms: number | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

// ─── Memory System ───────────────────────────────────────────

export type MemoryCategory = 'known' | 'learned' | 'inferred';

export interface AgentMemory {
  id: string;
  agent_id: string;
  content: string;
  category: MemoryCategory;
  importance: number; // 1-10
  expires_at: string | null;
  promoted_from: string | null;
  demoted_at: string | null;
  created_at: string;
}

export interface MemoryPromotion {
  id: string;
  memory_id: string;
  from_category: MemoryCategory;
  to_category: MemoryCategory;
  reason: string;
  confirming_observations: number;
  promoted_by: 'system' | 'operator';
  created_at: string;
}

// ─── Trade Journal ───────────────────────────────────────────

export interface TradeJournalEntry {
  id: string;
  execution_id: string | null;
  ooda_cycle_id: string | null;
  rule_id: string | null;
  token_mint: string;
  token_symbol: string | null;
  side: TradeSide;
  intent_reason: string;

  // Entry
  entry_price: number;
  entry_amount_sol: number;
  entry_amount_token: number | null;
  entry_slippage_bps: number | null;
  entry_signature: string | null;
  entry_at: string;

  // Exit (null while open)
  exit_price: number | null;
  exit_amount_sol: number | null;
  exit_reason: string | null;
  exit_at: string | null;

  // P&L
  pnl_sol: number | null;
  pnl_pct: number | null;
  fees_sol: number;
  net_pnl_sol: number | null;

  // Context
  confidence: number | null;
  execution_mode: ExecutionMode | null;
  cascade_level: number | null;
  paper_trade: boolean;
  notes: string | null;

  created_at: string;
}

// ─── Permission System ───────────────────────────────────────

export type PermissionDecision = 'allow' | 'deny' | 'escalate';
export type ActorType = 'agent' | 'api' | 'cron' | 'operator' | 'system';
export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';

export interface PermissionAuditEntry {
  id: string;
  actor: string;
  actor_type: ActorType;
  action: string;
  resource: string;
  resource_type: string;
  decision: PermissionDecision;
  reason: string;
  risk_level: RiskLevel | null;
  requires_approval: boolean;
  approved_by: string | null;
  created_at: string;
}

// ─── Wallet ──────────────────────────────────────────────────

export type WalletType = 'trading' | 'funding' | 'cold' | 'browser';

export interface WalletSnapshot {
  id: string;
  wallet_address: string;
  wallet_type: WalletType;
  sol_balance: number;
  token_balances: TokenBalance[];
  total_usd_value: number | null;
  snapshot_source: 'scheduled' | 'manual' | 'pre_trade' | 'post_trade';
  created_at: string;
}

export interface TokenBalance {
  mint: string;
  symbol: string;
  amount: number;
  usd_value: number;
}

// ─── Bot Settings ────────────────────────────────────────────

export interface BotSettings {
  execution_mode: ExecutionMode;
  execution_backend: ExecutionBackend;
  max_trade_size_sol: number;
  max_open_positions: number;
  min_sol_reserve: number;
  slippage_bps_default: number;
  buy_cooldown_ms: number;
  sell_cooldown_ms: number;
  dca_enabled: boolean;
  dca_interval_ms: number;
  dca_amount_sol: number;
  kill_switch_active: boolean;
  daily_loss_limit_pct: number;
  enable_agent: boolean;
  agent_model: string;
  [key: string]: unknown; // KV store allows arbitrary keys
}

// ─── Stream Health ───────────────────────────────────────────

export type StreamHealthStatus = 'healthy' | 'degraded' | 'down' | 'unknown';

export interface StreamHealth {
  status: StreamHealthStatus;
  lastHeartbeat: number | null;
  reconnectCount: number;
  messagesReceived: number;
}

// ─── Agent System ────────────────────────────────────────────

export type AgentClass = 'code' | 'ops' | 'research' | 'approval';

export interface AgentTask {
  id: string;
  task_type: string;
  payload: Record<string, unknown>;
  status: 'pending' | 'claimed' | 'running' | 'completed' | 'failed' | 'expired';
  claimed_by: string | null;
  claimed_at: string | null;
  heartbeat_at: string | null;
  result: Record<string, unknown> | null;
  error: string | null;
  created_at: string;
  updated_at: string;
}

// ─── Performance Metrics ─────────────────────────────────────

export interface PerformanceMetrics {
  id: string;
  metric_date: string;
  token_mint: string | null;
  rule_id: string | null;
  trigger_type: TriggerType | null;
  total_trades: number;
  winning_trades: number;
  losing_trades: number;
  gross_pnl_sol: number;
  net_pnl_sol: number;
  win_rate: number | null;
  avg_pnl_pct: number | null;
  max_drawdown_pct: number | null;
  avg_hold_duration_s: number | null;
  total_volume_sol: number;
  avg_confidence: number | null;
}

// ─── Confidence Model ────────────────────────────────────────

export type ConfidenceLabel = 'certain' | 'high' | 'moderate' | 'low' | 'speculative';

export function getConfidenceLabel(score: number): ConfidenceLabel {
  if (score >= 90) return 'certain';
  if (score >= 70) return 'high';
  if (score >= 50) return 'moderate';
  if (score >= 30) return 'low';
  return 'speculative';
}

export function getConfidenceSizeMultiplier(score: number): number {
  if (score >= 90) return 1.0;
  if (score >= 70) return 0.75;
  if (score >= 50) return 0.5;
  return 0; // no execution below 50
}

// ─── Drawdown Cascade ────────────────────────────────────────

export type CascadeLevel = 0 | 1 | 2 | 3 | 4;

export function getCascadeLevel(dailyLossPct: number): CascadeLevel {
  if (dailyLossPct > 10) return 4; // kill switch
  if (dailyLossPct > 8) return 3;  // observe only
  if (dailyLossPct > 5) return 2;  // alert only
  if (dailyLossPct > 2) return 1;  // reduced size
  return 0;                         // normal
}

export const CASCADE_LABELS: Record<CascadeLevel, string> = {
  0: 'Normal',
  1: 'Reduced Size (>2% daily loss)',
  2: 'Alert Only (>5% daily loss)',
  3: 'Observe Only (>8% daily loss)',
  4: 'KILL SWITCH (>10% daily loss)',
};
