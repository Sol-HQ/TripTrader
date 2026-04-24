/**
 * Deploy watchdog — insurance timer that auto-deploys when origin/main
 * drifts ahead of the local HEAD.
 *
 * Why this exists: the GitHub webhook is the primary trigger, but
 * webhooks can fail (Cloudflare blip, GitHub outage, secret mismatch).
 * This timer guarantees Optimus catches up within ~20 minutes even if
 * every other channel is down.
 *
 * Jittered interval (default 18-22 min) prevents synchronized
 * thundering-herd if multiple hosts ever run watchdogs.
 *
 * Anchored to wall-clock time but uses setTimeout, not cron — restart
 * resilience is provided by the supervising scheduled task.
 */

import { resolveRepoRoot, runDeploy } from './deploy-runner.js';
import { getCurrentDeploy } from './deploy-lock.js';
import { spawn } from 'node:child_process';

interface WatchdogConfig {
  enabled: boolean;
  minIntervalMs: number;
  maxIntervalMs: number;
}

function readConfig(): WatchdogConfig {
  const enabled = (process.env.DEPLOY_WATCHDOG_ENABLED ?? '0') === '1';
  const minMin = parseInt(process.env.DEPLOY_WATCHDOG_MIN_MINUTES ?? '18', 10);
  const maxMin = parseInt(process.env.DEPLOY_WATCHDOG_MAX_MINUTES ?? '22', 10);
  return {
    enabled,
    minIntervalMs: Math.max(60_000, minMin * 60_000),
    maxIntervalMs: Math.max(120_000, maxMin * 60_000),
  };
}

function jitteredInterval(cfg: WatchdogConfig): number {
  const span = cfg.maxIntervalMs - cfg.minIntervalMs;
  return cfg.minIntervalMs + Math.floor(Math.random() * Math.max(1, span));
}

function runShort(cmd: string, args: string[], cwd: string, timeoutMs = 10_000): Promise<{ code: number | null; out: string }> {
  return new Promise((resolveP) => {
    let out = '';
    const child = spawn(cmd, args, { cwd, shell: false, windowsHide: true });
    const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* noop */ } }, timeoutMs);
    child.stdout?.on('data', (b: Buffer) => { out += b.toString('utf8'); });
    child.stderr?.on('data', (b: Buffer) => { out += b.toString('utf8'); });
    child.on('error', () => { clearTimeout(t); resolveP({ code: null, out }); });
    child.on('close', (code) => { clearTimeout(t); resolveP({ code, out }); });
  });
}

let timer: NodeJS.Timeout | null = null;

async function tick(): Promise<void> {
  const cwd = resolveRepoRoot();
  try {
    if (getCurrentDeploy()) {
      console.log('[watchdog] deploy already in flight — skipping tick');
      return;
    }
    // Cheap remote check that does NOT mutate the local repo.
    const lsRemote = await runShort('git', ['ls-remote', 'origin', 'refs/heads/main'], cwd, 15_000);
    if (lsRemote.code !== 0) {
      console.warn('[watchdog] git ls-remote failed:', lsRemote.out.slice(0, 200));
      return;
    }
    const remoteSha = lsRemote.out.split(/\s+/)[0]?.trim();
    if (!remoteSha || remoteSha.length < 40) {
      console.warn('[watchdog] could not parse remote SHA from ls-remote output');
      return;
    }
    const head = await runShort('git', ['rev-parse', 'HEAD'], cwd, 5_000);
    const headSha = head.out.trim();
    if (head.code === 0 && headSha === remoteSha) {
      // Up to date — nothing to do.
      return;
    }
    console.log(`[watchdog] drift detected: HEAD ${headSha.slice(0, 7)} vs origin/main ${remoteSha.slice(0, 7)} — triggering deploy`);
    const handle = runDeploy({ trigger: 'watchdog', triggeredBy: 'master-clock', targetSha: remoteSha });
    const result = await handle.promise;
    console.log(`[watchdog] deploy ${result.id} finished: ${result.status} in ${Math.round(result.durationMs / 1000)}s`);
  } catch (err) {
    console.warn('[watchdog] tick error:', err instanceof Error ? err.message : err);
  } finally {
    schedule();
  }
}

function schedule(): void {
  const cfg = readConfig();
  if (!cfg.enabled) return;
  const next = jitteredInterval(cfg);
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => { tick().catch(() => { /* noop */ }); }, next);
  console.log(`[watchdog] next tick in ${Math.round(next / 60_000)}min`);
}

export function startDeployWatchdog(): void {
  const cfg = readConfig();
  if (!cfg.enabled) {
    console.log('[watchdog] disabled (set DEPLOY_WATCHDOG_ENABLED=1 to enable)');
    return;
  }
  console.log(`[watchdog] enabled — interval ${Math.round(cfg.minIntervalMs / 60_000)}-${Math.round(cfg.maxIntervalMs / 60_000)}min jittered`);
  schedule();
}

export function stopDeployWatchdog(): void {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
}
