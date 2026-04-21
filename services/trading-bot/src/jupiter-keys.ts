/**
 * Trading-bot mirror of the ops-console Jupiter key policy.
 *
 * This exists because the trading-bot service runs in a separate Node
 * process (not inside the Next.js server) and cannot import
 * `apps/ops-console/lib/jupiter/keys.ts` directly. Rather than wire up
 * a shared workspace package (which would couple build pipelines), we
 * duplicate the minimum policy here. The two modules MUST stay in sync
 * on the KNIGHT1-vs-KNIGHT2 rules:
 *
 *   KNIGHT1 — full access. Allowed for data *and* transactions.
 *             Env: JUPITER_KNIGHT1_API_KEY  (legacy alias: JUPITER_API_KEY)
 *
 *   KNIGHT2 — DATA ONLY. Never used for swap/v2/order with a taker,
 *             swap/v2/execute, or anything with side effects. The
 *             `resolveJupiterKey()` helper throws if asked for a
 *             transaction key when only KNIGHT2 is configured.
 *             Env: JUPITER_KNIGHT2_API_KEY  (legacy alias: JUPITER_DATA_API_KEY)
 *
 * Closes F22 (2026-04-21 scan): `price-poller.ts` was reading
 * `JUPITER_API_KEY` inline, which bypassed the KNIGHT1/KNIGHT2 label
 * system and made key rotation error-prone.
 *
 * See `docs/JUPITER-KEYS.md` for the canonical policy and rotation
 * playbook.
 */

export type JupiterKeyLabel = 'KNIGHT1' | 'KNIGHT2';
export type JupiterPurpose = 'data' | 'transaction';

export interface JupiterKey {
  label: JupiterKeyLabel;
  apiKey: string;
  canTransact: boolean;
}

function readEnv(name: string): string {
  const v = process.env[name];
  return typeof v === 'string' ? v.trim() : '';
}

export function getKnight1(): JupiterKey {
  return {
    label: 'KNIGHT1',
    apiKey: readEnv('JUPITER_KNIGHT1_API_KEY') || readEnv('JUPITER_API_KEY'),
    canTransact: true,
  };
}

export function getKnight2(): JupiterKey {
  return {
    label: 'KNIGHT2',
    apiKey: readEnv('JUPITER_KNIGHT2_API_KEY') || readEnv('JUPITER_DATA_API_KEY'),
    canTransact: false,
  };
}

/**
 * Resolve the right Jupiter key for the given label + purpose. Returns
 * the raw API key string (possibly empty if unconfigured — caller may
 * still issue a keyless request).
 *
 * Throws if asked to use KNIGHT2 for a transaction. This is the
 * non-negotiable guard: KNIGHT2 is data-only.
 */
export function resolveJupiterKey(
  label: JupiterKeyLabel,
  purpose: JupiterPurpose,
): string {
  if (label === 'KNIGHT2' && purpose === 'transaction') {
    throw new Error(
      '[jupiter-keys] KNIGHT2 is DATA-ONLY and cannot be used for transactions.',
    );
  }
  return label === 'KNIGHT1' ? getKnight1().apiKey : getKnight2().apiKey;
}

/**
 * Convenience for the price-poller dual-bucket flow: given whichever
 * bucket the rate-limiter handed us, return the matching key (empty
 * string if unconfigured). Always purpose='data'.
 */
export function resolveDataKey(bucket: 'knight1' | 'knight2'): string {
  const label: JupiterKeyLabel = bucket === 'knight1' ? 'KNIGHT1' : 'KNIGHT2';
  return resolveJupiterKey(label, 'data');
}
