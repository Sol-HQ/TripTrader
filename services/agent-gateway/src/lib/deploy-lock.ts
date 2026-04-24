/**
 * Deploy mutex — single in-process lock to serialize deploys.
 *
 * Rail 0.D guarantees: only one deploy runs at a time on this host.
 * Concurrent attempts (e.g. webhook + watchdog firing within the same
 * second) get a busy response and a pointer to the in-flight deploy.
 *
 * The lock is in-process by design — the gateway is a single Node
 * process supervised by Windows Task Scheduler. Multi-process would
 * need a filesystem lock; we don't need that.
 *
 * A 30-minute hard timeout protects against a deploy that hangs forever
 * (frozen pnpm install, network stall, etc.). The lock auto-releases
 * after the timeout so the next trigger can take over.
 */

const LOCK_TIMEOUT_MS = 30 * 60_000;

export interface DeployLockHolder {
  id: string;          // unique deploy id (uuid-ish)
  trigger: string;     // 'manual' | 'webhook' | 'watchdog' | 'cli'
  commitSha?: string;  // target commit (may be unknown until git fetch)
  startedAt: number;   // epoch ms
  releasedAt?: number; // epoch ms when released
}

let current: DeployLockHolder | null = null;
let timeoutHandle: NodeJS.Timeout | null = null;

export function tryAcquireDeployLock(
  meta: Omit<DeployLockHolder, 'startedAt' | 'releasedAt'>,
): { ok: true; holder: DeployLockHolder } | { ok: false; busy: DeployLockHolder } {
  if (current && !current.releasedAt) {
    return { ok: false, busy: current };
  }
  current = { ...meta, startedAt: Date.now() };
  if (timeoutHandle) clearTimeout(timeoutHandle);
  timeoutHandle = setTimeout(() => {
    if (current && !current.releasedAt) {
      console.warn(
        `[deploy-lock] forcibly releasing stuck deploy ${current.id} after ${LOCK_TIMEOUT_MS / 60_000}min`,
      );
      current.releasedAt = Date.now();
    }
  }, LOCK_TIMEOUT_MS);
  return { ok: true, holder: current };
}

export function releaseDeployLock(id: string): void {
  if (current && current.id === id) {
    current.releasedAt = Date.now();
    if (timeoutHandle) {
      clearTimeout(timeoutHandle);
      timeoutHandle = null;
    }
  }
}

export function getCurrentDeploy(): DeployLockHolder | null {
  if (current && !current.releasedAt) return current;
  return null;
}
