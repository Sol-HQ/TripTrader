import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/api-auth';
import { supabaseAdmin } from '@/lib/supabase-admin';

export async function GET(req: Request) {
  const authErr = requireAuth(req);
  if (authErr) return authErr;

  const { data, error } = await supabaseAdmin.from('bot_settings').select('key, value');
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const settings: Record<string, unknown> = {};
  for (const row of data ?? []) {
    settings[row.key] = row.value;
  }
  return NextResponse.json(settings);
}

const ALLOWED_SETTINGS_KEYS = new Set([
  'helius_plan', 'jupiter_plan', 'supabase_plan',
  'helius_rps_override', 'jupiter_rps_override',
  'retention_hours', 'jupiter_price_poll_ms', 'helius_health_poll_ms',
  'execution_mode', 'dry_run', 'network',
  'trading_halted', 'trading_halted_at', 'trading_halted_by', 'circuit_breaker_tripped', 'cb_max_trades_per_hour',
  'max_trade_size_sol', 'slippage_bps', 'max_priority_fee_lamports', 'log_level',
  'stop_loss_pct', 'take_profit_pct', 'trailing_stop_pct',
  'max_open_positions', 'min_sol_reserve',
  'buy_cooldown_ms', 'sell_cooldown_ms',
  'consecutive_logic', 'dca_enabled', 'dca_interval_ms', 'dca_amount_sol',
  // Execution backend (was missing — UI silently failed to save)
  'execution_backend',
  // Long-tail retention knobs (migration 010)
  'agent_conversation_days', 'agent_context_days',
  'closed_position_days', 'agent_task_days',
]);

// Sane bounds to prevent "save 0 retention and nuke everything" accidents.
// Critical destructive settings are also gated by hold-to-confirm in the UI,
// but server-side clamping is the real safety net.
const SETTING_BOUNDS: Record<string, { min?: number; max?: number; type?: 'number' | 'boolean' | 'string' }> = {
  retention_hours:          { min: 1,   max: 24 * 90, type: 'number' },
  agent_conversation_days:  { min: 1,   max: 365 * 2, type: 'number' },
  agent_context_days:       { min: 1,   max: 365 * 2, type: 'number' },
  closed_position_days:     { min: 7,   max: 365 * 5, type: 'number' },
  agent_task_days:          { min: 1,   max: 180,     type: 'number' },
  max_trade_size_sol:       { min: 0,   max: 100,     type: 'number' },
  slippage_bps:             { min: 1,   max: 5000,    type: 'number' },
  max_priority_fee_lamports: { min: 0, max: 20_000_000, type: 'number' },
  max_open_positions:       { min: 1,   max: 50,      type: 'number' },
  min_sol_reserve:          { min: 0,   max: 100,     type: 'number' },
  jupiter_price_poll_ms:    { min: 5000, max: 300_000, type: 'number' },
  helius_health_poll_ms:    { min: 10_000, max: 600_000, type: 'number' },
  buy_cooldown_ms:          { min: 0,   max: 3_600_000, type: 'number' },
  sell_cooldown_ms:         { min: 0,   max: 3_600_000, type: 'number' },
  dca_interval_ms:          { min: 10_000, max: 24 * 3_600_000, type: 'number' },
  cb_max_trades_per_hour:   { min: 0,   max: 10_000,  type: 'number' },
};

function validateSettingValue(key: string, value: unknown): string | null {
  const bounds = SETTING_BOUNDS[key];
  if (!bounds) return null;
  if (bounds.type === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) return `${key} must be a finite number`;
    if (bounds.min !== undefined && value < bounds.min) return `${key} must be >= ${bounds.min}`;
    if (bounds.max !== undefined && value > bounds.max) return `${key} must be <= ${bounds.max}`;
  }
  return null;
}

export async function PATCH(req: Request) {
  const authErr = requireAuth(req);
  if (authErr) return authErr;

  const body = await req.json();
  const { key, value } = body;
  if (!key) return NextResponse.json({ error: 'key required' }, { status: 400 });
  if (!ALLOWED_SETTINGS_KEYS.has(key)) {
    return NextResponse.json({ error: `Unknown setting key: ${key}` }, { status: 400 });
  }
  if (key === 'trading_halted' || key === 'circuit_breaker_tripped') {
    if (typeof value !== 'boolean') {
      return NextResponse.json({ error: `${key} must be a boolean` }, { status: 400 });
    }
  }
  if (key === 'trading_halted_at' || key === 'trading_halted_by') {
    // null is allowed (clears the metadata); otherwise must be a non-empty string.
    if (value !== null && (typeof value !== 'string' || value.trim() === '')) {
      return NextResponse.json({ error: `${key} must be a non-empty string or null` }, { status: 400 });
    }
  }
  const validationErr = validateSettingValue(key, value);
  if (validationErr) {
    return NextResponse.json({ error: validationErr }, { status: 400 });
  }

  const { error } = await supabaseAdmin
    .from('bot_settings')
    .upsert(
      { key, value: JSON.stringify(value), updated_at: new Date().toISOString() },
      { onConflict: 'key' },
    );

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
