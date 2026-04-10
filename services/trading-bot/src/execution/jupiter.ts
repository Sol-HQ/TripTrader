import type { ExecutionIntent } from '../types.js';
import type { RateLimitManager } from '../rate-limits/index.js';

/**
 * Jupiter execution stub.
 * Phase 1: log-only. No actual transactions.
 * Phase 2: paper execution (simulate without sending).
 * Phase 3+: real execution via Jupiter API + local signing.
 */
export async function executeIntent(intent: ExecutionIntent, rateLimits?: RateLimitManager): Promise<void> {
  if (intent.dryRun || intent.mode !== 'auto') {
    console.log(
      `[jupiter] DRY RUN — would ${intent.side} ${intent.amount} of ${intent.tokenMint} (reason: ${intent.reason})`,
    );
    return;
  }

  // Phase 3+: acquire rate-limit token before any Jupiter API call
  if (rateLimits) {
    await rateLimits.jupiterApi.acquire();
  }

  // Phase 3+: This is where Jupiter quote → build → sign → send goes.
  // For now, refuse to execute live trades.
  console.warn(
    `[jupiter] BLOCKED — live execution not implemented. Intent: ${intent.side} ${intent.amount} of ${intent.tokenMint}`,
  );
}
