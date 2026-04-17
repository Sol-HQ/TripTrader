-- 016_client_nonce_idempotency.sql
-- Idempotency key for /api/trade/execute.
--
-- Background:
--   Every live trade goes through alert → Jupiter /order → sign → /execute.
--   The client-side rule engine has an in-memory in-flight guard (inFlightTrades
--   Set in ruleEvaluator.ts) that stops double-fires within a single browser
--   session. But if the tab reloads mid-flight, or if two tabs are open, or
--   if network timing is weird, the same rule could POST twice.
--
--   client_nonce is a random UUID minted client-side per fire attempt.
--   The server checks execution_attempts for an existing row with the same
--   nonce before touching Jupiter. Duplicate POSTs short-circuit with the
--   original execution's result.
--
--   Nonces are scoped globally (not per-wallet) because the client controls
--   them and we treat them as opaque identifiers.

ALTER TABLE execution_attempts
  ADD COLUMN IF NOT EXISTS client_nonce text;

-- Unique when present; allows existing rows to stay NULL.
CREATE UNIQUE INDEX IF NOT EXISTS execution_attempts_client_nonce_uniq
  ON execution_attempts (client_nonce)
  WHERE client_nonce IS NOT NULL;
