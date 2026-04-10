import { loadConfig } from './config.js';
import { initSupabase, purgeStaleData, loadWatchlist, loadRules, flushCandles, getClient } from './state/supabase.js';
import { HeliusStream } from './ingest/helius-stream.js';
import { CandleEngine } from './market/candle-engine.js';
import { PricePoller } from './market/price-poller.js';
import { evaluateRules } from './rules/engine.js';
import { loadSettings, formatSettingsTable } from './settings.js';
import { createRateLimitManager } from './rate-limits/index.js';
import type { NormalizedTradeEvent, StreamHealth } from './types.js';

async function main(): Promise<void> {
  console.log('═══════════════════════════════════════');
  console.log('  Solana Trading Bot — Starting');
  console.log('═══════════════════════════════════════');

  // ── 1. Config ────────────────────────────────────────────────
  const config = loadConfig();
  console.log(`[boot] Retention: ${config.retentionHours}h | Flush interval: ${config.candleFlushIntervalMs}ms`);

  // ── 2. Supabase ──────────────────────────────────────────────
  initSupabase(config);
  await purgeStaleData(config.retentionHours);

  // ── 2b. Load settings from Supabase ──────────────────────────
  const settings = await loadSettings(getClient());
  console.log(formatSettingsTable(settings));

  // ── 2c. Rate-limit manager ───────────────────────────────────
  const rateLimits = createRateLimitManager({
    heliusPlan: settings.heliusPlan,
    birdeyePlan: settings.birdeyePlan,
    jupiterPlan: settings.jupiterPlan,
    heliusRpsOverride: settings.heliusRpsOverride ?? undefined,
    birdeyeRpsOverride: settings.birdeyeRpsOverride ?? undefined,
    jupiterRpsOverride: settings.jupiterRpsOverride ?? undefined,
  });
  console.log('[boot] Rate limiters active:', Object.keys(rateLimits.allStats()).join(', '));

  // ── 3. Load watchlist + rules from Supabase ──────────────────
  const watchlist = await loadWatchlist();
  const rulesRaw = await loadRules();

  if (watchlist.length === 0) {
    console.warn('[boot] Watchlist is empty — add tokens via Supabase before starting.');
    console.warn('[boot] Bot will idle until watchlist is populated.');
  }

  const tokenMints = watchlist.map((w) => w.token_mint);
  console.log(`[boot] Watching ${tokenMints.length} token(s): ${watchlist.map((w) => w.symbol).join(', ') || '(none)'}`);
  console.log(`[boot] Active rules: ${rulesRaw.length}`);

  const ruleConfigs = rulesRaw.map((r) => ({
    id: r.id,
    tokenMint: r.token_mint,
    mode: r.mode as 'observe' | 'alert' | 'auto',
    triggerType: r.trigger_type,
    threshold: r.threshold,
    cooldownMs: r.cooldown_ms,
  }));

  // ── 4. Candle engine (in-memory) ─────────────────────────────
  const candleEngine = new CandleEngine();

  // ── 5. Periodic candle flush to Supabase ─────────────────────
  const flushTimer = setInterval(async () => {
    const candles = candleEngine.drainForFlush();
    await flushCandles(candles);
  }, config.candleFlushIntervalMs);

  // ── 6. Rule evaluation on every trade event ──────────────────
  const onTrade = (event: NormalizedTradeEvent): void => {
    candleEngine.ingest(event);

    // Evaluate rules asynchronously — don't block the event loop
    evaluateRules(ruleConfigs, (mint, count) => candleEngine.getRecent(mint, count)).catch(
      (err) => console.error('[rule-engine] evaluation error:', err),
    );
  };

  const onHealthChange = (health: StreamHealth): void => {
    console.log(`[helius] Stream health: ${health}`);
  };

  // ── 7. Connect to Helius Enhanced WSS ────────────────────────
  const stream = new HeliusStream(config, tokenMints, onTrade, onHealthChange);

  if (tokenMints.length > 0) {
    stream.start();
  }

  // ── 7b. Start price polling (Birdeye OHLCV + Jupiter Price) ──
  const pricePoller = new PricePoller({
    config,
    rateLimits,
    tokenMints,
    birdeyePollMs: settings.birdeyeOhlcvPollMs,
    jupiterPollMs: settings.jupiterPricePollMs,
    onPriceUpdate: onTrade, // feed into same candle engine + rule eval
  });
  pricePoller.start();

  // ── 8. Graceful shutdown ─────────────────────────────────────
  const shutdown = async (): Promise<void> => {
    console.log('\n[shutdown] Shutting down gracefully...');
    stream.stop();
    pricePoller.stop();
    clearInterval(flushTimer);

    // Final flush
    const remaining = candleEngine.drainForFlush();
    if (remaining.length > 0) {
      console.log(`[shutdown] Final flush: ${remaining.length} candles`);
      await flushCandles(remaining);
    }

    console.log('[shutdown] Done. Goodbye.');
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());

  console.log('═══════════════════════════════════════');
  console.log('  Bot running. Press Ctrl+C to stop.');
  console.log('═══════════════════════════════════════');
}

main().catch((err) => {
  console.error('FATAL:', err);
  process.exit(1);
});
