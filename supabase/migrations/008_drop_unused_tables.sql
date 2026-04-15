-- 008: Drop unused tables
-- candles_1s: no ingest pipeline exists, charts are iframe-based (Birdeye/GeckoTerminal)
-- market_events: ingest-worker/market-engine are placeholder stubs, prices come from SSE + Jupiter quotes

DROP TABLE IF EXISTS candles_1s;
DROP TABLE IF EXISTS market_events;
