/**
 * Seed script — insert a token into the watchlist + a basic observe rule.
 * Usage: pnpm tsx src/seed-token.ts
 */
import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.SUPABASE_URL!;
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY!;

if (!SUPABASE_URL || !SUPABASE_KEY) {
  console.error('FATAL: SUPABASE_URL and SUPABASE_SERVICE_KEY required in .env');
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SUPABASE_KEY);

const TOKEN_MINT = 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN';
const SYMBOL = 'JUP';

async function main() {
  // ── Insert into watchlists ──
  const { data: wl, error: wlErr } = await supabase
    .from('watchlists')
    .upsert({
      token_mint: TOKEN_MINT,
      symbol: SYMBOL,
      token_tier: 'A',
      auto_trade_allowed: false,
    }, { onConflict: 'token_mint' })
    .select()
    .single();

  if (wlErr) {
    console.error('Watchlist insert failed:', wlErr.message);
  } else {
    console.log('Watchlist:', wl);
  }

  // ── Insert a basic observe rule (price change alert) ──
  const { data: rule, error: ruleErr } = await supabase
    .from('strategy_rules')
    .insert({
      token_mint: TOKEN_MINT,
      mode: 'observe',
      trigger_type: 'price_change_pct',
      threshold: '5',       // 5% price change triggers a log
      persistence_ms: 0,
      cooldown_ms: 60_000,  // 1 min cooldown between triggers
      enabled: true,
    })
    .select()
    .single();

  if (ruleErr) {
    console.error('Rule insert failed:', ruleErr.message);
  } else {
    console.log('Rule:', rule);
  }

  console.log('\nDone. JUP is now in your watchlist. Run `pnpm dev` to start the bot.');
}

main().catch((err) => {
  console.error('FATAL:', err);
  process.exit(1);
});
