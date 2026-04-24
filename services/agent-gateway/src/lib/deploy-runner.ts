/**
 * Deploy runner — the actual deploy pipeline for Rail 0.D.
 *
 * Steps (each emits a structured event for SSE streaming + audit):
 *   1. resolve  — figure out repo root, hostname, prev/target SHAs
 *   2. fetch    — git fetch origin main
 *   3. checkout — git reset --hard <target> (only when not idempotent)
 *   4. install  — pnpm install --frozen-lockfile (only if pnpm-lock.yaml changed)
 *   5. build    — pnpm --filter ops-console build
 *   6. migrate  — REPORT ONLY if supabase/migrations/ changed (do NOT auto-apply)
 *   7. restart  — schtasks /End + /Run for KnighTrader-OpsConsole
 *   8. probe    — HEAD http://127.0.0.1:3100, GET http://127.0.0.1:4400/api/health
 *   9. audit    — finalize Supabase deploy_history row + Telegram notification
 *
 * Security:
 *   - Uses execFile (no shell) so user input cannot inject — though the
 *     only "user input" here is the commit SHA, and that's pinned to
 *     origin/main by the runner itself.
 *   - cwd is pinned to the resolved repo root.
 *   - No env vars from the deploy request body are forwarded to spawns.
 *
 * Idempotency:
 *   - If the resolved target SHA already matches HEAD AND the build is
 *     known-good (probe passes), the runner returns status:'skipped'
 *     without restarting anything.
 */

import { spawn } from 'node:child_process';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hostname } from 'node:os';
import crypto from 'node:crypto';
import { sendTelegram } from './telegram.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

/* ─── Repo root resolution ──────────────────────── */

/**
 * Walk up from the gateway src to find the repo root. The gateway
 * lives at <repo>/services/agent-gateway/src/lib, so the repo root
 * is 4 levels up. Falls back to env override DEPLOY_REPO_ROOT.
 */
export function resolveRepoRoot(): string {
  const override = (process.env.DEPLOY_REPO_ROOT ?? '').trim();
  if (override) return resolve(override);
  // src/lib -> src -> agent-gateway -> services -> <repo>
  return resolve(__dirname, '..', '..', '..', '..');
}

/* ─── Event types (SSE-friendly) ────────────────── */

export type DeployTrigger = 'manual' | 'webhook' | 'watchdog' | 'cli';

export interface DeployEvent {
  ts: number;
  step: string;            // 'resolve' | 'fetch' | 'checkout' | 'install' | 'build' | 'migrate' | 'restart' | 'probe' | 'done'
  level: 'info' | 'warn' | 'error' | 'success';
  message: string;
  data?: Record<string, unknown>;
}

export interface DeployRequest {
  trigger: DeployTrigger;
  triggeredBy?: string;     // optional human label, GitHub user, etc.
  targetSha?: string;       // optional pin (otherwise origin/main HEAD wins)
  skipInstall?: boolean;    // emergency override — skip pnpm install
  skipBuild?: boolean;      // emergency override — skip build
  dryRun?: boolean;         // resolve & log only, perform no mutations
}

export interface DeployResult {
  id: string;
  status: 'success' | 'failed' | 'skipped';
  prevSha: string | null;
  targetSha: string | null;
  durationMs: number;
  stepsSummary: Record<string, { ok: boolean; durationMs: number; note?: string }>;
  logTail: string;
  error?: string;
  events: DeployEvent[];
}

/* ─── execFile-style spawn that captures + streams ── */

interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
  combined: string;
  durationMs: number;
}

function run(
  cmd: string,
  args: string[],
  opts: { cwd: string; timeoutMs?: number; emit?: (line: string) => void } = { cwd: process.cwd() },
): Promise<RunResult> {
  return new Promise((resolveP) => {
    const t0 = Date.now();
    let stdout = '';
    let stderr = '';
    let combined = '';
    const child = spawn(cmd, args, {
      cwd: opts.cwd,
      shell: false,
      windowsHide: true,
      env: process.env,
    });

    const timeout = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* noop */ }
    }, opts.timeoutMs ?? 600_000);

    child.stdout?.on('data', (chunk: Buffer) => {
      const s = chunk.toString('utf8');
      stdout += s;
      combined += s;
      if (opts.emit) for (const line of s.split('\n')) if (line.trim()) opts.emit(line);
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      const s = chunk.toString('utf8');
      stderr += s;
      combined += s;
      if (opts.emit) for (const line of s.split('\n')) if (line.trim()) opts.emit(line);
    });
    child.on('error', (err) => {
      clearTimeout(timeout);
      const s = `\n[spawn error] ${err.message}\n`;
      stderr += s;
      combined += s;
      resolveP({ code: null, stdout, stderr, combined, durationMs: Date.now() - t0 });
    });
    child.on('close', (code) => {
      clearTimeout(timeout);
      resolveP({ code, stdout, stderr, combined, durationMs: Date.now() - t0 });
    });
  });
}

/* ─── Git helpers ───────────────────────────────── */

async function gitHead(cwd: string): Promise<string | null> {
  const r = await run('git', ['rev-parse', 'HEAD'], { cwd, timeoutMs: 10_000 });
  if (r.code !== 0) return null;
  return r.stdout.trim() || null;
}

async function gitRemoteSha(cwd: string, ref = 'origin/main'): Promise<string | null> {
  const r = await run('git', ['rev-parse', ref], { cwd, timeoutMs: 10_000 });
  if (r.code !== 0) return null;
  return r.stdout.trim() || null;
}

async function gitChangedPaths(cwd: string, prevSha: string, targetSha: string): Promise<string[]> {
  const r = await run('git', ['diff', '--name-only', `${prevSha}..${targetSha}`], { cwd, timeoutMs: 15_000 });
  if (r.code !== 0) return [];
  return r.stdout.split('\n').map((s) => s.trim()).filter(Boolean);
}

/* ─── Probe ─────────────────────────────────────── */

async function httpProbe(url: string, method: 'GET' | 'HEAD' = 'GET'): Promise<{ ok: boolean; status?: number; error?: string }> {
  try {
    const res = await fetch(url, { method, signal: AbortSignal.timeout(8_000) });
    return { ok: res.ok, status: res.status };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/* ─── Public API ─────────────────────────────────── */

export interface RunDeployHandle {
  id: string;
  promise: Promise<DeployResult>;
  events: AsyncIterable<DeployEvent>;
}

/**
 * Run a deploy. Returns immediately with an async-iterable event stream
 * the route can pipe to SSE, plus a promise that resolves to the final
 * DeployResult.
 */
export function runDeploy(req: DeployRequest): RunDeployHandle {
  const id = crypto.randomUUID();
  const events: DeployEvent[] = [];
  const subscribers: Array<(e: DeployEvent | null) => void> = [];

  function emit(step: string, level: DeployEvent['level'], message: string, data?: Record<string, unknown>) {
    const e: DeployEvent = { ts: Date.now(), step, level, message, data };
    events.push(e);
    for (const cb of subscribers) cb(e);
  }

  function done() {
    for (const cb of subscribers) cb(null);
  }

  const eventStream: AsyncIterable<DeployEvent> = {
    [Symbol.asyncIterator]() {
      const queue: DeployEvent[] = [...events];
      let resolveNext: ((v: IteratorResult<DeployEvent>) => void) | null = null;
      let finished = false;
      subscribers.push((e) => {
        if (e === null) {
          finished = true;
          if (resolveNext) {
            resolveNext({ value: undefined as unknown as DeployEvent, done: true });
            resolveNext = null;
          }
        } else {
          if (resolveNext) {
            resolveNext({ value: e, done: false });
            resolveNext = null;
          } else {
            queue.push(e);
          }
        }
      });
      return {
        next(): Promise<IteratorResult<DeployEvent>> {
          if (queue.length > 0) {
            return Promise.resolve({ value: queue.shift()!, done: false });
          }
          if (finished) {
            return Promise.resolve({ value: undefined as unknown as DeployEvent, done: true });
          }
          return new Promise((r) => { resolveNext = r; });
        },
      };
    },
  };

  const promise = (async (): Promise<DeployResult> => {
    const t0 = Date.now();
    const stepsSummary: DeployResult['stepsSummary'] = {};
    let prevSha: string | null = null;
    let targetSha: string | null = null;
    const cwd = resolveRepoRoot();
    const host = hostname();

    function recordStep(step: string, ok: boolean, durationMs: number, note?: string) {
      stepsSummary[step] = { ok, durationMs, note };
    }

    function tail(): string {
      const lines = events.map((e) => `[${new Date(e.ts).toISOString()}] ${e.level.toUpperCase()} ${e.step}: ${e.message}`);
      const joined = lines.join('\n');
      return joined.length > 8000 ? joined.slice(-8000) : joined;
    }

    try {
      /* 1. Resolve */
      emit('resolve', 'info', `Repo root: ${cwd}, host: ${host}, trigger: ${req.trigger}`);
      if (!existsSync(join(cwd, '.git'))) {
        throw new Error(`No .git directory at ${cwd}. Set DEPLOY_REPO_ROOT or check filesystem.`);
      }
      prevSha = await gitHead(cwd);
      emit('resolve', 'info', `HEAD before deploy: ${prevSha ?? '(unknown)'}`);

      /* 2. Fetch */
      const fetchStart = Date.now();
      emit('fetch', 'info', 'git fetch --prune origin');
      const fetchRes = await run('git', ['fetch', '--prune', 'origin'], {
        cwd, timeoutMs: 60_000,
        emit: (line) => emit('fetch', 'info', line),
      });
      if (fetchRes.code !== 0) {
        recordStep('fetch', false, Date.now() - fetchStart, `exit ${fetchRes.code}`);
        throw new Error(`git fetch failed (exit ${fetchRes.code})`);
      }
      recordStep('fetch', true, Date.now() - fetchStart);

      targetSha = req.targetSha?.trim() || (await gitRemoteSha(cwd, 'origin/main'));
      if (!targetSha) throw new Error('Could not resolve target SHA from origin/main');
      emit('resolve', 'info', `Target SHA: ${targetSha}`);

      /* Idempotency: if HEAD already at target AND health probes pass, skip. */
      if (prevSha === targetSha) {
        const opsHealth = await httpProbe('http://127.0.0.1:3100/api/health');
        if (opsHealth.ok) {
          emit('done', 'success', `Already at ${targetSha.slice(0, 7)} and ops-console healthy — skipping`);
          done();
          const result: DeployResult = {
            id,
            status: 'skipped',
            prevSha,
            targetSha,
            durationMs: Date.now() - t0,
            stepsSummary,
            logTail: tail(),
            events: [...events],
          };
          await persistAndNotify(result, req, host);
          return result;
        }
        emit('resolve', 'warn', 'HEAD already at target but ops-console unhealthy — proceeding to rebuild + restart');
      }

      if (req.dryRun) {
        emit('done', 'success', `Dry run complete. Would deploy ${prevSha?.slice(0, 7) ?? '?'} → ${targetSha.slice(0, 7)}`);
        done();
        const result: DeployResult = {
          id,
          status: 'success',
          prevSha,
          targetSha,
          durationMs: Date.now() - t0,
          stepsSummary,
          logTail: tail(),
          events: [...events],
        };
        return result;
      }

      /* 3. Checkout */
      const checkoutStart = Date.now();
      emit('checkout', 'info', `git reset --hard ${targetSha}`);
      const checkoutRes = await run('git', ['reset', '--hard', targetSha], {
        cwd, timeoutMs: 30_000,
        emit: (line) => emit('checkout', 'info', line),
      });
      if (checkoutRes.code !== 0) {
        recordStep('checkout', false, Date.now() - checkoutStart, `exit ${checkoutRes.code}`);
        throw new Error(`git reset failed (exit ${checkoutRes.code})`);
      }
      recordStep('checkout', true, Date.now() - checkoutStart);

      /* Determine what changed for conditional install + migrate-warning */
      const changed = prevSha && prevSha !== targetSha
        ? await gitChangedPaths(cwd, prevSha, targetSha)
        : [];
      const lockChanged = changed.some((p) => p === 'pnpm-lock.yaml' || p.endsWith('/pnpm-lock.yaml') || p === 'package.json' || p.endsWith('/package.json'));
      const migrationsChanged = changed.filter((p) => p.startsWith('supabase/migrations/'));

      /* 4. Install (conditional) */
      if (req.skipInstall) {
        emit('install', 'warn', 'skipInstall=true → skipping pnpm install');
        recordStep('install', true, 0, 'skipped by request');
      } else if (lockChanged || prevSha === null) {
        const installStart = Date.now();
        emit('install', 'info', `pnpm install --frozen-lockfile (${changed.length} changed files, lockfile/package.json touched)`);
        const installRes = await run('pnpm', ['install', '--frozen-lockfile'], {
          cwd, timeoutMs: 600_000,
          emit: (line) => emit('install', 'info', line),
        });
        if (installRes.code !== 0) {
          recordStep('install', false, Date.now() - installStart, `exit ${installRes.code}`);
          throw new Error(`pnpm install failed (exit ${installRes.code})`);
        }
        recordStep('install', true, Date.now() - installStart);
      } else {
        emit('install', 'info', `lockfile unchanged across ${changed.length} files → skipping pnpm install`);
        recordStep('install', true, 0, 'lockfile unchanged');
      }

      /* 5. Build */
      if (req.skipBuild) {
        emit('build', 'warn', 'skipBuild=true → skipping ops-console build');
        recordStep('build', true, 0, 'skipped by request');
      } else {
        const buildStart = Date.now();
        emit('build', 'info', 'pnpm --filter ops-console build');
        const buildRes = await run('pnpm', ['--filter', 'ops-console', 'build'], {
          cwd, timeoutMs: 600_000,
          emit: (line) => emit('build', 'info', line),
        });
        if (buildRes.code !== 0) {
          recordStep('build', false, Date.now() - buildStart, `exit ${buildRes.code}`);
          throw new Error(`ops-console build failed (exit ${buildRes.code})`);
        }
        recordStep('build', true, Date.now() - buildStart);
      }

      /* 6. Migrations (REPORT ONLY — never auto-apply) */
      if (migrationsChanged.length > 0) {
        emit(
          'migrate',
          'warn',
          `${migrationsChanged.length} migration file(s) changed. Auto-apply is INTENTIONALLY DISABLED. Run POST /api/db-push manually.`,
          { files: migrationsChanged },
        );
        recordStep('migrate', true, 0, `${migrationsChanged.length} pending — manual apply required`);
      } else {
        recordStep('migrate', true, 0, 'no migrations changed');
      }

      /* 7. Restart ops-console (Windows scheduled task). On non-Windows, skip. */
      if (process.platform === 'win32') {
        const restartStart = Date.now();
        const taskName = process.env.DEPLOY_OPS_TASK_NAME ?? 'KnighTrader-OpsConsole';
        emit('restart', 'info', `schtasks /End /TN ${taskName}`);
        await run('schtasks', ['/End', '/TN', taskName], { cwd, timeoutMs: 15_000, emit: (line) => emit('restart', 'info', line) });
        // Small grace period for the old process to release :3100
        await new Promise((r) => setTimeout(r, 1500));
        emit('restart', 'info', `schtasks /Run /TN ${taskName}`);
        const runRes = await run('schtasks', ['/Run', '/TN', taskName], { cwd, timeoutMs: 15_000, emit: (line) => emit('restart', 'info', line) });
        if (runRes.code !== 0) {
          recordStep('restart', false, Date.now() - restartStart, `schtasks /Run exit ${runRes.code}`);
          throw new Error(`schtasks /Run failed (exit ${runRes.code}) — task name: ${taskName}`);
        }
        recordStep('restart', true, Date.now() - restartStart);
      } else {
        emit('restart', 'warn', `Non-Windows host (${process.platform}) — skipping schtasks restart`);
        recordStep('restart', true, 0, 'non-windows skip');
      }

      /* 8. Probe */
      const probeStart = Date.now();
      // Wait up to 45s for ops-console :3100 to come back. Next.js cold start can be slow.
      let opsOk = false;
      for (let i = 0; i < 15; i++) {
        const p = await httpProbe('http://127.0.0.1:3100/api/health');
        if (p.ok) { opsOk = true; emit('probe', 'success', `ops-console :3100 healthy (HTTP ${p.status})`); break; }
        if (i === 0) emit('probe', 'info', `ops-console :3100 not yet ready (${p.error ?? `HTTP ${p.status}`}) — retrying...`);
        await new Promise((r) => setTimeout(r, 3000));
      }
      const gateway = await httpProbe('http://127.0.0.1:4400/api/health');
      if (gateway.ok) emit('probe', 'success', `agent-gateway :4400 healthy (HTTP ${gateway.status})`);
      else emit('probe', 'warn', `agent-gateway :4400 probe: ${gateway.error ?? `HTTP ${gateway.status}`}`);

      if (!opsOk) {
        recordStep('probe', false, Date.now() - probeStart, 'ops-console did not respond within 45s');
        throw new Error('ops-console health probe failed after restart');
      }
      recordStep('probe', true, Date.now() - probeStart);

      emit('done', 'success', `Deploy complete: ${prevSha?.slice(0, 7) ?? '?'} → ${targetSha.slice(0, 7)} in ${Math.round((Date.now() - t0) / 1000)}s`);
      done();

      const result: DeployResult = {
        id,
        status: 'success',
        prevSha,
        targetSha,
        durationMs: Date.now() - t0,
        stepsSummary,
        logTail: tail(),
        events: [...events],
      };
      await persistAndNotify(result, req, host);
      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      emit('done', 'error', `Deploy FAILED: ${message}`);
      done();
      const result: DeployResult = {
        id,
        status: 'failed',
        prevSha,
        targetSha,
        durationMs: Date.now() - t0,
        stepsSummary,
        logTail: tail(),
        error: message,
        events: [...events],
      };
      await persistAndNotify(result, req, host);
      return result;
    }
  })();

  return { id, promise, events: eventStream };
}

/* ─── Audit + notification ──────────────────────── */

async function persistAndNotify(result: DeployResult, req: DeployRequest, host: string): Promise<void> {
  // Write to Supabase deploy_history if configured.
  await persistToSupabase(result, req, host).catch((err) => {
    console.warn('[deploy-runner] persist failed:', err instanceof Error ? err.message : err);
  });

  // Telegram notification (graceful no-op if not configured).
  const emoji = result.status === 'success' ? '✅' : result.status === 'skipped' ? '⏭️' : '❌';
  const title = `${emoji} *Optimus Deploy ${result.status.toUpperCase()}*`;
  const lines = [
    title,
    `Trigger: \`${req.trigger}\`${req.triggeredBy ? ` (${req.triggeredBy})` : ''}`,
    `Commit: \`${result.prevSha?.slice(0, 7) ?? '?'} → ${result.targetSha?.slice(0, 7) ?? '?'}\``,
    `Duration: ${Math.round(result.durationMs / 1000)}s`,
    `Host: ${host}`,
  ];
  if (result.error) lines.push(`Error: \`${result.error.slice(0, 300)}\``);
  await sendTelegram(lines.join('\n'), { silent: result.status === 'skipped' });
}

async function persistToSupabase(result: DeployResult, req: DeployRequest, host: string): Promise<void> {
  const url = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL ?? '').trim();
  const key = (process.env.SUPABASE_SERVICE_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? '').trim();
  if (!url || !key) return; // graceful no-op
  const endpoint = `${url.replace(/\/$/, '')}/rest/v1/deploy_history`;
  const body = {
    trigger: req.trigger,
    triggered_by: req.triggeredBy ?? null,
    commit_sha: result.targetSha,
    prev_sha: result.prevSha,
    status: result.status,
    started_at: new Date(Date.now() - result.durationMs).toISOString(),
    finished_at: new Date().toISOString(),
    duration_ms: result.durationMs,
    steps_summary: result.stepsSummary,
    log_tail: result.logTail,
    error_message: result.error ?? null,
    host,
  };
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: key,
      Authorization: `Bearer ${key}`,
      Prefer: 'return=minimal',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Supabase insert failed: ${res.status} ${txt.slice(0, 200)}`);
  }
}

// Suppress unused-import warning (statSync, readFileSync) — they are
// reserved for future per-file content checks (e.g. binary lockfile diff).
void readFileSync;
void statSync;
