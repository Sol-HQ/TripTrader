/**
 * Jupiter API key registry — KNIGHT1 and KNIGHT2.
 *
 * Two keys, two jobs, enforced at the type and runtime level:
 *
 *   KNIGHT1 — full-access Jupiter key.
 *     • Used for swap/v2/order (quote-for-swap), swap/v2/execute, and
 *       any data endpoint when KNIGHT2 is unavailable.
 *     • Only this key may be passed to a `purpose: 'transaction'` call.
 *
 *   KNIGHT2 — DATA-ONLY Jupiter key.
 *     • Used for price/v3, price/v2, tokens/v2/search, and any other
 *       read-only metadata or price endpoint.
 *     • NEVER used for swap/v2/order with a `taker`, swap/v2/execute,
 *       or any transaction side effect. The runtime guard below
 *       throws if someone tries.
 *
 * Why the split: KNIGHT2 is an independent free-tier Jupiter key with its
 * own RPS budget. Using it for data means the data-side quota does not
 * eat into KNIGHT1's swap quota, and staggered polling gives the operator
 * effectively 2 Hz price refresh with neither key exceeding 1 req/s.
 *
 * Env vars (server-side only — never NEXT_PUBLIC_*):
 *   JUPITER_KNIGHT1_API_KEY    | alias: JUPITER_API_KEY (back-compat)
 *   JUPITER_KNIGHT1_ORG_ID
 *   JUPITER_KNIGHT2_API_KEY    | alias: JUPITER_DATA_API_KEY
 *   JUPITER_KNIGHT2_ORG_ID
 *
 * See docs/JUPITER-KEYS.md for the full integration map, rotation
 * playbook, and why KNIGHT2 must never be given a taker parameter.
 */

export type JupiterKeyLabel = 'KNIGHT1' | 'KNIGHT2';

/** A purpose tag forces callers to declare intent up-front. */
export type JupiterPurpose = 'data' | 'transaction';

export interface JupiterKeyInfo {
  label: JupiterKeyLabel;
  /** The raw API key (empty string means "not configured"). */
  apiKey: string;
  /** Organization ID if the key issuer provided one; empty if unknown. */
  orgId: string;
  /** `true` if this key is permitted to sign / submit transactions. */
  canTransact: boolean;
  /** `true` if this key is permitted for read-only data fetches. */
  canReadData: boolean;
}

function readEnv(name: string, fallback = ''): string {
  const v = process.env[name];
  return typeof v === 'string' ? v.trim() : fallback;
}

/**
 * Build a snapshot of both keys from the current environment. Evaluated
 * on every call so tests / hot reloads see updated env values.
 */
export function getJupiterKeys(): Record<JupiterKeyLabel, JupiterKeyInfo> {
  const knight1ApiKey =
    readEnv('JUPITER_KNIGHT1_API_KEY') || readEnv('JUPITER_API_KEY');
  const knight2ApiKey =
    readEnv('JUPITER_KNIGHT2_API_KEY') || readEnv('JUPITER_DATA_API_KEY');

  return {
    KNIGHT1: {
      label: 'KNIGHT1',
      apiKey: knight1ApiKey,
      orgId: readEnv('JUPITER_KNIGHT1_ORG_ID'),
      canTransact: true,
      canReadData: true,
    },
    KNIGHT2: {
      label: 'KNIGHT2',
      apiKey: knight2ApiKey,
      orgId: readEnv('JUPITER_KNIGHT2_ORG_ID'),
      canTransact: false,
      canReadData: true,
    },
  };
}

/**
 * Resolve an API key to use for a specific call.
 *
 * @param purpose  'transaction' forces KNIGHT1. 'data' prefers KNIGHT2
 *                 with KNIGHT1 as fallback.
 * @param prefer   Optional override — ask for a specific label. Still
 *                 subject to the guard (KNIGHT2 can't be forced into a
 *                 transaction call).
 *
 * @returns `{ label, apiKey }`. `apiKey` may be empty string when no
 *          key is configured — callers can choose to proceed keyless
 *          (some Jupiter endpoints accept this) or to abort.
 *
 * Throws when `purpose === 'transaction'` and the caller tries to use
 * `KNIGHT2`, regardless of what's configured. This is a programming
 * error, not a runtime input error — the goal is to fail CI / dev
 * immediately and never silently broadcast a tx signed under the
 * data-only key.
 */
export function resolveJupiterKey(opts: {
  purpose: JupiterPurpose;
  prefer?: JupiterKeyLabel;
}): { label: JupiterKeyLabel; apiKey: string; orgId: string } {
  const keys = getJupiterKeys();

  if (opts.purpose === 'transaction') {
    if (opts.prefer === 'KNIGHT2') {
      throw new Error(
        '[jupiter/keys] REFUSING to use KNIGHT2 for a transaction call. ' +
          'KNIGHT2 is data-only by policy. Use KNIGHT1 or drop the prefer hint.',
      );
    }
    const k1 = keys.KNIGHT1;
    return { label: k1.label, apiKey: k1.apiKey, orgId: k1.orgId };
  }

  // purpose === 'data'
  // Prefer KNIGHT2 (data-dedicated, preserves KNIGHT1's swap quota). Fall
  // back to KNIGHT1 if KNIGHT2 isn't configured. Honor explicit prefer
  // hints unless they're nonsensical.
  const preferred = opts.prefer ? keys[opts.prefer] : null;
  if (preferred?.apiKey) {
    return {
      label: preferred.label,
      apiKey: preferred.apiKey,
      orgId: preferred.orgId,
    };
  }

  if (keys.KNIGHT2.apiKey) {
    return {
      label: 'KNIGHT2',
      apiKey: keys.KNIGHT2.apiKey,
      orgId: keys.KNIGHT2.orgId,
    };
  }

  return {
    label: 'KNIGHT1',
    apiKey: keys.KNIGHT1.apiKey,
    orgId: keys.KNIGHT1.orgId,
  };
}

/**
 * Build the `x-api-key` header (plus optional org header) for a Jupiter
 * call. Returns `{}` if no key is configured so you can spread it into
 * `fetch()` headers unconditionally.
 */
export function jupiterAuthHeaders(opts: {
  purpose: JupiterPurpose;
  prefer?: JupiterKeyLabel;
}): Record<string, string> {
  const resolved = resolveJupiterKey(opts);
  if (!resolved.apiKey) return {};
  return { 'x-api-key': resolved.apiKey };
}

/**
 * Alternating label source for staggered polling — returns KNIGHT1 on
 * even ticks, KNIGHT2 on odd ticks. If only one of the two keys is
 * configured, all ticks collapse to the available key (no exceptions).
 *
 * Usage:
 *   const label = alternateDataLabel(tickCounter++);
 *   const headers = jupiterAuthHeaders({ purpose: 'data', prefer: label });
 */
export function alternateDataLabel(tickCounter: number): JupiterKeyLabel {
  const keys = getJupiterKeys();
  if (!keys.KNIGHT1.apiKey && keys.KNIGHT2.apiKey) return 'KNIGHT2';
  if (!keys.KNIGHT2.apiKey && keys.KNIGHT1.apiKey) return 'KNIGHT1';
  return tickCounter % 2 === 0 ? 'KNIGHT1' : 'KNIGHT2';
}

/**
 * Snapshot for diagnostics / settings UI. NEVER returns the raw key
 * value — only the label, a boolean "configured", and the orgId, which
 * is not a secret.
 */
export function getJupiterKeyStatus(): Array<{
  label: JupiterKeyLabel;
  configured: boolean;
  orgId: string;
  role: 'trade + data' | 'data only';
}> {
  const keys = getJupiterKeys();
  return [
    {
      label: 'KNIGHT1',
      configured: Boolean(keys.KNIGHT1.apiKey),
      orgId: keys.KNIGHT1.orgId,
      role: 'trade + data',
    },
    {
      label: 'KNIGHT2',
      configured: Boolean(keys.KNIGHT2.apiKey),
      orgId: keys.KNIGHT2.orgId,
      role: 'data only',
    },
  ];
}
