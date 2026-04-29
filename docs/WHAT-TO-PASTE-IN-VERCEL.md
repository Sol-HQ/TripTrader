# What is `TRADING_HOST_API_BASE` / `TEO_OPS_CONSOLE_URL`?

**One line of text.** The same line for both env vars (or set only one of them to that line).

It is the **origin** of the ops-console when it runs **on the machine that has `TRADING_WALLET_PRIVATE_KEY`**:

```text
https://<something>.<tld>
```

No path, no trailing slash.

---

## Examples (illustrative — yours will differ)

| Situation | Example value (fake) |
|-----------|----------------------|
| Cloudflare Tunnel quick tunnel | `https://pizza-abc123.trycloudflare.com` |
| Your own domain pointing at the box | `https://trade.example.com` |
| Tailscale Funnel (if you use it for HTTPS) | `https://optimus.your-name.ts.net` |

**Not** valid for this field:

- `https://my-app.vercel.app` — that is Vercel; put the **trading box** URL here.
- `http://192.168.1.5:3100` — Vercel’s servers cannot call your home LAN.
- `https://vercel.com/...` — wrong product.

---

## How to get the exact value without guessing

1. On the **trading computer**, run the app (or tunnel) so you can open the dashboard in a browser using an **https** address that is not only Localhost.
2. In that browser tab, look at the **address bar**. Copy from `https` through the **host** only, **stop** before the first `/`.
3. In the app: **Autopilot → Safety → “Copy the https line (open this site on the trading PC first)”** — it copies that same string for you (or explains if you are still on Vercel only).

If you have **only** ever used `http://localhost:3100` on the trading PC, you need a public https URL first (e.g. [Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/connections/connect-apps/)). Then the value is whatever https URL the tunnel gives you.

---

## In Vercel (screenshot in words)

**Project → Settings → Environment variables → Add**

- **Name:** `TRADING_HOST_API_BASE` **Value:** (paste the one line)  
- Optional duplicate: **Name:** `TEO_OPS_CONSOLE_URL` **Value:** (same paste)  
- **Name:** `SITE_PIN` **Value:** (same 4+ digit PIN as on the trading machine’s `.env`)
- If that hostname is behind Cloudflare Access service-token policy, also add:
  - `CLOUDFLARE_ACCESS_CLIENT_ID`
  - `CLOUDFLARE_ACCESS_CLIENT_SECRET`

**Save → Redeploy** the project.

You still cannot see your personal URL from this repo: whoever runs the tunnel or DNS has the real string. The **Copy** button in Safety reads it from your **current** tab when you are on the trading host.
