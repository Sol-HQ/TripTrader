/**
 * Deploy routes — Rail 0.D HTTP surface.
 *
 *   POST /api/deploy        — kick off a deploy. SSE stream of progress.
 *   GET  /api/deploy/status — what's running right now (or null).
 *   POST /api/db-push       — manual `supabase db push --linked`.
 *
 * All require the same Bearer auth as the rest of the gateway. Webhook
 * verification (HMAC for GitHub) is performed by the ops-console proxy
 * BEFORE forwarding to /api/deploy — the gateway only accepts requests
 * that already passed through the auth wall.
 */

import express from 'express';
import { spawn } from 'node:child_process';
import { runDeploy, resolveRepoRoot, type DeployRequest, type DeployTrigger } from '../lib/deploy-runner.js';
import { tryAcquireDeployLock, releaseDeployLock, getCurrentDeploy } from '../lib/deploy-lock.js';

export function mountDeployRoutes(app: express.Express): void {
  /* ── Status ── */
  app.get('/api/deploy/status', (_req, res) => {
    const cur = getCurrentDeploy();
    res.json({
      ok: true,
      inFlight: cur ? { id: cur.id, trigger: cur.trigger, commitSha: cur.commitSha, startedAt: cur.startedAt, ageMs: Date.now() - cur.startedAt } : null,
    });
  });

  /* ── Trigger ── */
  app.post('/api/deploy', async (req, res) => {
    const body = (req.body ?? {}) as Partial<DeployRequest> & { stream?: boolean };
    const trigger: DeployTrigger = (body.trigger as DeployTrigger) ?? 'manual';
    if (!['manual', 'webhook', 'watchdog', 'cli'].includes(trigger)) {
      res.status(400).json({ ok: false, error: 'trigger must be manual|webhook|watchdog|cli' });
      return;
    }
    const lock = tryAcquireDeployLock({
      id: '',                          // placeholder; runner generates real id
      trigger,
      commitSha: body.targetSha,
    });
    if (!lock.ok) {
      res.status(409).json({
        ok: false,
        error: 'A deploy is already in flight',
        busy: lock.busy,
      });
      return;
    }

    const deployReq: DeployRequest = {
      trigger,
      triggeredBy: typeof body.triggeredBy === 'string' ? body.triggeredBy : undefined,
      targetSha: typeof body.targetSha === 'string' ? body.targetSha : undefined,
      skipInstall: body.skipInstall === true,
      skipBuild: body.skipBuild === true,
      dryRun: body.dryRun === true,
    };
    const handle = runDeploy(deployReq);
    // Replace placeholder lock id with real runner id so /api/deploy/status reports correctly.
    lock.holder.id = handle.id;

    const wantsStream = body.stream !== false; // default to streaming

    if (wantsStream) {
      res.status(200);
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders?.();
      // Initial event with deploy id so the client can correlate.
      res.write(`event: start\ndata: ${JSON.stringify({ id: handle.id, trigger, dryRun: deployReq.dryRun === true })}\n\n`);

      let clientGone = false;
      req.on('close', () => { clientGone = true; });

      try {
        for await (const ev of handle.events) {
          if (clientGone) break;
          res.write(`event: ${ev.step}\ndata: ${JSON.stringify(ev)}\n\n`);
        }
        const result = await handle.promise;
        if (!clientGone) {
          res.write(`event: result\ndata: ${JSON.stringify(result)}\n\n`);
          res.end();
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (!clientGone) {
          res.write(`event: error\ndata: ${JSON.stringify({ error: message })}\n\n`);
          res.end();
        }
      } finally {
        releaseDeployLock(handle.id);
      }
    } else {
      try {
        const result = await handle.promise;
        res.json({ ok: result.status !== 'failed', result });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        res.status(500).json({ ok: false, error: message });
      } finally {
        releaseDeployLock(handle.id);
      }
    }
  });

  /* ── Supabase migration push (manual, gated) ── */
  app.post('/api/db-push', async (req, res) => {
    const body = (req.body ?? {}) as { confirm?: string; dryRun?: boolean };
    if (body.confirm !== 'PUSH-MIGRATIONS') {
      res.status(400).json({
        ok: false,
        error: 'Confirmation required. POST { "confirm": "PUSH-MIGRATIONS" } to apply.',
      });
      return;
    }
    const cwd = resolveRepoRoot();
    const args = ['db', 'push', '--linked'];
    if (body.dryRun === true) args.push('--dry-run');
    const t0 = Date.now();
    let stdout = '';
    let stderr = '';
    const child = spawn('supabase', args, { cwd, shell: false, windowsHide: true });
    const timeout = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* noop */ } }, 180_000);
    child.stdout.on('data', (b: Buffer) => { stdout += b.toString('utf8'); });
    child.stderr.on('data', (b: Buffer) => { stderr += b.toString('utf8'); });
    child.on('error', (err) => {
      clearTimeout(timeout);
      res.status(500).json({ ok: false, error: err.message, hint: 'Is the supabase CLI installed and on PATH?' });
    });
    child.on('close', (code) => {
      clearTimeout(timeout);
      if (res.headersSent) return;
      const ok = code === 0;
      res.status(ok ? 200 : 500).json({
        ok,
        code,
        durationMs: Date.now() - t0,
        stdout: stdout.slice(-4000),
        stderr: stderr.slice(-4000),
      });
    });
  });
}
