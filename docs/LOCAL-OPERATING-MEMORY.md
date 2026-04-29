# LOCAL-OPERATING-MEMORY

Last updated: 2026-04-23
Host: Optimus Knight (TEO)
Author: Cursor (handed off before stand-down)
Scope: Headless primary control-plane memory for UI, agent comms, Cloudflare, and runtime operations.

---

## 1) Identity and Role Mapping (Authoritative)

- **Optimus Knight (TEO)** = primary headless Windows host, source of truth for live operations.
- **Main Agent (Optimus AI)** = orchestration/ops intelligence on TEO.
- **Knight 1 / Knight 2** = execution/data lanes and model/API split roles used by stack policies.
- **System Agent** = privileged maintenance/ops lane (host-level commands, diagnostics, controlled admin actions).
- **Project Agent** = repo/application lane (codebase-aware operations, project-scoped actions).
- **Vercel** = public mirror/control relay only; never canonical key custody host.

---

## 2) Non-Negotiables

- TEO is the real control plane for LIVE behavior.
- Wallet/signing secrets stay off Vercel.
- UI for LIVE must resolve to TEO-hosted path (`ops.knightrader.space` -> tunnel -> `127.0.0.1:3100`).
- Agent chat reliability is first-class; no ambiguous routing.
- Any drift between docs and runtime must be reconciled immediately.

---

## 3) Current Known-Good Runtime State

- Public UI origin: `https://ops.knightrader.space`
- Tunnel path: Cloudflare -> TEO -> `http://127.0.0.1:3100`
- Core ports:
  - `3100` ops-console
  - `4400` agent-gateway
- Cloudflare tunnel service is running and domain resolves with `200 OK`.
- Vercel env origin vars set:
  - `TRADING_HOST_API_BASE=https://ops.knightrader.space`
  - `TEO_OPS_CONSOLE_URL=https://ops.knightrader.space`

---

## 4) End-to-End Chat/Agent Comms Flow

1. User opens UI at `ops.knightrader.space`.
2. User authenticates (PIN/session flow).
3. UI chat sends same-origin request to Next API routes under `/api/agent/teo/*`.
4. Next API proxies to gateway (`:4400`) using server-side config/secrets.
5. Gateway routes to:
   - System Agent (host/admin lane), or
   - Project Agent (repo/project lane), or
   - Tool execution path.
6. Result returns gateway -> Next API -> UI chat panel.

Golden rule: browser should not need to "guess" headless location; server-side routing should be deterministic.

---

## 5) Mode Truth Table

### A) Local Dev (on TEO)

- UI origin: `http://localhost:3100`
- Gateway: `http://127.0.0.1:4400`
- Purpose: diagnostics/build iteration

### B) LAN

- UI origin: `http://<TEO-LAN-IP>:3100`
- Gateway: `http://<TEO-LAN-IP>:4400` (or local loopback from same host)
- Purpose: internal household/device access

### C) Cloudflare Public (Primary Operational Mode)

- UI origin: `https://ops.knightrader.space`
- Tunnel forwards to `127.0.0.1:3100`
- Gateway remains on TEO side
- Purpose: stable remote operations and agent comms

### D) Vercel Mirror

- UI origin: `https://<project>.vercel.app`
- Must rely on explicit proxy base env to reach TEO features
- Purpose: mirror/fallback path, not default operational control plane

---

## 6) Single Source of Truth for Config Intent

- Cloudflare hostname for operator UI: `ops.knightrader.space`
- TEO app ingress target: `127.0.0.1:3100`
- Gateway runtime on TEO: `:4400`
- Vercel pointer vars:
  - `TRADING_HOST_API_BASE`
  - `TEO_OPS_CONSOLE_URL`
- No split-brain between local-storage target and server-side target.

---

## 7) Known Confusion Triggers (Must Eliminate)

- Docs saying "Vercel read-only always" while code can proxy to TEO.
- Mixed auth paths (legacy public PIN headers vs cookie/session flow).
- Gateway CORS too broad (`*`) when public ingress is active.
- Multiple competing "headless URL" knobs (UI-local vs server env).
- Transition docs containing historical statements that conflict with current intended architecture.

---

## 8) Hardening Priorities

### P0 (Immediate)

- Enforce explicit gateway CORS origins (`https://ops.knightrader.space` + local dev origins as needed).
- Consolidate auth path to one primary mechanism.
- Reconcile runtime contract docs with current code behavior.

### P1 (Short)

- Reduce system-agent command blast radius (allowlist over blocklist).
- Add startup config doctor checks and clear UI diagnostics.
- Remove legacy env/deprecated references that cause routing ambiguity.

### P2 (Medium)

- Stronger identity layer (edge access + app roles).
- Durable rate limiting.
- E2E mode tests for Local/LAN/Cloudflare/Vercel.

---

## 9) Daily Operator Checklist (Optimus Knight)

1. Confirm git is current on `main`.
2. Confirm `3100` and `4400` listeners.
3. Confirm tunnel/service healthy.
4. Confirm `https://ops.knightrader.space` returns 200.
5. Open UI, unlock, run chat smoke prompt.
6. Verify agent response path and selected mode.
7. Verify preflight/safety panel status.
8. Log anomalies before making strategy/live changes.

---

## 10) Incident First Actions

### Chat fails

- Check gateway (`:4400`) health first.
- Check UI origin (must be expected host).
- Check proxy/env route consistency.

### Remote UI works but agent errors

- Confirm bearer/session auth state.
- Confirm CORS/origin rules.
- Confirm gateway target from Next route.

### Vercel behaves differently than ops URL

- Treat as mode mismatch first, not random failure.
- Validate `TRADING_HOST_API_BASE` and operational origin expectations.

### Tunnel confusion

- Validate service status.
- Validate active tunnel connections.
- Validate DNS route points to intended tunnel.

---

## 11) Architecture Contract Statement

Optimus Knight (TEO) is the authoritative execution and agent-control environment.
Cloudflare provides stable ingress to the TEO UI.
Knight 1 / Knight 2 roles are managed by policy and runtime configuration.
System Agent and Project Agent are distinct lanes and must remain explicit in UI and logs.
No "mystery routing" is acceptable: every request path should be explainable in one line.

---

## 12) Open Items to Reconcile (No Code Changes Yet)

- Final canonical statement on Vercel's role in live operations.
- Final auth model declaration (single blessed mechanism).
- Final CORS policy and allowed origins list.
- Final "headless target resolution" hierarchy.
- Final operator-facing diagnostics panel spec for mode clarity.

---

## 2026-04-28 Addendum — Stability guardrails applied

- Enforced auth on rules listing endpoint.
- Removed browser-visible gateway-key fallback from server config resolution.
- Added replay guards for both GitHub and Helius webhook receivers.
- Converted chart SSE scheduling to sequential (non-overlapping) polling.
- Added `scripts/tunnel-watchdog.ps1` for bounded self-heal checks.

### Current operating checks

1. `powershell -ExecutionPolicy Bypass -File scripts/uptime-check.ps1`
2. `curl.exe -I https://knightrader.space`
3. `sc.exe query cloudflared`
4. `schtasks /Query /TN "KnighTrader-OpsConsole" /V /FO LIST` (admin shell)
