# Vercel + trading box — plain English (copy this whole file)

## The confusing part, in one picture

- **`https://…vercel.app`** = the app **runs on Vercel’s servers** when you use that address. The browser always talks to **that** host first.
- **Your headless box (Optimus, etc.)** = can run the **same** Next app on **port 3100** at home, with **`TRADING_WALLET_PRIVATE_KEY`** in **that** machine’s environment only.
- They are **two different “servers”** behind **two different URLs**, even if the **code** is the same Git repo. Same UI build; **not** the same process where the key lives.

**Important for LIVE trades:** the route `/api/trade/execute` calls `assertCanSign()`. If `VERCEL` is set (hosted deploy), the server **refuses to sign** — by design. So **LIVE server signing does not run inside the Vercel process**, even if other env vars “point to” your box for other features.

Other env vars (Supabase, Helius, `HEADLESS_URL` for the **agent gateway**, etc.) can point at services on or behind your network. **That is not the same** as the wallet private key being used for `/api/trade/execute` on Vercel. Those are separate code paths.

---

## So what do we mean by “trading machine’s URL”?

We mean: **the https address in the address bar** where the **Node/Next process that has your key** is the one answering API requests.

Examples:

- `https://trader.yourdomain.com` (DNS → Cloudflare Tunnel → your box :3100) → **can** sign, if the key is on that box and this is **not** a Vercel build for that host.
- `http://192.168.1.10:3100` on your home LAN when **you** open it from the house → **can** sign in dev, key on that machine.
- `https://xyz.vercel.app` (only Vercel) → **will not** sign LIVE (guard blocks; keys not in that process).

So: **it is the UI** (browser), but **“which site” = which company’s server answers `fetch('/api/...')`**. That is the “axis” you were missing — it is not an internal flip-flop inside one deployment; it is **which deploy you opened**.

---

## “I only have one site — the Vercel one. Everything is wired to the headless unit.”

For **data** (DB, some APIs, agent gateway): often yes, env points at your stack.

For **LIVE wallet signing in this repo today**: the **Vercel-deployed** server is still the one receiving `/api/trade/execute` when the bar says `vercel.app`, and that process **blocks signing**. So for **LIVE** from a single Vercel-only URL, you would need a **new** product feature: proxy trades to the box. **That is not what the current code does.**

**Simulate** and **read-only** flows on Vercel are fine. **LIVE** signing: open the app on a **URL that hits the box’s Next** (tunnel/domain), or run local dev with key.

---

## What is `TEO_OPS_CONSOLE_URL` in one sentence?

**The full `https://` base of the Next app as served from the machine that has the key** (usually a **name** you created: tunnel, Tailscale Funnel, or your own domain), **not** your `vercel.app` URL.

Example shape (you replace with your real values):

```text
TEO_OPS_CONSOLE_URL=https://knight-optimus.example.com
```

- **No** path at the end (no `/autopilot` — just origin).
- **Not** the private LAN URL if the thing calling it is Vercel in the cloud (Vercel **cannot** reach `192.168.x.x`).

---

## “Do you just mean the IP of the machine?”

- **From Vercel’s servers:** they need a **routable** target: usually a **public hostname** with TLS, or a tunnel URL. A **raw public IP** with HTTPS *can* work if you **configured TLS and routing**; most people use a **domain or tunnel** instead of memorizing an IP.
- **Private** IP (e.g. `10.x` / `192.168.x` home LAN): **no** for **outbound** calls **from** Vercel **to** your home — the internet does not deliver that. Use a tunnel (Cloudflare, ngrok) or **Tailscale Funnel** / MagicDNS with a public edge if your plan supports it.

So: we mean “something on the public internet that forwards HTTPS to the Next app on the box” — not “type your home router IP into Vercel and magic happens.”

---

## What you actually type, if you use **only** Vercel in the bar for browsing

- **For LIVE trading:** you still need a **second** “site” in the sense of a **URL that hits the box** (tunnel, etc.), **or** accept **Simulate-only** on Vercel.  
- **For the optional “Check trading box” button** while the tab is Vercel: on **Vercel** project env, set:
  - `TEO_OPS_CONSOLE_URL` = that **box’s public https base** (tunnel/domain above).
  - `SITE_PIN` = same as on the box.

**If you never use that button and only test LIVE on the tunnel URL,** you can leave `TEO_OPS_CONSOLE_URL` **unset** on Vercel.

---

## MCP and “can’t the AI do it in Vercel?”

- The **Next.js app** in this repo does **not** use MCP to change Vercel.  
- **You** (or an agent in Cursor) **can** use a **Vercel MCP** or the **Vercel dashboard** to **paste** env vars — I don’t have your Vercel login.  
- **SSH** the same: not automatic from the app; you can SSH and edit `.env` on the box yourself.

---

## Exact env reminder (the two places)

| Where | Variable | What to put |
|--------|-----------|------------|
| **Vercel** (only if you want “Check trading box” to work *from* Vercel) | `TEO_OPS_CONSOLE_URL` | `https://<public name for the Next app on the trading machine>` |
| **Vercel** | `SITE_PIN` | Same string as the box |
| **Trading machine** `apps/ops-console/.env.local` | `SITE_PIN` | Same as Vercel |
| **Trading machine** | `TRADING_WALLET_PRIVATE_KEY` | (already) |

After changing Vercel env: **redeploy**.

More detail: `docs/SIGNING-CHECK-ENV.md`.

---

## One-line self-test (on the **box**, where the key is)

With your real PIN and real **public** base URL of the app **on the box**:

```bash
curl -s -H "Authorization: Bearer YOUR_PIN" "https://YOUR-BOX-BASE-URL/api/execution/preflight?network=devnet"
```

If you get JSON and `preflightOk: true`, that **URL** is the right idea for `TEO_OPS_CONSOLE_URL` when the **caller** is not on your LAN (e.g. Vercel).
