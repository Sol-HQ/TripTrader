import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/api-auth';
import { supabaseAdmin } from '@/lib/supabase-admin';

export async function GET() {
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
  'max_trade_size_sol', 'slippage_bps', 'log_level',
  'stop_loss_pct', 'take_profit_pct', 'trailing_stop_pct',
  'max_open_positions', 'min_sol_reserve',
  'buy_cooldown_ms', 'sell_cooldown_ms',
  'consecutive_logic', 'dca_enabled', 'dca_interval_ms', 'dca_amount_sol',
]);

export async function PATCH(req: Request) {
  const authErr = requireAuth(req);
  if (authErr) return authErr;

  const body = await req.json();
  const { key, value } = body;
  if (!key) return NextResponse.json({ error: 'key required' }, { status: 400 });
  if (!ALLOWED_SETTINGS_KEYS.has(key)) {
    return NextResponse.json({ error: `Unknown setting key: ${key}` }, { status: 400 });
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
