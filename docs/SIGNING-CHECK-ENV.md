# Signing check: what to type, where, and when

**If “one Vercel URL + keys only on the box” is confusing, read first:** `docs/VERCEL-AND-TRADING-BOX-PLAIN-ENGLISH.md` (copy-paste friendly).

## How this fits your setup (Vercel + trading box)

- **Vercel** is a good place to host the *same* app, use free tiers, and keep work off the headless box. That is a valid, common pattern.
- **The machine with `TRADING_WALLET_PRIVATE_KEY`** is where **LIVE** signing actually runs. The browser only talks to **whichever** server the URL in the address bar points at.
- **Goal “everything on the box + Git later”** is compatible: the trading host runs the full site; you can still keep a Vercel project as a **second deploy** (read-only / Simulate, or same code with public env) as a **fallback** — same repo, add env vars, deploy.

This doc is only about the **optional** `TEO_OPS_CONSOLE_URL` wiring.

---

## You only need to read this if you use **two** URLs

| Situation | What you do |
|-----------|----------------|
| You **always** open the dashboard on the **trading machine** (its hostname or tunnel to that box) | **Don’t** set `TEO_OPS_CONSOLE_URL`. Open **Autopilot → Safety** and click **Check this page**. |
| You **sometimes** open a **different** site (e.g. `project.vercel.app`) and want **Check trading box** to ask the trading host if it is healthy | Set the variables **exactly** as below on **that other deploy** (Vercel or laptop dev). |

If you are always on the trading URL, the second column never applies; no extra “homework”.

---

## Exact inputs (only when you need “Check trading box” from another host)

The **server** that serves the page you opened (e.g. Vercel) will call your trading host with HTTPS. The app **cannot** invent your tunnel URL; you set it once.

### 1) On the **Vercel project** (or the `.env.local` of `pnpm dev` on your laptop, if you test from the laptop)

| Variable | Where to set | Value to enter |
|----------|----------------|------------------|
| `TEO_OPS_CONSOLE_URL` | Vercel: **Settings → Environment Variables** (Production / Preview as needed). Local dev: `apps/ops-console/.env.local` | **Base URL** of the Next app **on the trading machine**, with **no** path and **no** trailing slash. **Examples (use yours):** `https://trader.yourdomain.com` or `https://knight-abc123.ts.net` if Vercel can reach it. **Bad on Vercel:** `http://192.168.1.10:3100` — the public Vercel server cannot call a private LAN IP. Use a public hostname, Cloudflare Tunnel, or Tailscale Funnel that points at the box. |
| `SITE_PIN` | Same place as above | The **same** PIN string the trading machine uses (see below). |

After changing Vercel env vars, **redeploy** (or let the next commit deploy) so the server sees new values.

### 2) On the **trading machine** (where the key lives)

| Variable | Where | Value |
|----------|--------|--------|
| `SITE_PIN` | `apps/ops-console/.env.local` or your process env | **Identical** to the PIN on Vercel (same characters). Used by `Authorization: Bearer` on the preflight call. |
| `TRADING_WALLET_PRIVATE_KEY` | Same | Already set for real signing. |

No trailing slash on `TEO_OPS_CONSOLE_URL` in code we normalize it, but use `https://host` for clarity.

### 3) What I (the dev tool / “AI”) **cannot** do

I cannot open your Vercel dashboard or edit `.env.local` on a machine I do not have shell access to. You or your deploy pipeline enter these once. The **feature** in the app is: HTTP from **this** deploy → **that** base URL, same as `curl` with a PIN.

---

## What each button does

- **Check this page** — Calls `GET /api/execution/preflight` on the **server for the current tab’s URL** (Vercel, or trading box, or localhost). Shows green/red and bullets.
- **Check trading box** — Calls `GET /api/execution/preflight-via-teo` on the **same** server (Vercel or laptop); **that** route server-side `fetch`es `TEO_OPS_CONSOLE_URL` + `/api/execution/preflight`. If `TEO_OPS_CONSOLE_URL` is unset, you get a clear error in the red summary (optional feature off).

---

## One-line test

On the **trading machine**, if `SITE_PIN=9999` and the app is at `https://trader.example.com`, from your laptop (with the PIN):

```text
curl -s -H "Authorization: Bearer 9999" "https://trader.example.com/api/execution/preflight?network=devnet"
```

If that returns JSON with `preflightOk: true`, the trading host is the “signing” host the UI expects. Vercel’s **Check trading box** is the same call, but initiated by the Vercel server to your URL (so that URL must be reachable from Vercel’s network, not only from your home LAN).
