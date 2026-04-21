/**
 * Server-side push notification senders.
 *
 * Current providers:
 *   - Telegram (free, ~1s delivery, no phone number signup required)
 *
 * Future candidates (not yet implemented):
 *   - Pushover (pay-once, richer iOS UX)
 *   - Twilio SMS (for true phone-number delivery; paid per-message)
 *   - Discord webhook (if operator wants team visibility)
 *
 * All providers share the same shape — if none is configured, the
 * dispatcher returns `{ sent: 0, skipped: 1, reason: 'no provider configured' }`
 * so callers don't have to branch on "maybe configured maybe not".
 *
 * Env contract:
 *   TELEGRAM_BOT_TOKEN   — from @BotFather
 *   TELEGRAM_CHAT_ID     — your user/group chat id (see docs/ALERTS-SETUP.md)
 *   PUSH_MIN_LEVEL       — 'warning' | 'alert' (default 'alert')
 *   PUSH_ENABLED         — '1' | '0' (default '1'; hard kill-switch)
 */

export type PushLevel = 'info' | 'success' | 'warning' | 'alert';

export interface PushMessage {
  level: PushLevel;
  title: string;
  body?: string;
  /** Optional prefix so the operator can distinguish dev/prod pings. */
  scope?: string;
}

export interface PushResult {
  sent: number;
  skipped: number;
  providerResults: Array<{
    provider: string;
    ok: boolean;
    durationMs: number;
    error?: string;
  }>;
  reason?: string;
}

const LEVEL_RANK: Record<PushLevel, number> = {
  info: 0,
  success: 1,
  warning: 2,
  alert: 3,
};

function shouldSend(level: PushLevel): { ok: boolean; reason?: string } {
  if (process.env.PUSH_ENABLED === '0') {
    return { ok: false, reason: 'PUSH_ENABLED=0' };
  }
  const minLevelStr = (process.env.PUSH_MIN_LEVEL ?? 'alert') as PushLevel;
  const min = LEVEL_RANK[minLevelStr] ?? LEVEL_RANK.alert;
  if (LEVEL_RANK[level] < min) {
    return { ok: false, reason: `below PUSH_MIN_LEVEL (${minLevelStr})` };
  }
  return { ok: true };
}

/**
 * Format a push message into a short, phone-friendly Markdown blob.
 * Emoji prefixes help at-a-glance triage on a lock screen.
 */
function formatTelegram(m: PushMessage): string {
  const emoji: Record<PushLevel, string> = {
    info: '\u2139\uFE0F',
    success: '\u2705',
    warning: '\u26A0\uFE0F',
    alert: '\uD83D\uDD14',
  };
  const scope = m.scope ? `*[${m.scope}]* ` : '';
  const body = m.body ? `\n${m.body}` : '';
  return `${emoji[m.level]} ${scope}*${m.title}*${body}`;
}

async function sendTelegram(m: PushMessage): Promise<{
  ok: boolean;
  durationMs: number;
  error?: string;
}> {
  const t0 = Date.now();
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) {
    return { ok: false, durationMs: 0, error: 'TELEGRAM_* env vars not set' };
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: formatTelegram(m),
        parse_mode: 'Markdown',
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(5_000),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return {
        ok: false,
        durationMs: Date.now() - t0,
        error: `telegram ${res.status}: ${txt.slice(0, 200)}`,
      };
    }
    return { ok: true, durationMs: Date.now() - t0 };
  } catch (e) {
    return {
      ok: false,
      durationMs: Date.now() - t0,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}

/**
 * Dispatch a push to every configured provider. Safe to call unconditionally
 * — returns `sent: 0, skipped: 1` when nothing is configured.
 */
export async function dispatchPush(m: PushMessage): Promise<PushResult> {
  const gate = shouldSend(m.level);
  if (!gate.ok) {
    return {
      sent: 0,
      skipped: 1,
      providerResults: [],
      reason: gate.reason,
    };
  }

  const providers: Array<{
    name: string;
    configured: boolean;
    send: () => Promise<{ ok: boolean; durationMs: number; error?: string }>;
  }> = [
    {
      name: 'telegram',
      configured: Boolean(process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID),
      send: () => sendTelegram(m),
    },
  ];

  const configured = providers.filter((p) => p.configured);
  if (configured.length === 0) {
    return {
      sent: 0,
      skipped: 1,
      providerResults: [],
      reason: 'no provider configured',
    };
  }

  const results = await Promise.all(
    configured.map(async (p) => ({
      provider: p.name,
      ...(await p.send()),
    })),
  );

  const sent = results.filter((r) => r.ok).length;
  return {
    sent,
    skipped: 0,
    providerResults: results,
  };
}
