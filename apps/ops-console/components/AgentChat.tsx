'use client';

import { useState, useCallback, useRef, useEffect } from 'react';
import { authHeaders } from '@/lib/auth-headers';
import { parseSlashCommand, renderHelp, renderTools, resolveDirectCall } from '@/lib/slash-commands';
import TeoLivenessBadge from '@/components/TeoLivenessBadge';

/* ─── Types ──────────────────────────────────────── */

type AgentMode = 'user' | 'dev' | 'headless-system' | 'headless-project';

interface ChatMessage {
  id: number;
  role: 'user' | 'assistant' | 'system';
  content: string;
  ts: number;
  meta?: { provider?: string; model?: string; mode?: string };
}

interface ProviderStatus {
  groq: { available: boolean; model: string };
  github: { available: boolean; model: string };
  ollama: { available: boolean; base: string; model: string };
  openai: { available: boolean; model: string };
  xai: { available: boolean; model: string };
  perplexity: { available: boolean; model: string };
  anthropic: { available: boolean; model: string };
  activeProvider: string;
}

interface AgentChatProps {
  contextSummary?: string;
}

/* ─── Known models per provider ──────────────────── */

const KNOWN_MODELS: Record<string, { label: string; id: string }[]> = {
  groq: [
    { label: 'Llama 3.3 70B — fast, versatile (default)', id: 'llama-3.3-70b-versatile' },
    { label: 'Llama 3.1 8B — fastest, lower quality', id: 'llama-3.1-8b-instant' },
    { label: 'Llama 3.1 70B — quality', id: 'llama-3.1-70b-versatile' },
    { label: 'Mixtral 8x7B — code/reasoning', id: 'mixtral-8x7b-32768' },
    { label: 'Gemma 2 9B', id: 'gemma2-9b-it' },
  ],
  github: [
    { label: 'GPT-4o Mini (default)', id: 'openai/gpt-4o-mini' },
    { label: 'GPT-4o', id: 'openai/gpt-4o' },
    { label: 'Llama 3.1 70B', id: 'meta/llama-3.1-70b-instruct' },
    { label: 'Mistral Large', id: 'mistral-ai/mistral-large' },
    { label: 'Phi-3.5 Mini', id: 'microsoft/phi-3.5-mini-instruct' },
  ],
  openai: [
    { label: 'GPT-4o Mini — cheap, fast (default)', id: 'gpt-4o-mini' },
    { label: 'GPT-4o — most capable', id: 'gpt-4o' },
    { label: 'GPT-4 Turbo', id: 'gpt-4-turbo' },
    { label: 'GPT-3.5 Turbo — cheapest', id: 'gpt-3.5-turbo' },
    { label: 'o1 Mini — reasoning', id: 'o1-mini' },
  ],
  ollama: [
    { label: 'Llama 3.1 8B (default)', id: 'llama3.1:8b' },
    { label: 'Llama 3.1', id: 'llama3.1' },
    { label: 'Mistral 7B', id: 'mistral:7b' },
    { label: 'CodeLlama 7B', id: 'codellama:7b' },
    { label: 'Phi-3 Mini', id: 'phi3:mini' },
    { label: 'Custom (type below)', id: '__custom__' },
  ],
  xai: [
    { label: 'Grok 2 (default)', id: 'grok-2' },
    { label: 'Grok 2 Mini — faster', id: 'grok-2-mini' },
    { label: 'Grok 3', id: 'grok-3' },
    { label: 'Grok 3 Mini', id: 'grok-3-mini' },
  ],
  perplexity: [
    { label: 'Sonar — online search (default)', id: 'sonar' },
    { label: 'Sonar Pro — deeper research', id: 'sonar-pro' },
    { label: 'Sonar Reasoning', id: 'sonar-reasoning' },
    { label: 'Sonar Reasoning Pro', id: 'sonar-reasoning-pro' },
  ],
  anthropic: [
    { label: 'Claude Sonnet 4 (default)', id: 'claude-sonnet-4-20250514' },
    { label: 'Claude Opus 4', id: 'claude-opus-4-20250514' },
    { label: 'Claude Haiku 3.5', id: 'claude-3-5-haiku-20241022' },
  ],
};

/* ─── Provider display config (drives settings panel + pill) ── */

interface ProviderDef {
  id: string;
  icon: string;
  name: string;
  tier: string;
  keyLabel: string;
  keyPlaceholder: string;
  defaultModel: string;
  statusKey: keyof ProviderStatus;
  payloadKeyField: string;
  payloadModelField: string;
}

const PROVIDERS: ProviderDef[] = [
  { id: 'groq', icon: '⚡', name: 'Groq', tier: 'Free: 30 req/min', keyLabel: 'API Key', keyPlaceholder: 'gsk_...', defaultModel: 'llama-3.3-70b-versatile', statusKey: 'groq', payloadKeyField: 'groqKey', payloadModelField: 'groqModel' },
  { id: 'github', icon: '🟣', name: 'GitHub Models', tier: 'Free: 15 req/min', keyLabel: 'Personal Access Token', keyPlaceholder: 'ghp_...', defaultModel: 'openai/gpt-4o-mini', statusKey: 'github', payloadKeyField: 'githubToken', payloadModelField: 'githubModel' },
  { id: 'openai', icon: '🔵', name: 'OpenAI', tier: 'Paid', keyLabel: 'API Key', keyPlaceholder: 'sk-...', defaultModel: 'gpt-4o-mini', statusKey: 'openai', payloadKeyField: 'openaiKey', payloadModelField: 'openaiModel' },
  { id: 'xai', icon: '🟠', name: 'xAI (Grok)', tier: 'Paid', keyLabel: 'API Key', keyPlaceholder: 'xai-...', defaultModel: 'grok-2', statusKey: 'xai', payloadKeyField: 'xaiKey', payloadModelField: 'xaiModel' },
  { id: 'perplexity', icon: '🔍', name: 'Perplexity', tier: 'Paid', keyLabel: 'API Key', keyPlaceholder: 'pplx-...', defaultModel: 'sonar', statusKey: 'perplexity', payloadKeyField: 'perplexityKey', payloadModelField: 'perplexityModel' },
  { id: 'anthropic', icon: '🟤', name: 'Anthropic (Claude)', tier: 'Paid', keyLabel: 'API Key', keyPlaceholder: 'sk-ant-...', defaultModel: 'claude-sonnet-4-20250514', statusKey: 'anthropic', payloadKeyField: 'anthropicKey', payloadModelField: 'anthropicModel' },
];

function getModelLabel(provider: string, modelId?: string): string {
  if (!modelId) return 'unknown';
  const models = KNOWN_MODELS[provider];
  if (!models) return modelId;
  const found = models.find((m) => m.id === modelId);
  return found ? found.label.split(' — ')[0] : modelId;
}

/* ─── Component ──────────────────────────────────── */

export default function AgentChat({ contextSummary }: AgentChatProps) {
  const [mode, setMode] = useState<AgentMode>('user');
  // Hardwired defaults from env vars — no manual entry needed if set
  const envHeadlessUrl = process.env.NEXT_PUBLIC_HEADLESS_URL ?? '';
  const envHeadlessKey = process.env.NEXT_PUBLIC_HEADLESS_KEY ?? '';
  const [headlessUrl, setHeadlessUrl] = useState(
    () => typeof window !== 'undefined'
      ? localStorage.getItem('ktr_headless_url') || envHeadlessUrl
      : envHeadlessUrl,
  );
  const [headlessKey, setHeadlessKey] = useState(
    () => typeof window !== 'undefined'
      ? localStorage.getItem('ktr_headless_key') || envHeadlessKey
      : envHeadlessKey,
  );
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 0,
      role: 'assistant',
      content: 'KnighTrader AI online. Ask me about prices, wallets, positions, rules, or market conditions.',
      ts: Date.now(),
    },
  ]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [providerStatus, setProviderStatus] = useState<ProviderStatus | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [providerOverride, setProviderOverride] = useState('');
  const [providerKeys, setProviderKeys] = useState<Record<string, string>>({});
  const [providerModels, setProviderModels] = useState<Record<string, string>>({});
  const [devPinInput, setDevPinInput] = useState('');
  const [devUnlocked, setDevUnlocked] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const setProviderKey = (field: string, val: string) =>
    setProviderKeys((prev) => ({ ...prev, [field]: val }));
  const setProviderModel = (field: string, val: string) =>
    setProviderModels((prev) => ({ ...prev, [field]: val }));

  // Check provider status on mount
  useEffect(() => {
    fetch('/api/agent/chat', { headers: authHeaders() })
      .then((r) => r.json())
      .then((data) => setProviderStatus(data))
      .catch(() => {/* ignore */});
  }, []);

  // Auto-scroll on new messages
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages]);

  // Auto-focus input
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Mode switch handler
  const switchMode = useCallback((newMode: AgentMode) => {
    setMode(newMode);
    const modeLabels: Record<AgentMode, string> = {
      user: '👤 USER MODE — Trading assistant. I help with prices, positions, rules, and market guidance.',
      dev: '⚙ DEV MODE — Full codebase access. I can read files, search the web, and help you debug.',
      'headless-system': '🖥 HEADLESS SYSTEM AGENT — OS control on the remote machine. I can run commands, check services, and manage infrastructure.',
      'headless-project': '📦 HEADLESS PROJECT AGENT — Codebase analysis on the remote machine. I can search, read, and explain project code.',
    };
    setMessages((prev) => [
      ...prev,
      {
        id: Date.now(),
        role: 'system',
        content: modeLabels[newMode],
        ts: Date.now(),
      },
    ]);
  }, []);

  const [devHeadless, setDevHeadless] = useState(false); // headless gateway toggle
  // Which TEO agent to route to when devHeadless is on.
  // 'project' = codebase reads (read-only, safe default).
  // 'system'  = OS control (can run commands). Requires DEV mode.
  const [headlessAgent, setHeadlessAgent] = useState<'system' | 'project'>('project');

  // Effective mode for routing. In DEV + Remote, the operator picks SYS or PRJ.
  // USER + Remote is restricted to Project Agent (read-only) — OS control
  // should always require DEV unlock.
  const effectiveMode: AgentMode = devHeadless
    ? mode === 'dev'
      ? headlessAgent === 'system'
        ? 'headless-system'
        : 'headless-project'
      : 'headless-project'
    : mode;

  const sendMessage = useCallback(async () => {
    const text = input.trim();
    if (!text || loading) return;

    const userMsg: ChatMessage = {
      id: Date.now(),
      role: 'user',
      content: text,
      ts: Date.now(),
    };

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setLoading(true);

    try {
      const isHeadless = effectiveMode === 'headless-system' || effectiveMode === 'headless-project';

      if (isHeadless) {
        // ── Slash command interception ──────────────────────────
        // In headless mode, "/foo" commands are expanded to full prompts
        // for the right agent (see lib/slash-commands.ts).
        const slash = parseSlashCommand(text);
        if (slash && slash.cmd.agent === 'deploy') {
          // Rail 0.D — call the ops-console proxy directly. No LLM, no TEO tool router.
          const trig = slash.cmd.trigger;
          const arg = slash.arg.trim();
          let url = '';
          let init: RequestInit = { headers: { 'Content-Type': 'application/json', ...authHeaders() } };
          let label = '';
          if (trig === '/deploy') {
            url = '/api/deploy';
            label = 'POST /api/deploy';
            init = {
              ...init,
              method: 'POST',
              body: JSON.stringify({ trigger: 'manual', stream: false, targetSha: arg || undefined }),
              signal: AbortSignal.timeout(30 * 60_000),
            };
          } else if (trig === '/deploy-status' || trig === '/deploys') {
            url = '/api/deploy';
            label = 'GET /api/deploy';
            init = { ...init, method: 'GET', signal: AbortSignal.timeout(10_000) };
          } else if (trig === '/db-push') {
            url = '/api/db-push';
            label = 'POST /api/db-push';
            init = {
              ...init,
              method: 'POST',
              body: JSON.stringify({ confirm: 'PUSH-MIGRATIONS', dryRun: arg.includes('--dry-run') }),
              signal: AbortSignal.timeout(180_000),
            };
          }
          const t0 = Date.now();
          try {
            const r = await fetch(url, init);
            const txt = await r.text();
            let pretty = txt;
            try { pretty = JSON.stringify(JSON.parse(txt), null, 2); } catch { /* keep raw */ }
            const ms = Date.now() - t0;
            setMessages((prev) => [
              ...prev,
              {
                id: Date.now() + 1,
                role: 'assistant',
                content: `🚀 ${label} (${r.status}, ${ms}ms)\n\`\`\`\n${pretty}\n\`\`\``,
                ts: Date.now(),
                meta: { provider: 'meta', mode: 'deploy' },
              },
            ]);
          } catch (err) {
            setMessages((prev) => [
              ...prev,
              {
                id: Date.now() + 1,
                role: 'assistant',
                content: `🚀 ${label} failed: ${err instanceof Error ? err.message : String(err)}`,
                ts: Date.now(),
                meta: { provider: 'meta', mode: 'deploy' },
              },
            ]);
          }
          return;
        }
        if (slash && slash.cmd.agent === 'meta') {
          const content =
            slash.cmd.trigger === '/help'
              ? renderHelp()
              : slash.cmd.trigger === '/tools'
                ? renderTools()
                : slash.cmd.trigger === '/health'
                  ? 'Opening TEO health panel — click the 🟢/🔴 badge at the top of the chat for full details.'
                  : slash.cmd.prompt(slash.arg);
          setMessages((prev) => [
            ...prev,
            { id: Date.now() + 1, role: 'assistant', content, ts: Date.now(), meta: { provider: 'meta' } },
          ]);
          return;
        }

        // ── Direct-tool dispatch (LLM-free, zero tokens) ──────────
        // If the slash command has .direct or .resolveDirect, skip the
        // LLM entirely and hit /api/agent/teo/tool. Result is rendered
        // inside a fenced code block since it's raw tool output.
        if (slash) {
          const direct = resolveDirectCall(slash.cmd, slash.arg);
          if (direct) {
            if ('error' in direct) {
              setMessages((prev) => [
                ...prev,
                {
                  id: Date.now() + 1,
                  role: 'assistant',
                  content: direct.error,
                  ts: Date.now(),
                  meta: { provider: 'meta' },
                },
              ]);
              return;
            }
            const toolT0 = Date.now();
            const toolRes = await fetch('/api/agent/teo/tool', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', ...authHeaders() },
              body: JSON.stringify(direct),
              signal: AbortSignal.timeout(30_000),
            });
            const toolData = await toolRes.json();
            if (!toolRes.ok || toolData.ok === false) {
              const errMsg =
                toolData.error ??
                (toolRes.status === 503
                  ? 'TEO gateway not configured on this host.'
                  : `Tool call failed (${toolRes.status})`);
              setMessages((prev) => [
                ...prev,
                {
                  id: Date.now() + 1,
                  role: 'assistant',
                  content: toolData.hint ? `${errMsg}\n\nHint: ${toolData.hint}` : errMsg,
                  ts: Date.now(),
                  meta: { provider: 'headless-tool' },
                },
              ]);
              return;
            }
            const resultStr = typeof toolData.result === 'string' ? toolData.result : JSON.stringify(toolData.result, null, 2);
            const clientMs = Date.now() - toolT0;
            const teoMs = typeof toolData.ms === 'number' ? toolData.ms : null;
            const header = `🛠 ${direct.agent}.${direct.tool}  (direct, 0 tokens, ${clientMs}ms round-trip${teoMs != null ? `, ${teoMs}ms on TEO` : ''})`;
            const body = '```\n' + resultStr + '\n```';
            setMessages((prev) => [
              ...prev,
              {
                id: Date.now() + 1,
                role: 'assistant',
                content: `${header}\n${body}`,
                ts: Date.now(),
                meta: { provider: `headless-tool`, mode: direct.agent },
              },
            ]);
            return;
          }
        }

        // Route slash to the correct agent even if the UI toggle was on the other one
        const targetAgent: 'system' | 'project' = slash
          ? (slash.cmd.agent as 'system' | 'project')
          : effectiveMode === 'headless-system'
            ? 'system'
            : 'project';
        const promptText = slash ? slash.cmd.prompt(slash.arg) : text;

        const history = [...messages, userMsg]
          .filter((m) => m.role !== 'system' && m.id !== 0)
          .slice(-16)
          .map((m) => ({ role: m.role, content: m.content }));

        // Server-side proxy — solves mixed-content block when UI is on HTTPS
        // and TEO is on plain HTTP. See lib/teo-config.ts.
        const res = await fetch(`/api/agent/teo/${targetAgent}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders() },
          body: JSON.stringify({ message: promptText, history }),
          signal: AbortSignal.timeout(180_000), // 180s — matches Ollama gateway ceiling
        });

        const data = await res.json();

        if (!res.ok) {
          const errMsg =
            data.error ??
            (res.status === 503
              ? 'TEO gateway not configured on this host. Set HEADLESS_URL + HEADLESS_KEY in .env.local (PRIMARY) or on Vercel.'
              : `TEO gateway error (${res.status})`);
          const fullContent = data.hint ? `${errMsg}\n\nHint: ${data.hint}` : errMsg;
          const teoLike =
            /TEO|HEADLESS|unreachable|LAN|not routable|Vercel/i.test(fullContent) ||
            /TEO|HEADLESS|unreachable|LAN|not routable/i.test(String(data.hint ?? ''));
          setMessages((prev) => {
            const last = prev[prev.length - 1];
            if (
              teoLike &&
              last?.role === 'assistant' &&
              typeof last.content === 'string' &&
              /TEO|HEADLESS|unreachable|LAN|not routable/i.test(last.content)
            ) {
              return [
                ...prev.slice(0, -1),
                {
                  ...last,
                  id: Date.now() + 1,
                  content: fullContent,
                  ts: Date.now(),
                  meta: { ...last.meta, provider: 'headless' },
                },
              ];
            }
            return [
              ...prev,
              {
                id: Date.now() + 1,
                role: 'assistant',
                content: fullContent,
                ts: Date.now(),
                meta: { provider: 'headless' },
              },
            ];
          });
          return;
        }

        setMessages((prev) => [
          ...prev,
          {
            id: Date.now() + 1,
            role: 'assistant',
            content: data.content ?? 'No response.',
            ts: Date.now(),
            meta: {
              provider: `headless-${data.agent}`,
              model: data.model,
              mode: data.agent,
            },
          },
        ]);
        return;
      }

      // Local agent (user/dev mode) — existing flow
      const history = [...messages, userMsg]
        .filter((m) => m.role !== 'system' && m.id !== 0)
        .slice(-16)
        .map((m) => ({ role: m.role, content: m.content }));

      if (contextSummary) {
        history.unshift({
          role: 'user',
          content: `[SYSTEM CONTEXT — do not repeat this, just use it]\n${contextSummary}`,
        });
      }

      const res = await fetch('/api/agent/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ messages: history, mode, sessionId }),
      });

      const data = await res.json();

      // Track session ID from server
      if (data.sessionId && !sessionId) setSessionId(data.sessionId);

      if (!res.ok) {
        setMessages((prev) => [
          ...prev,
          {
            id: Date.now() + 1,
            role: 'assistant',
            content: data.error ?? 'Request failed.',
            ts: Date.now(),
            meta: { provider: data.provider },
          },
        ]);
        return;
      }

      const assistantMsg: ChatMessage = {
        id: Date.now() + 1,
        role: 'assistant',
        content: data.content ?? 'No response.',
        ts: Date.now(),
        meta: { provider: data.provider, model: data.model, mode: data.mode },
      };

      setMessages((prev) => [...prev, assistantMsg]);
    } catch {
      const isHeadlessErr = effectiveMode === 'headless-system' || effectiveMode === 'headless-project';
      const onVercel = typeof window !== 'undefined' && !/^(localhost|127\.|0\.0\.0\.0|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(window.location.hostname);
      setMessages((prev) => [
        ...prev,
        {
          id: Date.now() + 1,
          role: 'assistant',
          content: isHeadlessErr
            ? onVercel
              ? 'TEO cannot be reached from this Vercel URL because HEADLESS_URL points to your home LAN (192.168.x.x), which is only reachable from your home network.\n\nFix: open the UI on PRIMARY instead — run `pnpm dev` in apps/ops-console, then use http://localhost:3100.\nLong-term: expose TEO through a Cloudflare Tunnel / Tailscale / ngrok and set HEADLESS_URL on Vercel to the tunnel URL.'
              : 'TEO request failed. The gateway may be down, the tunnel/LAN may be unreachable, or the request timed out. Click the TEO badge above to see details.'
            : 'Local AI request failed. Check your provider config (Settings ⚡) — keys in .env.local, or start Ollama with: ollama serve.',
          ts: Date.now(),
        },
      ]);
    } finally {
      setLoading(false);
      inputRef.current?.focus();
    }
  }, [input, loading, messages, contextSummary, mode, effectiveMode, sessionId, headlessUrl, headlessKey]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendMessage();
      }
    },
    [sendMessage],
  );

  const clearChat = useCallback(() => {
    setMessages([
      {
        id: Date.now(),
        role: 'assistant',
        content: mode === 'dev'
          ? 'DEV chat cleared. Ready to assist with code, architecture, and debugging.'
          : 'Chat cleared. What would you like to know?',
        ts: Date.now(),
      },
    ]);
  }, [mode]);

  const [customOllamaModel, setCustomOllamaModel] = useState('');

  // Save provider settings (hot-swap, no restart needed)
  const saveProviderSettings = useCallback(async () => {
    setSettingsSaving(true);
    try {
      const payload: Record<string, string | undefined> = {};
      if (providerOverride) payload.provider = providerOverride;
      for (const p of PROVIDERS) {
        const key = providerKeys[p.payloadKeyField];
        const model = providerModels[p.payloadModelField];
        if (key) payload[p.payloadKeyField] = key;
        if (model) payload[p.payloadModelField] = model;
      }

      const res = await fetch('/api/agent/chat', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (data.ok) {
        setProviderStatus({
          groq: data.groq,
          github: data.github,
          ollama: data.ollama,
          openai: data.openai,
          xai: data.xai,
          perplexity: data.perplexity,
          anthropic: data.anthropic,
          activeProvider: data.activeProvider,
        });
        setMessages((prev) => [
          ...prev,
          {
            id: Date.now(),
            role: 'system',
            content: `Provider updated → ${data.activeProvider} (${getModelLabel(data.activeProvider, data[data.activeProvider]?.model)}). ${data.note ?? ''}`,
            ts: Date.now(),
          },
        ]);
        setShowSettings(false);
      }
    } catch {
      /* ignore */
    } finally {
      setSettingsSaving(false);
    }
  }, [providerOverride, providerKeys, providerModels]);

  // Provider status pill (compact, for the header)
  const providerPill = (() => {
    if (effectiveMode.startsWith('headless')) {
      return headlessUrl ? `🖥 Headless (${effectiveMode === 'headless-system' ? 'SYS' : 'PRJ'})` : '🔴 No Gateway';
    }
    if (!providerStatus) return '⏳ Checking...';
    const ap = providerStatus.activeProvider;
    const def = PROVIDERS.find((p) => p.id === ap);
    if (!def) return ap === 'ollama'
      ? `🟢 Ollama · ${getModelLabel('ollama', providerStatus.ollama.model)}`
      : '🔴 No AI';
    const status = providerStatus[def.statusKey];
    const model = status && typeof status === 'object' ? (status as { model?: string }).model : undefined;
    return `${def.icon} ${def.name.split(' ')[0]} · ${getModelLabel(ap, model)}`;
  })();

  // Full "Talking to" banner — always visible so the operator knows exactly
  // which brain they're addressing (mode + target + provider + model). Persists
  // in every state: USER, DEV (local), DEV+Remote+SYS, DEV+Remote+PRJ, USER+Remote.
  const talkingTo = (() => {
    const isHeadless = effectiveMode === 'headless-system' || effectiveMode === 'headless-project';
    if (isHeadless) {
      const agent = effectiveMode === 'headless-system' ? 'System Agent' : 'Project Agent';
      const icon = effectiveMode === 'headless-system' ? '🖥' : '📦';
      return {
        icon,
        title: `TEO · ${agent}`,
        subtitle: 'Headless remote · via server-side proxy',
      };
    }
    if (!providerStatus) {
      return { icon: '⏳', title: mode === 'dev' ? 'KnighTrader DEV' : 'KnighTrader AI', subtitle: 'Checking provider…' };
    }
    const ap = providerStatus.activeProvider;
    const def = PROVIDERS.find((p) => p.id === ap);
    const status = providerStatus[ap as keyof ProviderStatus];
    const model = status && typeof status === 'object' ? (status as { model?: string }).model : undefined;
    const modelLabel = getModelLabel(ap, model);
    if (ap === 'ollama') {
      return {
        icon: '🟢',
        title: mode === 'dev' ? 'KnighTrader DEV · Ollama (local)' : 'KnighTrader AI · Ollama (local)',
        subtitle: `Model: ${modelLabel}`,
      };
    }
    return {
      icon: def?.icon ?? '⚔',
      title: mode === 'dev'
        ? `KnighTrader DEV · ${def?.name ?? ap}`
        : `KnighTrader AI · ${def?.name ?? ap}`,
      subtitle: `Model: ${modelLabel}`,
    };
  })();

  return (
    <div className="agent-chat">
      {/* ── Header bar ── */}
      <div className="agent-chat-header">
        <div className="agent-mode-toggle">
          <button
            className={`agent-mode-btn ${mode === 'user' ? 'active' : ''}`}
            onClick={() => { setMode('user'); switchMode('user'); }}
            title="Trading assistant — prices, positions, rules, guidance"
          >
            👤 USER
          </button>
          <button
            className={`agent-mode-btn agent-mode-dev ${mode === 'dev' ? 'active' : ''}`}
            onClick={() => {
              if (!devUnlocked) {
                // Show PIN prompt instead of switching immediately
                setDevPinInput('');
                setMode('dev');
                return;
              }
              setMode('dev');
              switchMode('dev');
            }}
            title="Developer mode — deep codebase, system-level, headless toggle (PIN required)"
          >
            ⚙ DEV
          </button>
          {(mode === 'dev' || mode === 'user') && (
            <label className="agent-headless-toggle" title="Route through headless agent gateway on TEO (server-side proxy at /api/agent/teo)">
              <input
                type="checkbox"
                checked={devHeadless}
                onChange={(e) => setDevHeadless(e.target.checked)}
              />
              <span className="agent-headless-label">🖥 Remote</span>
            </label>
          )}
          {devHeadless && mode === 'dev' && (
            <div
              className="agent-headless-subtoggle"
              style={{
                display: 'inline-flex',
                gap: 4,
                marginLeft: 4,
                padding: '0 4px',
                borderLeft: '1px solid rgba(255,255,255,0.1)',
              }}
              title="Which TEO agent should handle non-slash messages"
            >
              <button
                type="button"
                onClick={() => setHeadlessAgent('system')}
                className={`agent-mode-btn ${headlessAgent === 'system' ? 'active' : ''}`}
                title="System Agent — OS control (run_command, list_processes, network_info...)"
                style={{ fontSize: 11, padding: '2px 6px' }}
              >
                🖥 SYS
              </button>
              <button
                type="button"
                onClick={() => setHeadlessAgent('project')}
                className={`agent-mode-btn ${headlessAgent === 'project' ? 'active' : ''}`}
                title="Project Agent — codebase read-only (read_source, search_code, get_git_status...)"
                style={{ fontSize: 11, padding: '2px 6px' }}
              >
                📦 PRJ
              </button>
            </div>
          )}
          {devHeadless && <TeoLivenessBadge />}
        </div>
        <span className="agent-provider-pill" title={
          providerStatus
            ? `${providerStatus.activeProvider}: ${providerStatus[providerStatus.activeProvider as keyof ProviderStatus] && typeof providerStatus[providerStatus.activeProvider as keyof ProviderStatus] === 'object' ? (providerStatus[providerStatus.activeProvider as keyof ProviderStatus] as { model?: string }).model : 'unknown'}`
            : 'Loading...'
        }>{providerPill}</span>
        <button
          className={`agent-settings-toggle ${showSettings ? 'active' : ''}`}
          onClick={() => setShowSettings((v) => !v)}
          title="Provider settings — API keys, models, gateway"
        >
          ⚡
        </button>
      </div>

      {/* ── Talking-to banner — always visible, no ambiguity about which brain ── */}
      <div
        className="agent-talking-banner"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '6px 10px',
          borderBottom: '1px solid rgba(255,255,255,0.06)',
          background: 'rgba(255,255,255,0.02)',
          fontSize: 11,
          lineHeight: 1.4,
        }}
        title="This is the brain your next message goes to. Switch modes in the header to change it."
      >
        <span style={{ fontSize: 14 }}>{talkingTo.icon}</span>
        <span style={{ opacity: 0.6 }}>Talking to:</span>
        <strong style={{ fontSize: 12 }}>{talkingTo.title}</strong>
        <span style={{ opacity: 0.55, marginLeft: 'auto' }}>{talkingTo.subtitle}</span>
      </div>

      {/* ── DEV Mode PIN Gate ── */}
      {mode === 'dev' && !devUnlocked && (
        <div className="agent-pin-gate">
          <div className="agent-pin-gate-inner">
            <span className="agent-pin-gate-icon">🔒</span>
            <span className="agent-pin-gate-label">DEV Mode requires a PIN</span>
            <form
              className="agent-pin-gate-form"
              onSubmit={(e) => {
                e.preventDefault();
                const envPin = process.env.NEXT_PUBLIC_DEV_PIN;
                if (envPin && devPinInput === envPin) {
                  setDevUnlocked(true);
                  switchMode('dev');
                } else {
                  setDevPinInput('');
                  setMessages((prev) => [
                    ...prev,
                    { id: Date.now(), role: 'system', content: '🔴 Incorrect PIN. Access denied.', ts: Date.now() },
                  ]);
                  setMode('user');
                }
              }}
            >
              <input
                className="agent-pin-gate-input"
                type="password"
                placeholder="Enter PIN"
                value={devPinInput}
                onChange={(e) => setDevPinInput(e.target.value)}
                autoFocus
                autoComplete="off"
                maxLength={8}
              />
              <button className="agent-pin-gate-submit" type="submit">Unlock</button>
            </form>
            <button
              className="agent-pin-gate-cancel"
              onClick={() => { setMode('user'); setDevPinInput(''); }}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* ── Provider Settings Panel ── */}
      {showSettings && (
        <div className="agent-settings-panel">
          <div className="agent-settings-title">AI Provider Settings</div>
          <p className="agent-settings-subtitle">Select a provider, enter your API key, choose a model, and hit Apply.</p>

          {/* Provider selector */}
          <div className="agent-settings-row">
            <label className="agent-settings-label">Active Provider</label>
            <select
              className="agent-settings-select"
              value={providerOverride || providerStatus?.activeProvider || ''}
              onChange={(e) => setProviderOverride(e.target.value)}
              title="Select AI provider"
            >
              <option value="">Auto-detect (priority: Groq → GitHub → Ollama → OpenAI)</option>
              <option value="groq">⚡ Groq — fastest free cloud AI</option>
              <option value="github">🟣 GitHub Models — free, unlimited daily</option>
              <option value="ollama">🟢 Ollama — local, no rate limits</option>
              <option value="openai">🔵 OpenAI — paid, most capable</option>
              <option value="xai">🟠 xAI Grok — real-time context</option>
              <option value="perplexity">🔍 Perplexity — search-augmented AI</option>
              <option value="anthropic">🟤 Anthropic Claude — deep reasoning</option>
            </select>
          </div>

          <div className="agent-settings-divider" />

          {/* ─ Provider blocks (data-driven) ─ */}
          {PROVIDERS.map((p) => {
            const status = providerStatus?.[p.statusKey];
            const available = status && typeof status === 'object' ? (status as { available?: boolean }).available : false;
            const currentModel = status && typeof status === 'object' ? (status as { model?: string }).model : undefined;
            const isActive = providerStatus?.activeProvider === p.id;
            return (
              <div key={p.id}>
                <div
                  className="agent-settings-provider-block"
                  style={isActive ? { outline: '1px solid #10b981', borderRadius: 6 } : undefined}
                >
                  <div className="agent-settings-provider-header">
                    <span className="agent-settings-provider-icon">{p.icon}</span>
                    <span className="agent-settings-provider-name">
                      {p.name}
                      {isActive && (
                        <span
                          style={{
                            marginLeft: 6,
                            fontSize: 10,
                            padding: '1px 6px',
                            borderRadius: 8,
                            background: '#10b981',
                            color: '#04120a',
                            fontWeight: 700,
                            letterSpacing: 0.3,
                          }}
                        >
                          ✓ ACTIVE
                        </span>
                      )}
                    </span>
                    <span className={`agent-settings-status ${available ? 'on' : ''}`}>
                      {available ? '● Connected' : '○ No key'}
                    </span>
                    <span className="agent-settings-tier">{p.tier}</span>
                  </div>
                  {isActive && currentModel && (
                    <div style={{ fontSize: 11, opacity: 0.7, padding: '2px 0 4px 26px' }}>
                      Currently running: <strong>{getModelLabel(p.id, currentModel)}</strong>
                    </div>
                  )}
                  <div className="agent-settings-row">
                    <label className="agent-settings-label">{p.keyLabel}</label>
                    <input
                      className="agent-settings-input"
                      type="password"
                      placeholder={p.keyPlaceholder}
                      value={providerKeys[p.payloadKeyField] ?? ''}
                      onChange={(e) => setProviderKey(p.payloadKeyField, e.target.value)}
                      autoComplete="off"
                    />
                  </div>
                  <div className="agent-settings-row">
                    <label className="agent-settings-label">Model</label>
                    <select
                      className="agent-settings-select"
                      value={providerModels[p.payloadModelField] || currentModel || p.defaultModel}
                      onChange={(e) => setProviderModel(p.payloadModelField, e.target.value)}
                      title={`Select ${p.name} model`}
                    >
                      {KNOWN_MODELS[p.id].map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.id === currentModel ? '✓ ' : '    '}{m.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="agent-settings-divider" />
              </div>
            );
          })}

          {/* ─ Ollama ─ */}
          <div className="agent-settings-provider-block">
            <div className="agent-settings-provider-header">
              <span className="agent-settings-provider-icon">🟢</span>
              <span className="agent-settings-provider-name">Ollama (Local)</span>
              <span className={`agent-settings-status ${providerStatus?.ollama.available ? 'on' : ''}`}>
                {providerStatus?.ollama.available ? '● Running' : '○ Offline'}
              </span>
              <span className="agent-settings-tier">Unlimited</span>
            </div>
            <div className="agent-settings-row">
              <label className="agent-settings-label">Model</label>
              <select
                className="agent-settings-select"
                title="Select Ollama model"
                value={
                  KNOWN_MODELS.ollama.some((m) => m.id === (providerStatus?.ollama.model ?? 'llama3.1'))
                    ? (providerStatus?.ollama.model || 'llama3.1')
                    : '__custom__'
                }
                onChange={(e) => {
                  if (e.target.value !== '__custom__') {
                    setCustomOllamaModel('');
                  }
                }}
              >
                {KNOWN_MODELS.ollama.map((m) => (
                  <option key={m.id} value={m.id}>{m.label}</option>
                ))}
              </select>
            </div>
            {(customOllamaModel || !KNOWN_MODELS.ollama.some((m) => m.id === (providerStatus?.ollama.model ?? 'llama3.1'))) && (
              <div className="agent-settings-row">
                <label className="agent-settings-label">Custom Model Name</label>
                <input
                  className="agent-settings-input"
                  placeholder="e.g. deepseek-coder:6.7b"
                  value={customOllamaModel}
                  onChange={(e) => setCustomOllamaModel(e.target.value)}
                />
              </div>
            )}
          </div>

          <div className="agent-settings-actions">
            <button
              className="agent-settings-save"
              onClick={saveProviderSettings}
              disabled={settingsSaving}
            >
              {settingsSaving ? 'Applying...' : '🔒 Lock In & Apply'}
            </button>
            <span className="agent-settings-note">Hot-swap (in-memory). Add keys to .env.local for persistence across restarts.</span>
          </div>

          <div className="agent-settings-divider" />

          {/* ─ Headless Gateway ─ */}
          <div className="agent-settings-provider-block">
            <div className="agent-settings-provider-header">
              <span className="agent-settings-provider-icon">🖥</span>
              <span className="agent-settings-provider-name">Headless Gateway</span>
              <span className={`agent-settings-status ${headlessUrl ? 'on' : ''}`}>
                {headlessUrl ? '● Configured' : '○ Not set'}
              </span>
            </div>
            <div className="agent-settings-row">
              <label className="agent-settings-label">Gateway URL</label>
              <input
                className="agent-settings-input"
                placeholder="http://192.168.1.XX:4400"
                value={headlessUrl}
                onChange={(e) => {
                  setHeadlessUrl(e.target.value);
                  localStorage.setItem('ktr_headless_url', e.target.value);
                }}
                autoComplete="off"
              />
            </div>
            <div className="agent-settings-row">
              <label className="agent-settings-label">API Key</label>
              <input
                className="agent-settings-input"
                type="password"
                placeholder="ktr_..."
                value={headlessKey}
                onChange={(e) => {
                  setHeadlessKey(e.target.value);
                  localStorage.setItem('ktr_headless_key', e.target.value);
                }}
                autoComplete="off"
              />
            </div>
            <span className="agent-settings-note">Enable &quot;🖥 Remote&quot; toggle in DEV mode to route queries through the gateway.</span>
          </div>
        </div>
      )}

      {/* ── Messages ── */}
      <div className="agent-chat-messages" ref={scrollRef}>
        {messages.map((m) => (
          <div key={m.id} className={`agent-msg agent-msg-${m.role}`}>
            {m.role !== 'system' && (
              <div className="agent-msg-label">
                {m.role === 'assistant'
                  ? effectiveMode === 'headless-system'
                    ? '🖥 System Agent'
                    : effectiveMode === 'headless-project'
                      ? '📦 Project Agent'
                      : mode === 'dev'
                        ? '⚙ KnighTrader DEV'
                        : '⚔ KnighTrader AI'
                  : 'You'}
                {m.meta?.provider && (
                  <span className="agent-msg-provider">
                    {m.meta.provider?.startsWith('headless')
                      ? ' · headless'
                      : m.meta.provider === 'ollama'
                        ? ' · local'
                        : m.meta.provider?.includes('fallback') || m.meta.provider?.includes('lite') || m.meta.provider?.includes('preswitch')
                          ? ` · ${m.meta.provider}`
                          : ' · cloud'}
                  </span>
                )}
              </div>
            )}
            <div className="agent-msg-content">
              {m.content.split('\n').map((line, i) => (
                <span key={i}>
                  {line}
                  {i < m.content.split('\n').length - 1 && <br />}
                </span>
              ))}
            </div>
          </div>
        ))}
        {loading && (
          <div className="agent-msg agent-msg-assistant">
            <div className="agent-msg-label">
              {effectiveMode === 'headless-system' ? '🖥 System Agent' : effectiveMode === 'headless-project' ? '📦 Project Agent' : mode === 'dev' ? '⚙ KnighTrader DEV' : '⚔ KnighTrader AI'}
            </div>
            <div className="agent-msg-content agent-typing">
              <span className="typing-dot" />
              <span className="typing-dot" />
              <span className="typing-dot" />
            </div>
          </div>
        )}
      </div>

      {/* ── Input ── */}
      <div className="agent-chat-input-row">
        <textarea
          ref={inputRef}
          className="agent-chat-input"
          placeholder={
            effectiveMode === 'headless-system'
              ? 'TEO · SYS — plain English or slash: /ps /sys /disk /net /port 4400 /run <cmd> /help'
              : effectiveMode === 'headless-project'
                ? 'TEO · PRJ — plain English or slash: /tree /git /grep <pat> /read <path> /routes /help'
                : mode === 'dev'
                  ? 'Ask about code, files, architecture, debug issues...'
                  : 'Ask about prices, wallets, rules, positions...'
          }
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          rows={1}
          disabled={loading}
        />
        <button
          className="agent-chat-send"
          onClick={sendMessage}
          disabled={!input.trim() || loading}
          title="Send (Enter)"
        >
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M22 2L11 13" />
            <path d="M22 2L15 22L11 13L2 9L22 2Z" />
          </svg>
        </button>
        <button
          className="agent-chat-clear"
          onClick={clearChat}
          title="Clear chat history"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M3 6h18" />
            <path d="M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2" />
            <path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6" />
          </svg>
        </button>
      </div>
    </div>
  );
}
