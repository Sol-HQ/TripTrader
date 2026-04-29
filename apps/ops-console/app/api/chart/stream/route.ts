import { NextRequest } from 'next/server';
import { requireAuth } from '@/lib/api-auth';
import {
  alternateDataLabel,
  jupiterAuthHeaders,
  getJupiterKeys,
} from '@/lib/jupiter/keys';

/**
 * /api/chart/stream — SSE endpoint streaming Jupiter spot price.
 *
 * Polling strategy (2026-04-20):
 *   Two Jupiter keys configured (KNIGHT1 + KNIGHT2) → alternate between
 *   them every tick at a 500ms cadence. Each key sees ~1 req/s, combined
 *   effective rate ~2 Hz. This keeps both keys safely inside the free
 *   1 RPS bucket while doubling perceived price freshness on the chart.
 *
 *   Only KNIGHT2 configured → all ticks use KNIGHT2 (data-only, safe).
 *   Only KNIGHT1 configured → all ticks use KNIGHT1.
 *   Neither configured       → fall back to keyless calls at the slower
 *                              5s (or fast 1s) cadence.
 *
 * Query params:
 *   mint — token address (required)
 *   fast — "true" reduces the normal 5s cadence to 1s for trigger-near
 *          polling. When either stagger is active we drop to 500ms
 *          regardless of `fast`.
 *
 * Events:
 *   data: { price: number, change24h: number | null, ts: number,
 *           src: 'KNIGHT1' | 'KNIGHT2' | 'keyless' }
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const TICK_INTERVAL_MS = 5_000;          // no keys: 5s
const TICK_INTERVAL_FAST_MS = 1_000;     // single key: 1s
const TICK_INTERVAL_STAGGER_MS = 500;    // both keys: 500ms alternating

let tickCounter = 0;

export async function GET(req: NextRequest) {
  // F13 (2026-04-21): SSE now auth-gated via kt_auth cookie. EventSource
  // can't send Authorization headers, so we rely on the same-origin
  // HttpOnly cookie issued by POST /api/auth/pin.
  const authErr = requireAuth(req);
  if (authErr) return authErr;

  const mint = req.nextUrl.searchParams.get('mint');
  if (!mint) {
    return new Response('mint required', { status: 400 });
  }

  const fast = req.nextUrl.searchParams.get('fast') === 'true';

  // Pick cadence based on how many keys we have.
  //   both keys → 500 ms (alternated, each key ≈ 1 req/s).
  //   one key   → 1 s   (safely inside the free-tier 1 RPS bucket).
  //   no keys   → fast? 1 s : 5 s (keyless endpoints are reliable up to
  //               ~0.5 RPS, so 5 s is the conservative default).
  const keys = getJupiterKeys();
  const keysConfigured =
    (keys.KNIGHT1.apiKey ? 1 : 0) + (keys.KNIGHT2.apiKey ? 1 : 0);

  const intervalMs =
    keysConfigured === 2
      ? TICK_INTERVAL_STAGGER_MS
      : keysConfigured === 1
        ? TICK_INTERVAL_FAST_MS
        : fast
          ? TICK_INTERVAL_FAST_MS
          : TICK_INTERVAL_MS;

  const encoder = new TextEncoder();
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  let alive = true;

  const stream = new ReadableStream({
    start(controller) {
      async function tick() {
        if (!alive) return;
        try {
          const label = alternateDataLabel(tickCounter++);
          const headers: Record<string, string> = {
            ...jupiterAuthHeaders({ purpose: 'data', prefer: label }),
          };
          const src = headers['x-api-key'] ? label : 'keyless';

          const res = await fetch(
            `https://api.jup.ag/price/v3?ids=${encodeURIComponent(mint!)}`,
            { headers, signal: AbortSignal.timeout(4_000) },
          );

          if (!alive) return;

          if (res.ok) {
            const json = await res.json();
            const td = json[mint!];
            if (td?.usdPrice) {
              const payload = JSON.stringify({
                price: td.usdPrice,
                change24h: td.priceChange24h ?? null,
                ts: Math.floor(Date.now() / 1000),
                src,
              });
              controller.enqueue(encoder.encode(`data: ${payload}\n\n`));
            }
          }
        } catch {
          // Skip failed tick — next one will retry with the other key.
        } finally {
          if (alive) {
            timeoutId = setTimeout(tick, intervalMs);
          }
        }
      }

      tick();
    },
    cancel() {
      alive = false;
      if (timeoutId) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
