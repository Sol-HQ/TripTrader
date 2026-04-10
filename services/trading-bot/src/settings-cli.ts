#!/usr/bin/env node
/**
 * Pre-UI Settings Page — interactive CLI to review and tune bot settings.
 *
 * Run: pnpm settings
 *
 * Reads current settings from Supabase, displays them, and lets the user
 * update values via simple prompts. Changes are persisted to Supabase.
 */

import 'dotenv/config';
import { createClient } from '@supabase/supabase-js';
import * as readline from 'node:readline';
import {
  HELIUS_PLANS,
  BIRDEYE_PLANS,
  JUPITER_PLANS,
  SUPABASE_PLANS,
  GITHUB_LIMITS,
} from './rate-limits/plans.js';
import { loadSettings, updateSetting, formatSettingsTable } from './settings.js';
import type { BotSettings } from './settings.js';

// ── Helpers ──────────────────────────────────────────────────────

function ask(rl: readline.Interface, question: string): Promise<string> {
  return new Promise((resolve) => rl.question(question, resolve));
}

function printDivider() {
  console.log('─'.repeat(64));
}

function printPlanTable(title: string, plans: Record<string, { planName: string; priceUsd: number }>, currentKey: string) {
  console.log(`\n  ${title}:`);
  for (const [key, plan] of Object.entries(plans)) {
    const marker = key === currentKey ? ' ◄── current' : '';
    console.log(`    [${key}] ${plan.planName} — $${plan.priceUsd}/mo${marker}`);
  }
}

// ── API Limits Dashboard ────────────────────────────────────────

function printApiLimitsDashboard(settings: BotSettings) {
  const hp = HELIUS_PLANS[settings.heliusPlan] ?? HELIUS_PLANS.developer;
  const bp = BIRDEYE_PLANS[settings.birdeyePlan] ?? BIRDEYE_PLANS.standard;
  const jp = JUPITER_PLANS[settings.jupiterPlan] ?? JUPITER_PLANS.basic;
  const sp = SUPABASE_PLANS[settings.supabasePlan] ?? SUPABASE_PLANS.free;

  console.log('\n╔══════════════════════════════════════════════════════════════╗');
  console.log('║              API LIMITS DASHBOARD                          ║');
  console.log('╠══════════════════════════════════════════════════════════════╣');

  console.log('\n  ── Helius ──');
  console.log(`    Plan:             ${hp.planName} ($${hp.priceUsd}/mo)`);
  console.log(`    Credits/month:    ${hp.creditsPerMonth.toLocaleString()}`);
  console.log(`    RPC RPS:          ${hp.rpcRps}`);
  console.log(`    DAS+Enhanced RPS: ${hp.dasEnhancedRps}`);
  console.log(`    sendTx RPS:       ${hp.sendTxRps}`);
  console.log(`    WSS connections:  ${hp.wssConnections}`);
  console.log(`    Enhanced WSS:     ${hp.enhancedWss ? 'YES' : 'NO'}`);
  console.log(`    Webhooks:         ${hp.webhooks}`);

  console.log('\n  ── Birdeye ──');
  console.log(`    Plan:             ${bp.planName} ($${bp.priceUsd}/mo)`);
  console.log(`    Compute Units/mo: ${bp.computeUnitsPerMonth.toLocaleString()}`);
  console.log(`    RPS:              ${bp.rps}`);
  console.log(`    RPM:              ${bp.rpm}`);
  console.log(`    Wallet RPM:       ${bp.walletRpm} (hard limit)`);
  console.log(`    WebSockets:       ${bp.websockets ? 'YES' : 'NO'}`);
  console.log(`    API access:       ${bp.apiAccess} — ${bp.endpointsNote}`);

  console.log('\n  ── Jupiter ──');
  console.log(`    Plan:             ${jp.planName} ($${jp.priceUsd}/mo)`);
  console.log(`    RPS:              ${jp.rps}`);
  console.log(`    Price cache TTL:  ${jp.priceCacheTtlMs / 1000}s (no point polling faster)`);

  console.log('\n  ── Supabase ──');
  console.log(`    Plan:             ${sp.planName} ($${sp.priceUsd}/mo)`);
  console.log(`    DB size:          ${sp.dbSizeMb} MB`);
  console.log(`    Storage:          ${sp.storageSizeGb} GB`);
  console.log(`    Egress:           ${sp.egressGb} GB/mo`);
  console.log(`    Edge invocations: ${sp.edgeFunctionInvocations.toLocaleString()}/mo`);
  console.log(`    Realtime conns:   ${sp.realtimeConnections}`);
  console.log(`    Active projects:  ${sp.projectsActive === -1 ? 'unlimited' : sp.projectsActive}`);
  console.log(`    Inactivity pause: ${sp.inactivityPauseDays === 0 ? 'never' : sp.inactivityPauseDays + ' days'}`);

  console.log('\n  ── GitHub API ──');
  console.log(`    REST requests/hr: ${GITHUB_LIMITS.restRequestsPerHour.toLocaleString()}`);
  console.log(`    GraphQL pts/hr:   ${GITHUB_LIMITS.graphqlPointsPerHour.toLocaleString()}`);
  console.log(`    Search/min:       ${GITHUB_LIMITS.searchRequestsPerMinute}`);

  // ── Budget projections ──

  // Estimate Birdeye usage: 1 OHLCV poll + ~2 CU each
  const birdeyePollsPerHour = 3_600_000 / settings.birdeyeOhlcvPollMs;
  const birdeyeCuPerHour = birdeyePollsPerHour * 2; // ~2 CU per OHLCV request
  const birdeyeCuPerMonth = birdeyeCuPerHour * 730;
  const birdeyePctOfBudget = bp.computeUnitsPerMonth > 0
    ? (birdeyeCuPerMonth / bp.computeUnitsPerMonth * 100).toFixed(1)
    : 'N/A';

  // Estimate Helius: WebSocket is passive, but health checks + any RPC calls
  const heliusHealthPerHour = 3_600_000 / settings.heliusHealthPollMs;
  const heliusCreditsPerHour = heliusHealthPerHour * 1; // 1 credit per health check
  const heliusCreditsPerMonth = heliusCreditsPerHour * 730;
  const heliusPctOfBudget = hp.creditsPerMonth > 0
    ? (heliusCreditsPerMonth / hp.creditsPerMonth * 100).toFixed(3)
    : 'N/A';

  console.log('\n  ── Budget Projections (idle bot, 1 token) ──');
  console.log(`    Birdeye: ~${Math.round(birdeyeCuPerMonth).toLocaleString()} CU/mo (${birdeyePctOfBudget}% of ${bp.computeUnitsPerMonth.toLocaleString()})`);
  console.log(`    Helius:  ~${Math.round(heliusCreditsPerMonth).toLocaleString()} credits/mo (${heliusPctOfBudget}% of ${hp.creditsPerMonth.toLocaleString()})`);
  console.log(`    Jupiter: free (Price V3 has no credit cost)`);

  // Warn if projections are high
  if (Number(birdeyePctOfBudget) > 50) {
    console.log('\n    ⚠  WARNING: Birdeye usage projected >50% of monthly budget!');
    console.log(`       Consider increasing poll interval (currently ${settings.birdeyeOhlcvPollMs / 1000}s)`);
  }

  console.log('\n╚══════════════════════════════════════════════════════════════╝');
}

// ── Interactive Menu ────────────────────────────────────────────

async function interactiveMenu(rl: readline.Interface, supabase: ReturnType<typeof createClient<any, 'public'>>, settings: BotSettings) {
  while (true) {
    console.log('\n  Commands:');
    console.log('    [1] Change plan tier');
    console.log('    [2] Set RPS override');
    console.log('    [3] Set polling intervals');
    console.log('    [4] Set execution mode');
    console.log('    [5] Set dry-run / max trade / slippage');
    console.log('    [6] Set credit thresholds');
    console.log('    [7] Set data retention');
    console.log('    [8] Refresh & show dashboard');
    console.log('    [q] Quit');
    console.log('');

    const choice = (await ask(rl, '  > ')).trim().toLowerCase();

    if (choice === 'q' || choice === 'quit') break;

    switch (choice) {
      case '1': {
        printPlanTable('Helius plans', HELIUS_PLANS, settings.heliusPlan);
        const hp = (await ask(rl, '    New Helius plan key (or Enter to skip): ')).trim();
        if (hp && hp in HELIUS_PLANS) {
          settings.heliusPlan = hp;
          await updateSetting(supabase, 'helius_plan', hp);
        }

        printPlanTable('Birdeye plans', BIRDEYE_PLANS, settings.birdeyePlan);
        const bp = (await ask(rl, '    New Birdeye plan key (or Enter to skip): ')).trim();
        if (bp && bp in BIRDEYE_PLANS) {
          settings.birdeyePlan = bp;
          await updateSetting(supabase, 'birdeye_plan', bp);
        }

        printPlanTable('Jupiter plans', JUPITER_PLANS, settings.jupiterPlan);
        const jp = (await ask(rl, '    New Jupiter plan key (or Enter to skip): ')).trim();
        if (jp && jp in JUPITER_PLANS) {
          settings.jupiterPlan = jp;
          await updateSetting(supabase, 'jupiter_plan', jp);
        }

        printPlanTable('Supabase plans', SUPABASE_PLANS, settings.supabasePlan);
        const sp = (await ask(rl, '    New Supabase plan key (or Enter to skip): ')).trim();
        if (sp && sp in SUPABASE_PLANS) {
          settings.supabasePlan = sp;
          await updateSetting(supabase, 'supabase_plan', sp);
        }
        break;
      }

      case '2': {
        const hRps = (await ask(rl, `    Helius RPS override (current: ${settings.heliusRpsOverride ?? 'plan default'}, blank=clear): `)).trim();
        if (hRps === '') {
          settings.heliusRpsOverride = null;
          await updateSetting(supabase, 'helius_rps_override', null);
        } else if (!isNaN(Number(hRps))) {
          settings.heliusRpsOverride = Number(hRps);
          await updateSetting(supabase, 'helius_rps_override', Number(hRps));
        }

        const bRps = (await ask(rl, `    Birdeye RPS override (current: ${settings.birdeyeRpsOverride ?? 'plan default'}, blank=clear): `)).trim();
        if (bRps === '') {
          settings.birdeyeRpsOverride = null;
          await updateSetting(supabase, 'birdeye_rps_override', null);
        } else if (!isNaN(Number(bRps))) {
          settings.birdeyeRpsOverride = Number(bRps);
          await updateSetting(supabase, 'birdeye_rps_override', Number(bRps));
        }

        const jRps = (await ask(rl, `    Jupiter RPS override (current: ${settings.jupiterRpsOverride ?? 'plan default'}, blank=clear): `)).trim();
        if (jRps === '') {
          settings.jupiterRpsOverride = null;
          await updateSetting(supabase, 'jupiter_rps_override', null);
        } else if (!isNaN(Number(jRps))) {
          settings.jupiterRpsOverride = Number(jRps);
          await updateSetting(supabase, 'jupiter_rps_override', Number(jRps));
        }
        break;
      }

      case '3': {
        const bPoll = (await ask(rl, `    Birdeye OHLCV poll (ms, current: ${settings.birdeyeOhlcvPollMs}): `)).trim();
        if (bPoll && !isNaN(Number(bPoll)) && Number(bPoll) >= 5000) {
          settings.birdeyeOhlcvPollMs = Number(bPoll);
          await updateSetting(supabase, 'birdeye_ohlcv_poll_ms', Number(bPoll));
        }

        const jPoll = (await ask(rl, `    Jupiter price poll (ms, current: ${settings.jupiterPricePollMs}): `)).trim();
        if (jPoll && !isNaN(Number(jPoll)) && Number(jPoll) >= 5000) {
          settings.jupiterPricePollMs = Number(jPoll);
          await updateSetting(supabase, 'jupiter_price_poll_ms', Number(jPoll));
        }

        const hPoll = (await ask(rl, `    Helius health poll (ms, current: ${settings.heliusHealthPollMs}): `)).trim();
        if (hPoll && !isNaN(Number(hPoll)) && Number(hPoll) >= 10000) {
          settings.heliusHealthPollMs = Number(hPoll);
          await updateSetting(supabase, 'helius_health_poll_ms', Number(hPoll));
        }
        break;
      }

      case '4': {
        const mode = (await ask(rl, `    Execution mode [observe|alert|auto] (current: ${settings.executionMode}): `)).trim();
        if (['observe', 'alert', 'auto'].includes(mode)) {
          settings.executionMode = mode as BotSettings['executionMode'];
          await updateSetting(supabase, 'execution_mode', mode);
        }
        break;
      }

      case '5': {
        const dry = (await ask(rl, `    Dry run [true|false] (current: ${settings.dryRun}): `)).trim();
        if (dry === 'true' || dry === 'false') {
          settings.dryRun = dry === 'true';
          await updateSetting(supabase, 'dry_run', settings.dryRun);
        }

        const maxTrade = (await ask(rl, `    Max trade size SOL (current: ${settings.maxTradeSizeSol}): `)).trim();
        if (maxTrade && !isNaN(Number(maxTrade)) && Number(maxTrade) > 0) {
          settings.maxTradeSizeSol = Number(maxTrade);
          await updateSetting(supabase, 'max_trade_size_sol', Number(maxTrade));
        }

        const slip = (await ask(rl, `    Slippage BPS (current: ${settings.slippageBps}): `)).trim();
        if (slip && !isNaN(Number(slip)) && Number(slip) >= 1) {
          settings.slippageBps = Number(slip);
          await updateSetting(supabase, 'slippage_bps', Number(slip));
        }
        break;
      }

      case '6': {
        const warn = (await ask(rl, `    Credit warn threshold 0-1 (current: ${settings.creditWarnThreshold}): `)).trim();
        if (warn && !isNaN(Number(warn)) && Number(warn) > 0 && Number(warn) <= 1) {
          settings.creditWarnThreshold = Number(warn);
          await updateSetting(supabase, 'credit_warn_threshold', Number(warn));
        }

        const stop = (await ask(rl, `    Credit stop threshold 0-1 (current: ${settings.creditStopThreshold}): `)).trim();
        if (stop && !isNaN(Number(stop)) && Number(stop) > 0 && Number(stop) <= 1) {
          settings.creditStopThreshold = Number(stop);
          await updateSetting(supabase, 'credit_stop_threshold', Number(stop));
        }
        break;
      }

      case '7': {
        const ret = (await ask(rl, `    Retention hours (current: ${settings.retentionHours}): `)).trim();
        if (ret && !isNaN(Number(ret)) && Number(ret) >= 1) {
          settings.retentionHours = Number(ret);
          await updateSetting(supabase, 'retention_hours', Number(ret));
        }

        const flush = (await ask(rl, `    Candle flush interval ms (current: ${settings.candleFlushIntervalMs}): `)).trim();
        if (flush && !isNaN(Number(flush)) && Number(flush) >= 5000) {
          settings.candleFlushIntervalMs = Number(flush);
          await updateSetting(supabase, 'candle_flush_interval_ms', Number(flush));
        }
        break;
      }

      case '8': {
        const freshSettings = await loadSettings(supabase);
        Object.assign(settings, freshSettings);
        console.log(formatSettingsTable(settings));
        printApiLimitsDashboard(settings);
        break;
      }

      default:
        console.log('    Unknown command.');
    }
  }
}

// ── Main ────────────────────────────────────────────────────────

async function main() {
  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseKey = process.env.SUPABASE_SERVICE_KEY;

  if (!supabaseUrl || !supabaseKey) {
    console.error('FATAL: SUPABASE_URL and SUPABASE_SERVICE_KEY must be set in .env');
    process.exit(1);
  }

  const supabase = createClient(supabaseUrl, supabaseKey);
  const settings = await loadSettings(supabase);

  console.log('\n  Solana Trading Agent — Settings Dashboard');
  printDivider();
  console.log(formatSettingsTable(settings));
  printApiLimitsDashboard(settings);
  printDivider();

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });

  await interactiveMenu(rl, supabase, settings);

  rl.close();
  console.log('\n  Settings saved. Run `pnpm dev` to start the bot.\n');
}

main().catch((err) => {
  console.error('Settings CLI error:', err);
  process.exit(1);
});
