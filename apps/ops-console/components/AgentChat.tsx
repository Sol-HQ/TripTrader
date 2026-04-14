'use client';

import { useState, useCallback, useRef, useEffect } from 'react';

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
  const [groqKey, setGroqKey] = useState('');
  const [groqModel, setGroqModel] = useState('');
  const [githubToken, setGithubToken] = useState('');
  const [githubModel, setGithubModel] = useState('');
  const [openaiKey, setOpenaiKey] = useState('');
  const [openaiModel, setOpenaiModel] = useState('');
  const [xaiKey, setXaiKey] = useState('');
  const [xaiModel, setXaiModel] = useState('');
  const [perplexityKey, setPerplexityKey] = useState('');
  const [perplexityModel, setPerplexityModel] = useState('');
  const [anthropicKey, setAnthropicKey] = useState('');
  const [anthropicModel, setAnthropicModel] = useState('');
  const [devPinInput, setDevPinInput] = useState('');
  const [devUnlocked, setDevUnlocked] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Check provider status on mount
  useEffect(() => {
    fetch('/api/agent/chat')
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

  const [devHeadless, setDevHeadless] = useState(false); // DEV mode: headless toggle

  // Effective mode for routing: if DEV + headless enabled, route through gateway
  const effectiveMode: AgentMode = mode === 'dev' && devHeadless
    ? 'headless-project'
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
        // Route to headless agent gateway
        if (!headlessUrl || !headlessKey) {
          setMessages((prev) => [
            ...prev,
            {
              id: Date.now() + 1,
              role: 'assistant',
              content: 'Headless gateway not configured. Open Settings (⚡) and enter the Gateway URL and API Key.',
              ts: Date.now(),
            },
          ]);
          return;
        }
        const endpoint = effectiveMode === 'headless-system' ? '/api/system' : '/api/project';
        const history = [...messages, userMsg]
          .filter((m) => m.role !== 'system' && m.id !== 0)
          .slice(-16)
          .map((m) => ({ role: m.role, content: m.content }));

        const res = await fetch(`${headlessUrl}${endpoint}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${headlessKey}`,
          },
          body: JSON.stringify({ message: text, history }),
          signal: AbortSignal.timeout(30_000), // 30s — Groq is fast; Ollama fallback has its own timeout
        });

        const data = await res.json();

        if (!res.ok) {
          setMessages((prev) => [
            ...prev,
            {
              id: Date.now() + 1,
              role: 'assistant',
              content: data.error ?? `Gateway error (${res.status})`,
              ts: Date.now(),
              meta: { provider: 'headless' },
            },
          ]);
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
        headers: { 'Content-Type': 'application/json' },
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
      setMessages((prev) => [
        ...prev,
        {
          id: Date.now() + 1,
          role: 'assistant',
          content: 'Connection error — check GITHUB_TOKEN in .env.local, or start Ollama with: ollama serve',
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
      if (groqKey) payload.groqKey = groqKey;
      if (groqModel) payload.groqModel = groqModel;
      if (githubToken) payload.githubToken = githubToken;
      if (githubModel) payload.githubModel = githubModel;
      if (openaiKey) payload.openaiKey = openaiKey;
      if (openaiModel) payload.openaiModel = openaiModel;
      if (xaiKey) payload.xaiKey = xaiKey;
      if (xaiModel) payload.xaiModel = xaiModel;
      if (perplexityKey) payload.perplexityKey = perplexityKey;
      if (perplexityModel) payload.perplexityModel = perplexityModel;
      if (anthropicKey) payload.anthropicKey = anthropicKey;
      if (anthropicModel) payload.anthropicModel = anthropicModel;

      const res = await fetch('/api/agent/chat', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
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
  }, [providerOverride, groqKey, groqModel, githubToken, githubModel, openaiKey, openaiModel, xaiKey, xaiModel, perplexityKey, perplexityModel, anthropicKey, anthropicModel]);

  // Resolve a friendly model label from the known models list
  function getModelLabel(provider: string, modelId?: string): string {
    if (!modelId) return 'unknown';
    const models = KNOWN_MODELS[provider];
    if (!models) return modelId;
    const found = models.find((m) => m.id === modelId);
    return found ? found.label.split(' — ')[0] : modelId;
  }

  // Provider status pill — always shows provider name + model name clearly
  const providerPill = effectiveMode.startsWith('headless')
    ? headlessUrl
      ? `🖥 Headless (${effectiveMode === 'headless-system' ? 'SYS' : 'PRJ'})`
      : '🔴 No Gateway'
    : providerStatus
      ? providerStatus.activeProvider === 'groq'
        ? `⚡ Groq · ${getModelLabel('groq', providerStatus.groq.model)}`
        : providerStatus.activeProvider === 'github'
          ? `🟣 GitHub · ${getModelLabel('github', providerStatus.github.model)}`
          : providerStatus.activeProvider === 'ollama'
            ? `🟢 Ollama · ${getModelLabel('ollama', providerStatus.ollama.model)}`
            : providerStatus.activeProvider === 'openai'
              ? `🔵 OpenAI · ${getModelLabel('openai', providerStatus.openai.model)}`
              : providerStatus.activeProvider === 'xai'
                ? `🟠 Grok · ${getModelLabel('xai', providerStatus.xai.model)}`
                : providerStatus.activeProvider === 'perplexity'
                  ? `🔍 Perplexity · ${getModelLabel('perplexity', providerStatus.perplexity.model)}`
                  : providerStatus.activeProvider === 'anthropic'
                    ? `🟤 Claude · ${getModelLabel('anthropic', providerStatus.anthropic.model)}`
                    : '🔴 No AI'
      : '⏳ Checking...';

  return (
    <div className="agent-chat">
      {/* ── Header bar ── */}
      <div className="agent-chat-header">
        <div className="agent-mode-toggle">
          <button
            className={`agent-mode-btn ${mode === 'user' ? 'active' : ''}`}
            onClick={() => { setMode('user'); setDevHeadless(false); switchMode('user'); }}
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
          {mode === 'dev' && (
            <label className="agent-headless-toggle" title="Route through headless agent gateway">
              <input
                type="checkbox"
                checked={devHeadless}
                onChange={(e) => setDevHeadless(e.target.checked)}
              />
              <span className="agent-headless-label">🖥 Remote</span>
            </label>
          )}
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

          {/* ─ Groq ─ */}
          <div className="agent-settings-provider-block">
            <div className="agent-settings-provider-header">
              <span className="agent-settings-provider-icon">⚡</span>
              <span className="agent-settings-provider-name">Groq</span>
              <span className={`agent-settings-status ${providerStatus?.groq.available ? 'on' : ''}`}>
                {providerStatus?.groq.available ? '● Connected' : '○ No key'}
              </span>
              <span className="agent-settings-tier">Free: 30 req/min</span>
            </div>
            <div className="agent-settings-row">
              <label className="agent-settings-label">API Key</label>
              <input
                className="agent-settings-input"
                type="password"
                placeholder="gsk_..."
                value={groqKey}
                onChange={(e) => setGroqKey(e.target.value)}
                autoComplete="off"
              />
            </div>
            <div className="agent-settings-row">
              <label className="agent-settings-label">Model</label>
              <select
                className="agent-settings-select"
                value={groqModel || providerStatus?.groq.model || 'llama-3.3-70b-versatile'}
                onChange={(e) => setGroqModel(e.target.value)}
                title="Select Groq model"
              >
                {KNOWN_MODELS.groq.map((m) => (
                  <option key={m.id} value={m.id}>{m.label}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="agent-settings-divider" />

          {/* ─ GitHub Models ─ */}
          <div className="agent-settings-provider-block">
            <div className="agent-settings-provider-header">
              <span className="agent-settings-provider-icon">🟣</span>
              <span className="agent-settings-provider-name">GitHub Models</span>
              <span className={`agent-settings-status ${providerStatus?.github.available ? 'on' : ''}`}>
                {providerStatus?.github.available ? '● Connected' : '○ No token'}
              </span>
              <span className="agent-settings-tier">Free: 15 req/min</span>
            </div>
            <div className="agent-settings-row">
              <label className="agent-settings-label">Personal Access Token</label>
              <input
                className="agent-settings-input"
                type="password"
                placeholder="ghp_..."
                value={githubToken}
                onChange={(e) => setGithubToken(e.target.value)}
                autoComplete="off"
              />
            </div>
            <div className="agent-settings-row">
              <label className="agent-settings-label">Model</label>
              <select
                className="agent-settings-select"
                value={githubModel || providerStatus?.github.model || 'openai/gpt-4o-mini'}
                onChange={(e) => setGithubModel(e.target.value)}
                title="Select GitHub model"
              >
                {KNOWN_MODELS.github.map((m) => (
                  <option key={m.id} value={m.id}>{m.label}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="agent-settings-divider" />

          {/* ─ OpenAI ─ */}
          <div className="agent-settings-provider-block">
            <div className="agent-settings-provider-header">
              <span className="agent-settings-provider-icon">🔵</span>
              <span className="agent-settings-provider-name">OpenAI</span>
              <span className={`agent-settings-status ${providerStatus?.openai.available ? 'on' : ''}`}>
                {providerStatus?.openai.available ? '● Connected' : '○ No key'}
              </span>
              <span className="agent-settings-tier">Paid</span>
            </div>
            <div className="agent-settings-row">
              <label className="agent-settings-label">API Key</label>
              <input
                className="agent-settings-input"
                type="password"
                placeholder="sk-..."
                value={openaiKey}
                onChange={(e) => setOpenaiKey(e.target.value)}
                autoComplete="off"
              />
            </div>
            <div className="agent-settings-row">
              <label className="agent-settings-label">Model</label>
              <select
                className="agent-settings-select"
                value={openaiModel || providerStatus?.openai.model || 'gpt-4o-mini'}
                onChange={(e) => setOpenaiModel(e.target.value)}
                title="Select OpenAI model"
              >
                {KNOWN_MODELS.openai.map((m) => (
                  <option key={m.id} value={m.id}>{m.label}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="agent-settings-divider" />

          {/* ─ xAI (Grok) ─ */}
          <div className="agent-settings-provider-block">
            <div className="agent-settings-provider-header">
              <span className="agent-settings-provider-icon">🟠</span>
              <span className="agent-settings-provider-name">xAI (Grok)</span>
              <span className={`agent-settings-status ${providerStatus?.xai?.available ? 'on' : ''}`}>
                {providerStatus?.xai?.available ? '● Connected' : '○ No key'}
              </span>
              <span className="agent-settings-tier">Paid</span>
            </div>
            <div className="agent-settings-row">
              <label className="agent-settings-label">API Key</label>
              <input
                className="agent-settings-input"
                type="password"
                placeholder="xai-..."
                value={xaiKey}
                onChange={(e) => setXaiKey(e.target.value)}
                autoComplete="off"
              />
            </div>
            <div className="agent-settings-row">
              <label className="agent-settings-label">Model</label>
              <select
                className="agent-settings-select"
                value={xaiModel || providerStatus?.xai?.model || 'grok-2'}
                onChange={(e) => setXaiModel(e.target.value)}
                title="Select xAI model"
              >
                {KNOWN_MODELS.xai.map((m) => (
                  <option key={m.id} value={m.id}>{m.label}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="agent-settings-divider" />

          {/* ─ Perplexity ─ */}
          <div className="agent-settings-provider-block">
            <div className="agent-settings-provider-header">
              <span className="agent-settings-provider-icon">🔍</span>
              <span className="agent-settings-provider-name">Perplexity</span>
              <span className={`agent-settings-status ${providerStatus?.perplexity?.available ? 'on' : ''}`}>
                {providerStatus?.perplexity?.available ? '● Connected' : '○ No key'}
              </span>
              <span className="agent-settings-tier">Paid</span>
            </div>
            <div className="agent-settings-row">
              <label className="agent-settings-label">API Key</label>
              <input
                className="agent-settings-input"
                type="password"
                placeholder="pplx-..."
                value={perplexityKey}
                onChange={(e) => setPerplexityKey(e.target.value)}
                autoComplete="off"
              />
            </div>
            <div className="agent-settings-row">
              <label className="agent-settings-label">Model</label>
              <select
                className="agent-settings-select"
                value={perplexityModel || providerStatus?.perplexity?.model || 'sonar'}
                onChange={(e) => setPerplexityModel(e.target.value)}
                title="Select Perplexity model"
              >
                {KNOWN_MODELS.perplexity.map((m) => (
                  <option key={m.id} value={m.id}>{m.label}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="agent-settings-divider" />

          {/* ─ Anthropic (Claude) ─ */}
          <div className="agent-settings-provider-block">
            <div className="agent-settings-provider-header">
              <span className="agent-settings-provider-icon">🟤</span>
              <span className="agent-settings-provider-name">Anthropic (Claude)</span>
              <span className={`agent-settings-status ${providerStatus?.anthropic?.available ? 'on' : ''}`}>
                {providerStatus?.anthropic?.available ? '● Connected' : '○ No key'}
              </span>
              <span className="agent-settings-tier">Paid</span>
            </div>
            <div className="agent-settings-row">
              <label className="agent-settings-label">API Key</label>
              <input
                className="agent-settings-input"
                type="password"
                placeholder="sk-ant-..."
                value={anthropicKey}
                onChange={(e) => setAnthropicKey(e.target.value)}
                autoComplete="off"
              />
            </div>
            <div className="agent-settings-row">
              <label className="agent-settings-label">Model</label>
              <select
                className="agent-settings-select"
                value={anthropicModel || providerStatus?.anthropic?.model || 'claude-sonnet-4-20250514'}
                onChange={(e) => setAnthropicModel(e.target.value)}
                title="Select Anthropic model"
              >
                {KNOWN_MODELS.anthropic.map((m) => (
                  <option key={m.id} value={m.id}>{m.label}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="agent-settings-divider" />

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
              ? 'Run commands, check services, manage the headless machine...'
              : effectiveMode === 'headless-project'
                ? 'Search code, read files, ask about architecture...'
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
