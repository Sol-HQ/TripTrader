# KnighTrader Agent Architecture — Layered Diagrams

## Layer 1: High-Level System Overview

```mermaid
graph TB
    subgraph "Public Internet"
        VERCEL["Vercel<br/>apps/ops-console<br/>PIN-Gated UI"]
    end

    subgraph "Headless Machine (LAN / Tunnel)"
        GW["Agent Gateway<br/>:4400<br/>services/agent-gateway"]
        OLLAMA["Ollama<br/>:11434<br/>Local LLMs"]
        BOT["Trading Bot<br/>services/trading-bot"]
    end

    subgraph "External APIs"
        HELIUS["Helius RPC<br/>Solana Data"]
        JUPITER["Jupiter<br/>Swap Routing"]
        SUPA["Supabase<br/>Postgres + pgvector"]
        PROVIDERS["LLM Providers<br/>OpenAI / Groq / xAI<br/>Perplexity / Anthropic"]
    end

    VERCEL -->|"Bearer API Key"| GW
    GW --> OLLAMA
    VERCEL --> PROVIDERS
    VERCEL --> SUPA
    BOT --> HELIUS
    BOT --> JUPITER
    BOT --> SUPA
```

## Layer 2: Agent Gateway Internals

```mermaid
graph LR
    subgraph "Gateway (Express :4400)"
        AUTH["Auth Middleware<br/>timing-safe compare"]
        RATE["Rate Limiter<br/>60 req/min"]

        subgraph "System Agent"
            SA_PROMPT["System Prompt<br/>OS-level knowledge"]
            SA_TOOLS["Tools:<br/>run_command<br/>list_processes<br/>system_info<br/>list_files<br/>read_file<br/>service_status<br/>search_files<br/>disk_usage<br/>network_info"]
        end

        subgraph "Project Agent"
            PA_PROMPT["System Prompt<br/>Codebase knowledge"]
            PA_TOOLS["Tools:<br/>get_file_tree<br/>read_source<br/>search_code<br/>get_git_status<br/>get_migrations<br/>get_dependencies<br/>get_api_routes<br/>get_components"]
        end

        HEALTH["GET /health<br/>uptime, models,<br/>CPU, memory"]
    end

    CLIENT["UI / curl / Agent"] -->|"POST /api/system"| AUTH
    CLIENT -->|"POST /api/project"| AUTH
    CLIENT -->|"GET /api/health"| HEALTH
    AUTH --> RATE
    RATE --> SA_PROMPT
    RATE --> PA_PROMPT
    SA_TOOLS --> OS["Windows OS"]
    PA_TOOLS --> FS["Project Files"]
    SA_PROMPT --> OLLAMA["Ollama LLM"]
    PA_PROMPT --> OLLAMA
```

## Layer 3: UI Provider Selection

```mermaid
flowchart TD
    USER["User types message"] --> CHAT["AgentChat.tsx"]
    CHAT --> PROVIDER{"Which provider?"}

    PROVIDER -->|"Ollama"| OLLAMA_ROUTE["api/agent/chat<br/>→ localhost Ollama"]
    PROVIDER -->|"OpenAI"| OPENAI_ROUTE["api/agent/chat<br/>→ OpenAI API"]
    PROVIDER -->|"Groq"| GROQ_ROUTE["api/agent/chat<br/>→ Groq API"]
    PROVIDER -->|"xAI"| XAI_ROUTE["api/agent/chat<br/>→ Grok API"]
    PROVIDER -->|"Perplexity"| PERP_ROUTE["api/agent/chat<br/>→ Perplexity API"]
    PROVIDER -->|"Anthropic"| ANTH_ROUTE["api/agent/chat<br/>→ Anthropic API"]
    PROVIDER -->|"Headless System"| GW_SYS["agent-gateway<br/>POST /api/system"]
    PROVIDER -->|"Headless Project"| GW_PRJ["agent-gateway<br/>POST /api/project"]

    GW_SYS --> OLLAMA_LOCAL["Ollama on Headless"]
    GW_PRJ --> OLLAMA_LOCAL

    style GW_SYS fill:#f9a825
    style GW_PRJ fill:#66bb6a
```

## Layer 4: Security Boundaries

```mermaid
graph TB
    subgraph "Layer 1: Site PIN Gate"
        PIN["SitePinGate.tsx<br/>SITE_PIN env var<br/>sessionStorage + 5min idle"]
    end

    subgraph "Layer 2: DEV Mode PIN"
        DEV["DEV_PIN env var<br/>Unlocks: provider settings,<br/>agent config, system info"]
    end

    subgraph "Layer 3: API Auth"
        API_AUTH["Bearer token auth<br/>timing-safe compare<br/>on every gateway call"]
    end

    subgraph "Layer 4: Wallet Lockdown"
        WALLET["transfer/route.ts<br/>send/route.ts<br/>ruleEvaluator.ts<br/>ALL locked to internal wallets"]
    end

    subgraph "Layer 5: Agent Security"
        SYS_SEC["System Agent<br/>Blocked: rm -rf, format,<br/>del /s, registry, env vars"]
        PRJ_SEC["Project Agent<br/>Read-only, no .env,<br/>no keys, no node_modules"]
    end

    PIN --> DEV --> API_AUTH --> WALLET --> SYS_SEC
    PIN --> DEV --> API_AUTH --> WALLET --> PRJ_SEC
```

## Layer 5: Data Flow — Trade Execution

```mermaid
sequenceDiagram
    participant UI as Ops Console
    participant RE as Rule Engine
    participant JUP as Jupiter API
    participant HEL as Helius RPC
    participant SUP as Supabase
    participant SOL as Solana

    UI->>RE: Rule triggers (price_drop, volume_surge, etc.)
    RE->>JUP: Get swap quote (dual-bucket rate limiter)
    JUP-->>RE: Quote + route
    RE->>HEL: Build + send transaction
    HEL->>SOL: Submit to validators
    SOL-->>HEL: Confirmed signature
    HEL-->>RE: Confirmation
    RE->>SUP: Log trade to agent_memories
    RE-->>UI: Trade result notification
```

## Layer 6: Wallet Architecture

```mermaid
graph LR
    subgraph "3-Wallet System"
        TRADING["Trading Wallet<br/>Hot — active trades<br/>Auto-funded"]
        FUNDING["Funding Wallet<br/>Warm — holds reserves<br/>Tops up trading"]
        COLD["Cold Wallet<br/>Cold — long-term storage<br/>Manual withdrawals only"]
    end

    TRADING -->|"Internal transfer only"| FUNDING
    FUNDING -->|"Internal transfer only"| COLD
    FUNDING -->|"Auto top-up"| TRADING

    EXTERNAL["External Address"] -.->|"BLOCKED"| TRADING
    EXTERNAL -.->|"BLOCKED"| FUNDING
    EXTERNAL -.->|"BLOCKED"| COLD

    style EXTERNAL fill:#f44336,color:#fff
```

## File Reference

| Diagram | Key Files |
|---------|-----------|
| Agent Gateway | `services/agent-gateway/src/index.ts` |
| System Agent | `services/agent-gateway/src/agents/system-agent.ts` |
| Project Agent | `services/agent-gateway/src/agents/project-agent.ts` |
| Chat Route | `apps/ops-console/app/api/agent/chat/route.ts` |
| Chat UI | `apps/ops-console/components/AgentChat.tsx` |
| PIN Gate | `apps/ops-console/components/SitePinGate.tsx` |
| Wallet Transfer | `apps/ops-console/app/api/wallet/transfer/route.ts` |
| Wallet Send | `apps/ops-console/app/api/wallet/send/route.ts` |
| Rule Engine | `apps/ops-console/lib/ruleEvaluator.ts` |
| Jupiter Client | `apps/ops-console/lib/jupiterClient.ts` |
