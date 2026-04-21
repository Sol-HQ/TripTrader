/**
 * Centralized rate-limit manager.
 *
 * Creates per-service RateLimiter + CreditTracker instances
 * based on the user's plan selections.
 *
 * All outbound API calls go through:
 *   await rateLimits.helius.acquire();
 *   rateLimits.heliusCredits.record(1);
 */

import { RateLimiter } from './limiter.js';
import { CreditTracker } from './credits.js';
import { DualBucketLimiter } from './dual-bucket.js';
import {
  HELIUS_PLANS,
  JUPITER_PLANS,
  type HeliusPlanLimits,
  type JupiterPlanLimits,
} from './plans.js';

export interface RateLimitManagerOpts {
  heliusPlan: string;   // key in HELIUS_PLANS
  jupiterPlan: string;  // key in JUPITER_PLANS
  /** Optional user overrides — never exceed plan limits, but can lower */
  heliusRpsOverride?: number;
  jupiterRpsOverride?: number;
  /** Enable dual-bucket (keyed + keyless) Jupiter strategy. Default: true */
  jupiterDualBucket?: boolean;
}

export interface RateLimitManager {
  heliusRpc: RateLimiter;
  heliusDas: RateLimiter;
  heliusSendTx: RateLimiter;
  heliusCredits: CreditTracker;

  /** Single-bucket Jupiter limiter (legacy compat) */
  jupiterApi: RateLimiter;

  /** Dual-bucket Jupiter limiter (KNIGHT1 trade+data + KNIGHT2 data-only) */
  jupiterDual: DualBucketLimiter;

  /** Dump all stats for observability / settings page */
  allStats(): Record<string, unknown>;
}

export function createRateLimitManager(opts: RateLimitManagerOpts): RateLimitManager {
  // ── Helius ──
  const hp: HeliusPlanLimits = HELIUS_PLANS[opts.heliusPlan] ?? HELIUS_PLANS.developer;
  const heliusRpcRps = clampOverride(hp.rpcRps, opts.heliusRpsOverride);

  const heliusRpc = new RateLimiter({
    rps: heliusRpcRps,
    burst: Math.ceil(heliusRpcRps * 1.2),
    name: 'helius-rpc',
  });
  const heliusDas = new RateLimiter({
    rps: hp.dasEnhancedRps,
    burst: hp.dasEnhancedRps,
    name: 'helius-das',
  });
  const heliusSendTx = new RateLimiter({
    rps: hp.sendTxRps,
    burst: hp.sendTxRps,
    name: 'helius-sendtx',
  });
  const heliusCredits = new CreditTracker({
    name: 'helius-credits',
    monthlyBudget: hp.creditsPerMonth,
  });

  // ── Jupiter ──
  const jp: JupiterPlanLimits = JUPITER_PLANS[opts.jupiterPlan] ?? JUPITER_PLANS.free;
  const jupRps = clampOverride(jp.rps, opts.jupiterRpsOverride);

  const jupiterApi = new RateLimiter({
    rps: jupRps,
    burst: jupRps,
    name: 'jupiter-api',
  });

  // Dual-bucket: KNIGHT1 + KNIGHT2 — each at the plan's RPS, alternated
  // so the effective data-poll rate ≈ 2x the plan RPS when both keys are
  // configured. KNIGHT2 is enabled only when JUPITER_KNIGHT2_API_KEY is
  // present; otherwise the bucket falls through to KNIGHT1.
  const knight2Configured = Boolean(
    (process.env.JUPITER_KNIGHT2_API_KEY ?? process.env.JUPITER_DATA_API_KEY ?? '').trim(),
  );
  const jupiterDual = new DualBucketLimiter({
    knight1Rps: jupRps,
    knight2Rps: jupRps,
    enableKnight2: opts.jupiterDualBucket !== false && knight2Configured,
  });

  return {
    heliusRpc,
    heliusDas,
    heliusSendTx,
    heliusCredits,
    jupiterApi,
    jupiterDual,
    allStats() {
      return {
        heliusRpc: heliusRpc.stats(),
        heliusDas: heliusDas.stats(),
        heliusSendTx: heliusSendTx.stats(),
        heliusCredits: heliusCredits.stats(),
        jupiterApi: jupiterApi.stats(),
        jupiterDual: jupiterDual.stats(),
      };
    },
  };
}

/** Clamp a user override so it never exceeds the plan max */
function clampOverride(planMax: number, override?: number): number {
  if (override === undefined) return planMax;
  return Math.min(Math.max(1, override), planMax);
}

export { RateLimiter } from './limiter.js';
export { DualBucketLimiter, type BucketKind } from './dual-bucket.js';
export { CreditTracker } from './credits.js';
export * from './plans.js';
