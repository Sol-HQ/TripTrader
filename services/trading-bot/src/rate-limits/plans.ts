/**
 * Hardcoded rate-limit profiles per service plan tier.
 * Source: official docs (April 2026). Update when upgrading plans.
 *
 * HELIUS  — https://www.helius.dev/docs/billing/credits + /rate-limits
 * JUPITER — https://dev.jup.ag/portal/rate-limits
 * SUPABASE — https://supabase.com/docs/guides/platform/going-into-production#rate-limits
 */

// ── Helius ──────────────────────────────────────────────────────

export interface HeliusPlanLimits {
  planName: string;
  priceUsd: number;
  creditsPerMonth: number;
  rpcRps: number;                    // standard RPC requests/sec
  dasEnhancedRps: number;            // DAS + Enhanced API requests/sec
  sendTxRps: number;                 // sendTransaction/sec
  wssConnections: number;            // max concurrent WSS connections
  wssCreditsPerMb: number;           // credits per 0.1 MB streamed (Enhanced WSS)
  webhooks: number;                  // max webhook endpoints
  webhookCreditPerEvent: number;     // credits per webhook event
  enhancedWss: boolean;              // transactionSubscribe available
}

export const HELIUS_PLANS: Record<string, HeliusPlanLimits> = {
  free: {
    planName: 'Free',
    priceUsd: 0,
    creditsPerMonth: 1_000_000,
    rpcRps: 10,
    dasEnhancedRps: 2,
    sendTxRps: 1,
    wssConnections: 5,
    wssCreditsPerMb: 2,       // 2 credits per 0.1 MB
    webhooks: 1,
    webhookCreditPerEvent: 1,
    enhancedWss: false,
  },
  developer: {
    planName: 'Developer',
    priceUsd: 49,
    creditsPerMonth: 10_000_000,
    rpcRps: 50,
    dasEnhancedRps: 10,
    sendTxRps: 5,
    wssConnections: 25,
    wssCreditsPerMb: 2,
    webhooks: 5,
    webhookCreditPerEvent: 1,
    enhancedWss: true,
  },
  business: {
    planName: 'Business',
    priceUsd: 499,
    creditsPerMonth: 100_000_000,
    rpcRps: 200,
    dasEnhancedRps: 50,
    sendTxRps: 50,
    wssConnections: 50,
    wssCreditsPerMb: 2,
    webhooks: 25,
    webhookCreditPerEvent: 1,
    enhancedWss: true,
  },
  professional: {
    planName: 'Professional',
    priceUsd: 999,
    creditsPerMonth: 200_000_000,
    rpcRps: 500,
    dasEnhancedRps: 100,
    sendTxRps: 100,
    wssConnections: 75,
    wssCreditsPerMb: 2,
    webhooks: 50,
    webhookCreditPerEvent: 1,
    enhancedWss: true,
  },
};

// ── Jupiter Developer Platform ──────────────────────────────────
// Source: https://developers.jup.ag/docs/portal/rate-limits (April 2026)
// All endpoints share one bucket per account (not per key).

export interface JupiterPlanLimits {
  planName: string;
  priceUsd: number;
  rps: number;                       // all endpoints share this bucket
  rpm: number;                       // requests per minute (60s sliding window)
  windowSeconds: number;             // sliding window
  priceCacheTtlMs: number;          // Price V3 caches for 15s, no point spamming
}

export const JUPITER_PLANS: Record<string, JupiterPlanLimits> = {
  keyless: {
    planName: 'Keyless',
    priceUsd: 0,
    rps: 0.5,
    rpm: 30,
    windowSeconds: 60,
    priceCacheTtlMs: 15_000,
  },
  free: {
    planName: 'Free',
    priceUsd: 0,
    rps: 1,
    rpm: 60,
    windowSeconds: 60,
    priceCacheTtlMs: 15_000,
  },
  developer: {
    planName: 'Developer',
    priceUsd: 49,
    rps: 10,
    rpm: 600,
    windowSeconds: 60,
    priceCacheTtlMs: 15_000,
  },
  launch: {
    planName: 'Launch',
    priceUsd: 249,
    rps: 50,
    rpm: 3_000,
    windowSeconds: 60,
    priceCacheTtlMs: 15_000,
  },
  pro: {
    planName: 'Pro',
    priceUsd: 499,
    rps: 150,
    rpm: 9_000,
    windowSeconds: 60,
    priceCacheTtlMs: 15_000,
  },
};

// ── Supabase ────────────────────────────────────────────────────

export interface SupabasePlanLimits {
  planName: string;
  priceUsd: number;
  dbSizeMb: number;
  storageSizeGb: number;
  egressGb: number;
  edgeFunctionInvocations: number;   // per month
  edgeFunctionMaxDurationMs: number;
  edgeFunctionMaxMemoryMb: number;
  maxFunctionsPerProject: number;
  realtimeConnections: number;
  authMau: number;
  projectsActive: number;
  inactivityPauseDays: number;       // 0 = never paused
}

export const SUPABASE_PLANS: Record<string, SupabasePlanLimits> = {
  free: {
    planName: 'Free',
    priceUsd: 0,
    dbSizeMb: 500,
    storageSizeGb: 1,
    egressGb: 5,
    edgeFunctionInvocations: 500_000,
    edgeFunctionMaxDurationMs: 150_000,
    edgeFunctionMaxMemoryMb: 256,
    maxFunctionsPerProject: 100,
    realtimeConnections: 200,
    authMau: 50_000,
    projectsActive: 2,
    inactivityPauseDays: 7,
  },
  pro: {
    planName: 'Pro',
    priceUsd: 25,
    dbSizeMb: 8_000,
    storageSizeGb: 100,
    egressGb: 250,
    edgeFunctionInvocations: 2_000_000,
    edgeFunctionMaxDurationMs: 400_000,
    edgeFunctionMaxMemoryMb: 256,
    maxFunctionsPerProject: 500,
    realtimeConnections: 500,
    authMau: 100_000,
    projectsActive: -1,              // unlimited
    inactivityPauseDays: 0,
  },
  team: {
    planName: 'Team',
    priceUsd: 599,
    dbSizeMb: 8_000,
    storageSizeGb: 100,
    egressGb: 250,
    edgeFunctionInvocations: 2_000_000,
    edgeFunctionMaxDurationMs: 400_000,
    edgeFunctionMaxMemoryMb: 256,
    maxFunctionsPerProject: 1_000,
    realtimeConnections: 500,
    authMau: 100_000,
    projectsActive: -1,
    inactivityPauseDays: 0,
  },
};

// ── GitHub API ──────────────────────────────────────────────────

export interface GitHubPlanLimits {
  restRequestsPerHour: number;
  graphqlPointsPerHour: number;
  secondaryRpmRest: number;         // secondary rate limit
  searchRequestsPerMinute: number;
}

export const GITHUB_LIMITS: GitHubPlanLimits = {
  restRequestsPerHour: 5_000,       // authenticated PAT
  graphqlPointsPerHour: 5_000,
  secondaryRpmRest: 900,
  searchRequestsPerMinute: 30,
};
