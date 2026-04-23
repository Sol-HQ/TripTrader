# Add routes to an existing Cloudflare tunnel (Zero Trust)

You already have a tunnel (e.g. **KNIGHTRADER**, ID `40c0d2e9-06e9-48cf-b459-3aa1657d7aa5`) with `cloudflared` **Healthy** on Optimus. **Routes: 0** means nothing is published yet. Add routes here.

## Before you start

1. A **domain** must exist in your Cloudflare account (**Websites** / your zone) with **DNS on Cloudflare**. If you have no domain there yet, [add a site](https://developers.cloudflare.com/fundamentals/get-started/setup/add-site/) first. You will pick a **subdomain** of *that* domain (e.g. `ops` + `yoursite.com` → `https://ops.yoursite.com`).
2. On **Optimus**, the **ops-console** must be **running and listening** on **port 3100** (your normal `pnpm dev` or production start). The tunnel only forwards; it does not start the app.
3. **Windows firewall:** if the app binds only to `localhost`, that is often enough. Use **`http://127.0.0.1:3100`** in the route (same machine as `cloudflared`).

---

## Step A — Add the UI route (required for Vercel / `TRADING_HOST_API_BASE`)

1. In [Zero Trust](https://one.dash.cloudflare.com/) go to **Networks** → **Tunnels**.
2. Open your tunnel **KNIGHTRADER** (or click into it from the list).
3. Open the **Routes** tab (or stay on **Overview** and use **Add route** in the **Routes** section).
4. Click **Add route** (or **Configure** → public hostnames, depending on UI version).
5. Fill in a **public hostname**:
   - **Subdomain** (e.g. `ops`, `knight`, `console` — your choice, must be one label).
   - **Domain** (dropdown): your zone, e.g. `yoursite.com`.
6. For **Service** (the private side — wording varies: “Service” / “URL” / “Origin”):
   - Type: **HTTP** (not HTTPS) on the *origin* to localhost.
   - **URL** / **Path / host**: `http://127.0.0.1:3100`  
   - Do **not** add a path on the public side unless you know you need it; leave public path as `/` or empty so the **whole** site is at the root.
7. **Save** / **Add route** / **Update**.

After a short propagation (often under a minute), the **https address for Vercel** is **exactly**:

```text
https://<subdomain>.<yourdomain.com>
```

Example: subdomain `ops`, domain `example.com` →

```text
https://ops.example.com
```

That string (no path, no trailing slash) = **`TRADING_HOST_API_BASE`** and **`TEO_OPS_CONSOLE_URL`** in Vercel, plus same **`SITE_PIN`** as on Optimus, then redeploy.

8. **Test** from a **phone on LTE** (not Wi‑Fi on the same LAN): open `https://<subdomain>.<yourdomain.com>` and sign in with your PIN. You should see the ops-console.

---

## Step B — (Optional) Add agent gateway on :4400

If you need the **headless agent gateway** reachable from the same kind of public URL (e.g. for `HEADLESS_URL` / remote tools), add a **second** route:

| Public hostname (example) | Service |
|----------------------------|--------|
| `agent.yourdomain.com` | `http://127.0.0.1:4400` |

Use a **different** subdomain from Step A. Put only the **:3100** origin in Vercel for trade proxy; use the **:4400** host wherever your stack expects the gateway base URL.

---

## Step C — If something doesn’t load

- Confirm **ops-console** is running: on Optimus, open `http://127.0.0.1:3100` in a browser; it should load locally.
- Confirm **replica** still **Healthy** on the tunnel page.
- Check **Cloudflare** → your domain → **SSL/TLS** (Full or Flexible per your setup; often **Full** with tunnel).
- Re-read the service URL: typo `3000` vs `3100` is a common mistake.

---

## Your tunnel ID

`40c0d2e9-06e9-48cf-b459-3aa1657d7aa5` — you usually **do not** paste this into Vercel. Vercel needs the **public https hostname** (Step A, item 6), not the tunnel UUID.

---

## One-line map

| Where | What you put |
|--------|----------------|
| **Cloudflare route** (private service) | `http://127.0.0.1:3100` |
| **Vercel** `TRADING_HOST_API_BASE` | `https://ops.yourdomain.com` (your real subdomain + domain) |
| **Vercel** `SITE_PIN` | Same as Optimus |
