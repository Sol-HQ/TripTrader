/**
 * Hardcoded rate-limit profiles per service plan tier.
 * Source: official docs (April 2026). Update when upgrading plans.
 *
 * HELIUS  — https://www.helius.dev/docs/billing/credits + /rate-limits
 * BIRDEYE — https://docs.birdeye.so/docs/rate-limiting
 * JUPITER — https://dev.jup.ag/portal/rate-limits
 * SUPABASE — https://supabase.com/docs/guides/platform/going-into-production#rate-limits
 * GITHUB  — https://docs.github.com/en/rest/rate-limit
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

// ── Birdeye Data Services ───────────────────────────────────────

export interface BirdeyePlanLimits {
  planName: string;
  priceUsd: number;
  computeUnitsPerMonth: number;
  rps: number;                       // requests per second (per account)
  rpm: number;                       // requests per minute (per account)
  walletRpm: number;                 // wallet API group hard limit
  websockets: boolean;
  apiAccess: 'limited' | 'most' | 'all';
  endpointsNote: string;             // what endpoints are available
}

export const BIRDEYE_PLANS: Record<string, BirdeyePlanLimits> = {
  standard: {
    planName: 'Standard (Free)',
    priceUsd: 0,
    computeUnitsPerMonth: 30_000,
    rps: 1,
    rpm: 60,
    walletRpm: 30,
    websockets: false,
    apiAccess: 'limited',
    endpointsNote: 'Only 3 endpoints: Token Overview, OHLCV, Price',
  },
  lite: {
    planName: 'Lite',
    priceUsd: 39,
    computeUnitsPerMonth: 1_500_000,
    rps: 15,
    rpm: 900,
    walletRpm: 30,
    websockets: false,
    apiAccess: 'most',
    endpointsNote: 'Full set of all APIs except WebSocket',
  },
  starter: {
    planName: 'Starter',
    priceUsd: 99,
    computeUnitsPerMonth: 5_000_000,
    rps: 15,
    rpm: 900,
    walletRpm: 30,
    websockets: false,
    apiAccess: 'most',
    endpointsNote: 'Full set of all APIs except WebSocket',
  },
  premium: {
    planName: 'Premium',
    priceUsd: 199,
    computeUnitsPerMonth: 15_000_000,
    rps: 50,
    rpm: 3000,
    walletRpm: 30,
    websockets: false,
    apiAccess: 'most',
    endpointsNote: 'Full set of all APIs except WebSocket',
  },
  premium_plus: {
    planName: 'Premium Plus',
    priceUsd: 250,
    computeUnitsPerMonth: 20_000_000,
    rps: 50,
    rpm: 3000,
    walletRpm: 30,
    websockets: true,
    apiAccess: 'most',
    endpointsNote: 'Most APIs + 500 WebSocket connections',
  },
  business: {
    planName: 'Business',
    priceUsd: 499,
    computeUnitsPerMonth: 50_000_000,
    rps: 100,
    rpm: 6000,
    walletRpm: 30,
    websockets: true,
    apiAccess: 'all',
    endpointsNote: 'All APIs + 2000 WebSocket connections',
  },
};

// ── Jupiter Developer Platform ──────────────────────────────────

export interface JupiterPlanLimits {
  planName: string;
  priceUsd: number;
  rps: number;                       // all endpoints share this bucket
  windowSeconds: number;             // sliding window
  ultraSwapBaseQuota: number;        // /execute base quota per 10s window
  priceCacheTtlMs: number;          // Price V3 caches for 15s, no point spamming
}

export const JUPITER_PLANS: Record<string, JupiterPlanLimits> = {
  basic: {
    planName: 'Basic (Free)',
    priceUsd: 0,
    rps: 1,
    windowSeconds: 60,
    ultraSwapBaseQuota: 50,
    priceCacheTtlMs: 15_000,
  },
  pro1: {
    planName: 'Pro I',
    priceUsd: 200,
    rps: 10,
    windowSeconds: 60,
    ultraSwapBaseQuota: 50,
    priceCacheTtlMs: 15_000,
  },
  pro2: {
    planName: 'Pro II',
    priceUsd: 1_000,
    rps: 50,
    windowSeconds: 60,
    ultraSwapBaseQuota: 50,
    priceCacheTtlMs: 15_000,
  },
  pro3: {
    planName: 'Pro III',
    priceUsd: 2_000,
    rps: 100,
    windowSeconds: 60,
    ultraSwapBaseQuota: 50,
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
