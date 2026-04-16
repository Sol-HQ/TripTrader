-- ──────────────────────────────────────────────────────
-- 012: Slippage default → 10 bps (0.1%), seed SOL reserve,
--      initialize pipeline clock.
-- ──────────────────────────────────────────────────────

-- 1. Slippage default: 50 bps → 10 bps (0.1%)
--    Only updates if the user never changed it from the original seed.
UPDATE bot_settings
  SET value = '10', updated_at = now()
  WHERE key = 'slippage_bps' AND value = '50';

-- 2. Seed min_sol_reserve if it doesn't exist yet
INSERT INTO bot_settings (key, value)
  VALUES ('min_sol_reserve', '0.05')
  ON CONFLICT (key) DO NOTHING;

-- 3. Seed expanded trading config keys that weren't in migration 003
INSERT INTO bot_settings (key, value) VALUES
  ('stop_loss_pct',      '0'),
  ('take_profit_pct',    '0'),
  ('trailing_stop_pct',  '0'),
  ('max_open_positions', '3'),
  ('buy_cooldown_ms',    '5000'),
  ('sell_cooldown_ms',   '5000'),
  ('consecutive_logic',  'false'),
  ('dca_enabled',        'false'),
  ('dca_interval_ms',    '60000'),
  ('dca_amount_sol',     '0.01')
ON CONFLICT (key) DO NOTHING;

-- 4. Initialize pipeline clock — seed last_purge_at to NOW so the
--    "Last purge: never" display goes away and timers start fresh.
INSERT INTO bot_settings (key, value)
  VALUES ('last_purge_at', to_jsonb(now()::text))
  ON CONFLICT (key) DO UPDATE SET value = to_jsonb(now()::text), updated_at = now();
