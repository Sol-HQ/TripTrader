# Remote operator: your domain, any device, LIVE trading on TEO

**Authority:** This doc implements the *intent* in [`ARCHITECTURE-V2.md`](./ARCHITECTURE-V2.md): keys stay on **one** machine (TEO). The public website you bookmark for **LIVE** must be **served from that machine** (or reach it with a tunnel so the browser’s API calls are still **to TEO**). This is not a limitation of the UI; it is how a correct custody model works.

---

## What you are trying to do (valid)

- Custom domain, sign in as **only you** (email / Access / future app OAuth).  
- From **phone** or **any PC**: create strategies, press **ARM**, **mainnet**, **LIVE** — and have **trades signed on the headless home unit**.  
- **Smooth, low traffic** — only you — that matches this architecture.  
- **No keys on Vercel** — you already decided correctly; the stack is designed for **TEO-only** private keys (see `signing-guard.ts` + `.env.example`).

---

## The one rule the UI cannot “route around”

The browser sends every API call (`/api/trade/execute`, preflight, settings, Autopilot) to **whatever host is in the address bar** (with that origin’s cookies and headers).  

So:

- If the hostname is **Vercel** → the **Next server on Vercel** runs. It has no `TRADING_WALLET_PRIVATE_KEY` → **LIVE signing is correctly disabled**. PIN does not forward requests to your house.  
- If the hostname is **TEO** (or a hostname that **Cloudflare Tunnel** or **Tailscale** sends to TEO:3100) → the **Next server on TEO** runs → **signing works** from phone, McDonald’s Wi‑Fi, or your desk — as long as that URL hits **TEO**.

**“Everything in the UI works”** when the UI is the **app running on TEO** for real money. The **Vercel** deployment is a **read-only mirror** (same repo, `VERCEL=1` → no sign).

---

## Recommended production pattern (no keys in the cloud)

| Layer | What to use | Purpose |
|--------|----------------|--------|
| **1. TEO** | `pnpm build` + Windows service, ops-console **:3100** | Holds `TRADING_WALLET_PRIVATE_KEY`, runs all signing routes. |
| **2. Ingress** | **Cloudflare Tunnel** `cloudflared` → `http://127.0.0.1:3100` on TEO | Public HTTPS to **your** domain without opening router ports. |
| **3. Who can open the site** | **Cloudflare Access** (Google / email OTP, **allowlist: only you**) | Replaces “anyone with the link” with identity at the edge. |
| **4. In-app** | `SITE_PIN` + session cookie (`api-auth.ts`) | Second factor / screen lock; same as today. |
| **Optional** | **Tailscale** to TEO’s Tailscale IP / MagicDNS | Private path; no public URL; great for “only my devices” without Cloudflare. |

**DNS:** point `ops.yourdomain.com` to the **Tunnel** (CNAME to `*.cfargotunnel.com` or as Cloudflare documents). You do **not** point the **LIVE** trading hostname at Vercel if you want ARM to sign on TEO.

**Vercel** remains useful as: backup **viewer** (charts, read-only, simulate), or internal CI preview — not as the **control plane** for real swaps.

---

## What we are *not* doing (unless you explicitly choose it later)

- **Storing private keys in Vercel** “safely” (KMS, sealed env, etc.): possible in *some* products, but it **reverses** Architecture v2, increases blast radius, and adds latency. The repo’s position: **one box, TEO, keys on disk in `.env.local` on that box only**.  
- **Split “UI on Vercel, signing on TEO”** with server-side forward: can be designed (HMAC, mTLS, `POST` from Vercel to TEO’s internal URL), but it is **more moving parts** than Tunnel-to-TEO. Add only if you have a hard requirement to keep a Vercel **origin** for the HTML shell.

---

## Tighter sign-in (email / roles) in the app itself

Today: **PIN** + HMAC session (`/api/auth/pin`, `lib/session-cookie.ts`).  

**Next steps (product roadmap, not all implemented in repo yet):**

1. **Cloudflare Access** in front of TEO (fastest “email is me only” for the whole site).  
2. **Supabase Auth** or **NextAuth** *inside* Next (roles: `owner` / `admin` / `dev`) for **per-user** identity on the same TEO app — good when you outgrow PIN-only.  
3. **Never** put wallet private keys in Vercel env — even if the UI is there.

Order (1) then (2) is typical: edge identity first, app RBAC second.

---

## Quick verification (from your phone, after Tunnel + Access)

1. Open your **TEO** URL (not the Vercel URL).  
2. Sign in (Access) + PIN.  
3. Autopilot → **Run preflight** → expect `canSign: true`, `signingHostBlocked: false` (on TEO, keys set).  
4. **SIMULATE** on Vercel is fine; **LIVE** ARM for real size must be on the TEO-served site.

---

## See also

- [`ARCHITECTURE-V2.md`](./ARCHITECTURE-V2.md) — ports, data flow, trade sequence.  
- `apps/ops-console/.env.example` — [TEO] vs [VERCEL] variable split.  
- `lib/signing-guard.ts` — hard refusal of signing on Vercel.
