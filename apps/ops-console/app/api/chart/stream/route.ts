import { NextRequest } from 'next/server';

/**
 * /api/chart/stream — SSE endpoint streaming Jupiter spot price every 1 second.
 *
 * Query params:
 *   mint — token address (required)
 *
 * Events:
 *   data: { price: number, change24h: number | null, ts: number }
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const JUPITER_KEY = process.env.JUPITER_API_KEY ?? '';
const TICK_INTERVAL_MS = 5_000;         // 5 seconds — sufficient for monitoring, saves Jupiter quota
const TICK_INTERVAL_FAST_MS = 1_000;    // fast mode: 1s polling when price nears trigger

/**
 * Dual-bucket stagger: alternate keyed (1 RPS) and keyless (0.5 RPS)
 * ticks to achieve ~1.5x throughput. Keyed ticks send x-api-key for
 * Jupiter Developer Portal tracking; keyless ticks omit it.
 */
let tickCounter = 0;

export async function GET(req: NextRequest) {
  const mint = req.nextUrl.searchParams.get('mint');
  if (!mint) {
    return new Response('mint required', { status: 400 });
  }

  // fast=true: 250ms interval for adaptive polling (when price is near a trigger threshold)
  const fast = req.nextUrl.searchParams.get('fast') === 'true';
  const intervalMs = fast ? TICK_INTERVAL_FAST_MS : TICK_INTERVAL_MS;

  const encoder = new TextEncoder();
  let intervalId: ReturnType<typeof setInterval> | null = null;
  let alive = true;

  const stream = new ReadableStream({
    start(controller) {
      async function tick() {
        if (!alive) return;
        try {
          // Dual-bucket stagger: even ticks use API key, every 3rd tick goes keyless
          // Pattern: keyed, keyed, keyless, keyed, keyed, keyless... (2:1 ratio)
          tickCounter++;
          const useKey = (tickCounter % 3 !== 0);

          const headers: Record<string, string> = {};
          if (useKey && JUPITER_KEY) headers['x-api-key'] = JUPITER_KEY;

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
              });
              controller.enqueue(encoder.encode(`data: ${payload}\n\n`));
            }
          }
        } catch {
          // Skip failed tick — next one will retry
        }
      }

      // Send initial tick immediately
      tick();
      // Then every intervalMs
      intervalId = setInterval(tick, intervalMs);
    },
    cancel() {
      alive = false;
      if (intervalId) {
        clearInterval(intervalId);
        intervalId = null;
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
