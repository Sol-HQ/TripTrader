-- 009: Add execution_backend setting (jupiter or helius)
-- Jupiter mode = managed landing via /execute endpoint
-- Helius mode  = staked connections via Helius Sender API

INSERT INTO bot_settings (key, value)
VALUES ('execution_backend', '"jupiter"')
ON CONFLICT (key) DO NOTHING;
