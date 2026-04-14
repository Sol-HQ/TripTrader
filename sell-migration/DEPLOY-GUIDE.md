# Deploy Guide — KnighTrader / TripTrader

End-to-end: GitHub → Supabase → Headless Machine → Vercel → Live

---

## Architecture Overview

```
┌─────────────────────────┐       ┌─────────────────────────┐
│   Vercel (cloud)        │       │   Headless Machine      │
│   ops-console UI        │◄─────►│   agent-gateway :4400   │
│   triptrader.vercel.app │  API  │   trading-bot           │
└──────────┬──────────────┘       └──────────┬──────────────┘
           │                                  │
           └──────────┬──────────────────────┘
                      ▼
           ┌─────────────────────┐
           │   Supabase (cloud)  │
           │   PostgreSQL + Auth │
           └─────────────────────┘
```

**Key point**: The Vercel UI runs in the user's BROWSER. When the browser calls
the headless agent-gateway, it's a client-side fetch — the browser must be able
to reach the gateway URL directly. This means:

- **Same LAN**: `http://192.168.x.x:4400` works (both browser and gateway on same network)
- **Over the internet**: You need a tunnel (Cloudflare Tunnel, ngrok, or a VPS with a public IP)

---

## Step 1: Supabase

1. Go to **supabase.com** → New Project
2. Name it (e.g. `knightrader`) → set a strong DB password → pick region
3. Wait for provisioning (~2 min)
4. Go to **SQL Editor** → New Query
5. Paste the entire contents of `supabase-full-schema.sql` from this folder
6. Click **Run** — all tables, indexes, triggers, and RLS policies are created
7. Go to **Settings → API** and copy:
   - `Project URL` → this is your `SUPABASE_URL`
   - `anon public` key → this is your `ANON_KEY`
   - `service_role` key → this is your `SERVICE_KEY` (keep secret!)

**Save these 3 values — you'll need them for both Vercel and the headless machine.**

---

## Step 2: Headless Machine Setup

This machine runs the agent-gateway and trading-bot 24/7. Can be a Windows
PC, a Linux VPS, or cloud VM.

### 2A: Clone the repo

```powershell
git clone https://github.com/Sol-HQ/TripTrader.git
cd TripTrader/solana-trading-agent-stack
```

### 2B: Install dependencies

```powershell
npm install -g pnpm
pnpm install
```

### 2C: Configure the agent-gateway

```powershell
# Copy template from sell-migration folder
copy sell-migration\agent-gateway-env.txt services\agent-gateway\.env
```

Edit `services\agent-gateway\.env`:
- Set `AGENT_GATEWAY_KEY` to a strong random string (this is your API password)
- Set `GROQ_API_KEY` (get from https://console.groq.com/keys)
- Set `PROJECT_ROOT` to the absolute path of the repo on this machine
- Set `CORS_ORIGIN` to your Vercel URL (after Step 4)

### 2D: Configure the trading-bot

```powershell
copy sell-migration\trading-bot-env.txt services\trading-bot\.env
```

Edit `services\trading-bot\.env`:
- Set `SUPABASE_URL` and `SUPABASE_SERVICE_KEY` (from Step 1)
- Set `HELIUS_API_KEY` (from helius.dev)
- Optionally set `TRADING_WALLET_PRIVATE_KEY`

### 2E: Start the gateway

```powershell
cd services\agent-gateway
pnpm dev
```

Verify: `http://localhost:4400/api/health` should return `{ "status": "ok" }`

### 2F: Make the gateway reachable (CRITICAL)

The Vercel-deployed UI runs in the user's browser. The browser needs to reach
the gateway. Choose one:

**Option A — Cloudflare Tunnel (recommended, free)**

```powershell
# Install cloudflared: https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/
cloudflared tunnel login
cloudflared tunnel create knightrader
cloudflared tunnel route dns knightrader gateway.yourdomain.com
cloudflared tunnel run --url http://localhost:4400 knightrader
```

Result: `https://gateway.yourdomain.com` → your headless machine port 4400

**Option B — ngrok (quick testing, not for production)**

```powershell
ngrok http 4400
```

Result: `https://xxxx-xxxx.ngrok-free.app` (changes every restart on free plan)

**Option C — Same LAN only**

If the browser and headless machine are on the same network:
`http://192.168.x.x:4400` works. No tunnel needed.

**Option D — VPS with public IP**

If your headless machine has a public IP, just use `http://YOUR_IP:4400`.
Add a reverse proxy (nginx/caddy) and SSL cert for production.

---

## Step 3: GitHub

1. Push to Sol-HQ/TripTrader (already configured):
   ```powershell
   git push origin main
   ```
2. Verify: https://github.com/Sol-HQ/TripTrader shows your code
3. See `github-setup.md` in this folder for branch protection details

---

## Step 4: Vercel

### 4A: Import project

1. Go to **vercel.com** → New Project → Import Git Repository
2. Select **Sol-HQ/TripTrader**
3. **Root Directory**: set to `apps/ops-console`  ← CRITICAL
4. Framework: Next.js (auto-detected)
5. Click **Deploy** — it will build and give you a URL

### 4B: Note your Vercel URL

Vercel gives you something like:
```
https://trip-trader-xxxxx.vercel.app
```

You can also add a custom domain in Vercel → Project → Settings → Domains.

### 4C: Set environment variables

Go to **Vercel → Project → Settings → Environment Variables**.
Add each variable from `vercel-env-vars.txt` in this folder.

The critical ones:

| Variable | Value | Source |
|----------|-------|--------|
| `NEXT_PUBLIC_SUPABASE_URL` | `https://xxx.supabase.co` | Step 1 |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | `eyJ...` | Step 1 |
| `SUPABASE_SERVICE_KEY` | `eyJ...` | Step 1 |
| `NEXT_PUBLIC_HEADLESS_URL` | Your tunnel/IP URL | Step 2F |
| `GROQ_API_KEY` | `gsk_...` | console.groq.com |
| `HELIUS_RPC_URL` | `https://mainnet.helius-rpc.com/?api-key=...` | helius.dev |

### 4D: Redeploy

After adding env vars, trigger a redeploy:
Vercel → Deployments → click `...` on latest → Redeploy

### 4E: Update gateway CORS

Now go back to the headless machine and update `services/agent-gateway/.env`:

```env
CORS_ORIGIN=https://trip-trader-xxxxx.vercel.app
```

Restart the gateway to pick up the change.

---

## Step 5: Test Everything

### 5A: Open the Vercel URL in your browser

- The UI should load
- Supabase tables should be accessible (watchlists, rules, etc.)

### 5B: Test the Agent Chat

1. Click the Agent Chat panel
2. Open Settings (gear icon)
3. Enter:
   - **Headless URL**: your gateway URL from Step 2F (e.g. `https://gateway.yourdomain.com`)
   - **Headless Key**: the `AGENT_GATEWAY_KEY` you set in Step 2C
4. Send a message like "What does the rule engine do?"
5. You should get a project-aware answer within a few seconds

### 5C: Test the built-in AI chat

This uses the `/api/agent/chat` route on Vercel (server-side).
Select a non-headless mode and send a message. It should use Groq.

---

## URL Wiring Summary

```
Browser (user's PC/phone)
  │
  ├── UI HTML/JS/CSS ← loaded from Vercel CDN
  │
  ├── Supabase calls  ← browser → supabase.co (via NEXT_PUBLIC_SUPABASE_URL)
  │
  ├── Built-in chat   ← browser → Vercel serverless → Groq API
  │
  └── Headless agent   ← browser → NEXT_PUBLIC_HEADLESS_URL → your machine:4400
```

The ONLY URL that can cause "falsely wired" messages is `NEXT_PUBLIC_HEADLESS_URL`.
Make sure it resolves to your actual running gateway from the browser's perspective.

---

## Common Gotchas

| Problem | Cause | Fix |
|---------|-------|-----|
| Agent chat "connection refused" | Gateway not running or URL wrong | Check `NEXT_PUBLIC_HEADLESS_URL` matches actual gateway |
| Agent chat CORS error | Gateway CORS doesn't allow Vercel domain | Set `CORS_ORIGIN=https://your-vercel-url.vercel.app` in gateway .env |
| Supabase "invalid API key" | Wrong key or URL | Double-check all 3 Supabase values match dashboard |
| Agent returns generic answers | `PROJECT_ROOT` wrong in gateway .env | Must point to the repo root on the headless machine |
| Vercel build fails | Root directory not set to `apps/ops-console` | Fix in Vercel → Project → Settings → General → Root Directory |
| "NEXT_PUBLIC" vars undefined | Added after build, didn't redeploy | NEXT_PUBLIC vars are baked at build time — must redeploy |
