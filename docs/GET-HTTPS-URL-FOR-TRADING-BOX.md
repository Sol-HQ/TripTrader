# How to get the https address for the trading box (not phantom — you print it or copy it)

Vercel needs a **public** `https://...` that reaches the **ops-console** on this machine (usually port **3100**).  
Your home **192.168.x.x** is not enough: Vercel’s servers are not on your Wi‑Fi.

The address is **not** in Git. You create it in one of these ways.

---

## Option A — Cloudflare Quick Tunnel (fastest, no domain required)

1. On the headless machine, have ops-console **running** on 3100 (`pnpm dev` in `apps/ops-console` or however you start it).
2. Install [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/) (Windows: `winget install cloudflared` or download the .exe).
3. Open a **Command Prompt** or **PowerShell** on that machine and run:
   ```bash
   cloudflared tunnel --url http://127.0.0.1:3100
   ```
4. **What you are looking for:** a few lines of text; one of them is a line like:
   ```text
   https://word-word-word.trycloudflare.com
   ```
   **That full line (https through .com, no path)** is what you paste into Vercel as `TRADING_HOST_API_BASE` (and can reuse for `TEO_OPS_CONSOLE_URL`).

5. **Leave** this terminal (or a service running the same) **up** while you want Vercel to reach the box. Quick tunnels get a new random name when you restart unless you set up a named tunnel.

---

## Option B — A domain you already own (Cloudflare DNS / CNAME, etc.)

If you pointed **e.g.** `https://knight.mydomain.com` at a tunnel or reverse proxy to this PC’s 3100, then the address to paste is **exactly**:

```text
https://knight.mydomain.com
```

(no path, no trailing slash). You get that from **wherever you set DNS** (registrar, Cloudflare dashboard), not from the monitor.

---

## What you are **not** looking for

- The address bar of **only** `http://localhost:3100` on the local machine — that is not public; Vercel cannot use it.
- The IP `192.168.1.50:3100` or similar — Vercel cannot call private LAN IPs.
- `https://*.vercel.app` — that is the **Vercel** app, not the box with the key (unless you put keys on Vercel, which you did not).

---

## After you have the `https` line

1. Vercel → Project → **Environment variables** → set `TRADING_HOST_API_BASE` to that value, `SITE_PIN` same as on the box, redeploy.
2. Or, with the app open **using that same https URL** in the browser, use **Autopilot → Safety → Copy the https line** so the app pastes the origin for you.

If you use **only** a monitor and **never** run tunnel software or a public service, the “phantom” is simply: **that public address does not exist yet** — you create it with Option A (two commands and one visible URL line) or B (DNS).
