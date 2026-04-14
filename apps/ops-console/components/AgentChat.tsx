'use client';

import { useState, useCallback, useRef, useEffect } from 'react';

/* ─── Types ──────────────────────────────────────── */

type AgentMode = 'user' | 'dev';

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
  activeProvider: string;
}

interface AgentChatProps {
  contextSummary?: string;
}

/* ─── Component ──────────────────────────────────── */

export default function AgentChat({ contextSummary }: AgentChatProps) {
  const [mode, setMode] = useState<AgentMode>('user');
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
    setMessages((prev) => [
      ...prev,
      {
        id: Date.now(),
        role: 'system',
        content: newMode === 'dev'
          ? '⚙ DEV MODE — Full codebase access. I can read files, search the web, and help you debug.'
          : '👤 USER MODE — Trading assistant. I help with prices, positions, rules, and market guidance.',
        ts: Date.now(),
      },
    ]);
  }, []);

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
  }, [input, loading, messages, contextSummary, mode, sessionId]);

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
          activeProvider: data.activeProvider,
        });
        setMessages((prev) => [
          ...prev,
          {
            id: Date.now(),
            role: 'system',
            content: `Provider updated → ${data.activeProvider}. ${data.note ?? ''}`,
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
  }, [providerOverride, groqKey, groqModel, githubToken, githubModel, openaiKey, openaiModel]);

  // Provider status pill
  const providerPill = providerStatus
    ? providerStatus.activeProvider === 'groq'
      ? `⚡ Groq (${providerStatus.groq.model})`
      : providerStatus.activeProvider === 'github'
        ? `🟣 GitHub (${providerStatus.github.model})`
        : providerStatus.activeProvider === 'ollama'
          ? `🟢 Local (${providerStatus.ollama.model})`
          : providerStatus.activeProvider === 'openai'
            ? `🔵 Cloud (${providerStatus.openai.model})`
            : '🔴 No AI'
    : '⏳ Checking...';

  return (
    <div className="agent-chat">
      {/* ── Header bar ── */}
      <div className="agent-chat-header">
        <div className="agent-mode-toggle">
          <button
            className={`agent-mode-btn ${mode === 'user' ? 'active' : ''}`}
            onClick={() => mode !== 'user' && switchMode('user')}
            title="Trading assistant — prices, positions, rules, guidance"
          >
            👤 USER
          </button>
          <button
            className={`agent-mode-btn agent-mode-dev ${mode === 'dev' ? 'active' : ''}`}
            onClick={() => mode !== 'dev' && switchMode('dev')}
            title="Developer mode — codebase access, file reading, web search, debugging"
          >
            ⚙ DEV
          </button>
        </div>
        <span className="agent-provider-pill">{providerPill}</span>
        <button
          className={`agent-settings-toggle ${showSettings ? 'active' : ''}`}
          onClick={() => setShowSettings((v) => !v)}
          title="Provider settings — change API key or model"
        >
          ⚡
        </button>
      </div>

      {/* ── Provider Settings Panel ── */}
      {showSettings && (
        <div className="agent-settings-panel">
          <div className="agent-settings-title">Provider Settings</div>
          <div className="agent-settings-row">
            <label className="agent-settings-label">Active Provider</label>
            <select
              className="agent-settings-select"
              value={providerOverride || providerStatus?.activeProvider || ''}
              onChange={(e) => setProviderOverride(e.target.value)}
              title="Select AI provider"
            >
              <option value="">Auto-detect</option>
              <option value="groq">Groq (fastest free)</option>
              <option value="github">GitHub Models</option>
              <option value="ollama">Ollama (local)</option>
              <option value="openai">OpenAI</option>
            </select>
          </div>
          <div className="agent-settings-divider" />
          <div className="agent-settings-row">
            <label className="agent-settings-label">
              Groq API Key
              <span className={`agent-settings-status ${providerStatus?.groq.available ? 'on' : ''}`}>
                {providerStatus?.groq.available ? '● connected' : '○ not set'}
              </span>
            </label>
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
            <label className="agent-settings-label">Groq Model</label>
            <input
              className="agent-settings-input"
              placeholder={providerStatus?.groq.model || 'llama-3.3-70b-versatile'}
              value={groqModel}
              onChange={(e) => setGroqModel(e.target.value)}
            />
          </div>
          <div className="agent-settings-divider" />
          <div className="agent-settings-row">
            <label className="agent-settings-label">
              GitHub Token
              <span className={`agent-settings-status ${providerStatus?.github.available ? 'on' : ''}`}>
                {providerStatus?.github.available ? '● connected' : '○ not set'}
              </span>
            </label>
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
            <label className="agent-settings-label">
              OpenAI API Key
              <span className={`agent-settings-status ${providerStatus?.openai.available ? 'on' : ''}`}>
                {providerStatus?.openai.available ? '● connected' : '○ not set'}
              </span>
            </label>
            <input
              className="agent-settings-input"
              type="password"
              placeholder="sk-..."
              value={openaiKey}
              onChange={(e) => setOpenaiKey(e.target.value)}
              autoComplete="off"
            />
          </div>
          <div className="agent-settings-actions">
            <button
              className="agent-settings-save"
              onClick={saveProviderSettings}
              disabled={settingsSaving}
            >
              {settingsSaving ? 'Saving...' : 'Apply'}
            </button>
            <span className="agent-settings-note">In-memory only — add to .env.local for persistence</span>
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
                  ? mode === 'dev'
                    ? '⚙ KnighTrader DEV'
                    : '⚔ KnighTrader AI'
                  : 'You'}
                {m.meta?.provider && (
                  <span className="agent-msg-provider">
                    {m.meta.provider === 'ollama' ? ' · local' : ' · cloud'}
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
              {mode === 'dev' ? '⚙ KnighTrader DEV' : '⚔ KnighTrader AI'}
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
            mode === 'dev'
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
