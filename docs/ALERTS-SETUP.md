# Alerts Setup — louder audio + phone push

_Last updated 2026-04-21. Part of Rail 4 of the post-v1 build._

This document covers everything the operator needs to know about KnighTrader's
alert pipeline:

1. [Overview of the alert path](#overview)
2. [Tuning the in-browser audio](#audio)
3. [Wiring Telegram phone push in 2 minutes](#telegram)
4. [Testing the whole pipeline](#testing)
5. [Troubleshooting](#troubleshooting)

---

## Overview

Every alert in the system flows through `apps/ops-console/lib/toast.ts::showToast(level, title, body)`. For `warning` and `alert` levels, that function fans out to **four destinations in parallel**:

| Destination | Latency | Where it shows |
|---|---|---|
| In-UI toast strip | <10ms | Top of screen, 6s auto-dismiss |
| Web Audio beep | <10ms | Whatever device the browser is on |
| Browser Notification API | ~50ms | OS-level banner (needs permission) |
| `/api/alerts/push` → Telegram | ~1s | Your phone |

You can fire all four from any client-side code by calling `showToast('alert', 'SOL broke $250', 'Rule: SOL >= 250 on 15m')`.

---

## Audio

The Web Audio beep is synthesized in-browser — no sound files, no dependencies. Patterns per level:

| Level | Pattern | Duration | Gain |
|---|---|---|---|
| `info` / `success` | silent | — | 0 |
| `warning` | single chirp at 660 Hz | 0.3s | 0.22 |
| `alert` | **double beep at A5 → E6** | 0.9s total | **0.35 peak** |

The previous version was a single 0.4s sine at 0.15 gain — easy to miss with music playing. The new `alert` pattern is abrasive on purpose and hard to mistake for ambient sound.

**Volume tuning:** the browser's OS master volume controls the final loudness. For a truly loud alert while wearing headphones, raise your OS volume to ~60% and keep the KnighTrader tab in the foreground.

---

## Telegram

Telegram is the default phone-push provider because it's **free**, requires **no phone number verification**, and delivery is typically **under a second**. Setup takes about 2 minutes.

### Step 1 — Create a bot

1. Open Telegram, search for `@BotFather`, start a chat.
2. Send `/newbot`.
3. Pick a name (e.g. `KnighTrader Alerts`) and a username ending in `bot` (e.g. `io_knightrader_alerts_bot`).
4. BotFather replies with a token like `7123456789:AAHxxxxxxxxxxxxxxxxxxxxxxxxxxx`. **This is your `TELEGRAM_BOT_TOKEN`.**

### Step 2 — Get your chat id

1. In Telegram, search for the bot you just made and click **Start** (this sends `/start`).
2. Send any message to the bot (e.g. `hi`).
3. In a browser, visit:

       https://api.telegram.org/bot<YOUR_BOT_TOKEN>/getUpdates

   Replace `<YOUR_BOT_TOKEN>` with the token from step 1.
4. Look for `"chat":{"id":123456789,"first_name":"..."}` — that number is your `TELEGRAM_CHAT_ID`.

### Step 3 — Add to `.env.local`

Append to `apps/ops-console/.env.local`:

```
TELEGRAM_BOT_TOKEN=7123456789:AAHxxxxxxxxxxxxxxxxxxxxxxxxxxx
TELEGRAM_CHAT_ID=123456789
PUSH_MIN_LEVEL=alert
PUSH_ENABLED=1
```

Restart `pnpm dev` so Next.js picks up the new env vars.

### Step 4 — (optional) Add to Vercel

If you sometimes use the Vercel-deployed UI, mirror the same three vars in Vercel → Settings → Environment Variables. That way alerts fired from the Vercel UI still reach your phone.

> **Do NOT** put `TRADING_WALLET_PRIVATE_KEY` or `FUNDING_WALLET_PRIVATE_KEY` in Vercel — those stay on PRIMARY only. Phone-push credentials are fine.

---

## Testing

### Quick test from PowerShell

```powershell
$pin = (Get-Content apps/ops-console/.env.local | Select-String 'SITE_PIN=').Line -replace 'SITE_PIN=',''
Invoke-RestMethod `
  -Uri 'http://localhost:3100/api/alerts/push' `
  -Method POST `
  -Headers @{ Authorization = "Bearer $pin"; 'Content-Type' = 'application/json' } `
  -Body (@{ level = 'alert'; title = 'test'; body = 'ping from PRIMARY' } | ConvertTo-Json)
```

Expected response when Telegram is configured:

```json
{
  "ok": true,
  "sent": 1,
  "skipped": 0,
  "providerResults": [
    { "provider": "telegram", "ok": true, "durationMs": 540 }
  ]
}
```

If `sent: 0, skipped: 1` and `reason: "no provider configured"`, the env vars aren't loaded. Double-check `.env.local`, then restart dev.

### Status probe

```powershell
Invoke-RestMethod `
  -Uri 'http://localhost:3100/api/alerts/push' `
  -Headers @{ Authorization = "Bearer $pin" }
```

Returns which providers are wired:

```json
{ "ok": true, "enabled": true, "minLevel": "alert", "providers": { "telegram": true } }
```

### Browser test

Open the DevTools console on `http://localhost:3100` and run:

```js
window.__kt_showToast?.('alert', 'browser test', 'this should beep + push');
```

You should hear the double-beep, see a toast, get a browser notification banner (if you've granted permission), and receive a Telegram message within ~1s.

---

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Beep is quiet | OS master volume low | Raise Windows / macOS volume slider |
| No beep at all | Browser autoplay policy blocked AudioContext | Click anywhere in the page once, then retry |
| No browser banner | Notification permission denied | Browser address bar → site settings → Notifications → Allow |
| Telegram returns 401 | Bot token typo | Regenerate with BotFather `/token` |
| Telegram returns 400 `chat not found` | Wrong chat id, or you never messaged the bot | Re-run `/start` with the bot, re-fetch `/getUpdates` |
| `/api/alerts/push` returns 429 | Too many pushes per minute (limit 30) | Will unlock within 60s — usually a runaway loop; check rule cooldowns |
| Push works on PRIMARY but not Vercel | Env vars missing on Vercel | Copy `TELEGRAM_*` to Vercel env vars |

---

## Future work

- **Pushover** — richer iOS UX (one-time purchase). Add a `lib/alerts/pushover.ts` with the same `send(m)` shape and register it in `dispatchPush`'s provider list.
- **SMS via Twilio** — true phone-number delivery; paid per-message. Same pattern.
- **Discord webhook** — zero-config team visibility.
- **Per-alert-rule push toggle** — today every `alert`-level toast pushes; later we can gate per-rule.
- **Scheduled reminders** — tie push into the AlertScheduler from `docs/proposals/MASTER-CLOCK.md` Phase 3.
