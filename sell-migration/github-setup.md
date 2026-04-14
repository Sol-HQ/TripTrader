# GitHub Repo Setup

## 1. Create the repo (already done)

Repo: **Sol-HQ/TripTrader** — private, `main` branch

## 2. Connect Vercel

1. Go to **vercel.com** → New Project
2. Click **Import Git Repository**
3. Select **Sol-HQ/TripTrader**
4. Configure:
   - **Framework**: Next.js (auto-detected)
   - **Root Directory**: `apps/ops-console`    ← CRITICAL — the UI is NOT at the repo root
   - **Build Command**: `npm run build`  (or leave default)
   - **Output Directory**: leave blank (Next.js default `.next`)
5. Click **Deploy**

> Vercel will give you a URL like `triptrader-xxxxx.vercel.app`.
> Note this URL — you'll need it for CORS and headless config.

## 3. Branch Protection (recommended for buyers)

Settings → Branches → Add rule for `main`:
- [x] Require pull request before merging
- [x] Require status checks (if CI is set up)

## 4. Secrets — What NOT to put in GitHub

NEVER commit these to the repo:
- `.env` files (already in `.gitignore`)
- Wallet private keys
- Supabase service keys
- API keys (Helius, Groq, Jupiter)

All secrets go in:
- **Vercel Dashboard** → Environment Variables (for the UI)
- **Headless machine** → `.env` files on disk (for the gateway + bot)

## 5. Repo Visibility

Keep **Private** until you're ready to open-source or transfer.
To transfer ownership: Settings → Danger Zone → Transfer repository.
