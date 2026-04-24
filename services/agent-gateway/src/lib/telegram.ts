/**
 * Telegram notifier — graceful no-op if env vars unset.
 *
 * Reads TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID at call time so the
 * operator can wire it up later without restarting the gateway.
 *
 * Safe to call from anywhere; never throws — failures log a warning
 * and return false.
 */

export interface TelegramResult {
  enabled: boolean;
  ok: boolean;
  reason?: string;
}

export async function sendTelegram(text: string, opts: { silent?: boolean } = {}): Promise<TelegramResult> {
  const token = (process.env.TELEGRAM_BOT_TOKEN ?? '').trim();
  const chatId = (process.env.TELEGRAM_CHAT_ID ?? '').trim();
  if (!token || !chatId) {
    return { enabled: false, ok: false, reason: 'TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID not set' };
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: text.length > 3900 ? text.slice(0, 3900) + '\n…(truncated)' : text,
        parse_mode: 'Markdown',
        disable_notification: opts.silent === true,
      }),
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      console.warn(`[telegram] non-2xx ${res.status}: ${body.slice(0, 200)}`);
      return { enabled: true, ok: false, reason: `HTTP ${res.status}` };
    }
    return { enabled: true, ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[telegram] send failed: ${msg}`);
    return { enabled: true, ok: false, reason: msg };
  }
}
