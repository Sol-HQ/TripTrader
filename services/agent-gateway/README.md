# Agent Gateway

Dual-agent API server for the KnighTrader headless machine. Exposes two authenticated agents via HTTP, callable from anywhere (primary machine, ops-console UI, phone, scripts).

## Architecture

```
┌─────────────────────────────────────────┐
│           Headless Machine              │
│                                         │
│  ┌─────────────────────────────────┐    │
│  │     Agent Gateway (:4400)       │    │
│  │                                 │    │
│  │  POST /api/system               │    │
│  │    → System Agent (OS control)  │    │
│  │    → run_command, list_processes│    │
│  │    → system_info, read_file     │    │
│  │                                 │    │
│  │  POST /api/project              │    │
│  │    → Project Agent (codebase)   │    │
│  │    → read_source, search_code   │    │
│  │    → get_file_tree, git_status  │    │
│  │                                 │    │
│  │  GET /api/health                │    │
│  │    → status, uptime, models     │    │
│  └──────────┬──────────────────────┘    │
│             │                           │
│  ┌──────────▼──────────────────────┐    │
│  │     Ollama (:11434)             │    │
│  │     llama3.1:8b (or custom)     │    │
│  └─────────────────────────────────┘    │
└─────────────────────────────────────────┘
         ▲                    ▲
         │  Bearer auth       │
    ┌────┴────┐         ┌─────┴─────┐
    │ Primary │         │   Phone   │
    │ Machine │         │ / Script  │
    │ (UI)    │         │ / Copilot │
    └─────────┘         └───────────┘
```

## Quick Start

```bash
# 1. Install dependencies
cd services/agent-gateway
pnpm install

# 2. Generate an API key
pnpm generate-key

# 3. Create .env file
cp .env.example .env
# Paste the generated key into AGENT_GATEWAY_KEY=

# 4. Start Ollama (if not running)
ollama serve
ollama pull llama3.1:8b

# 5. Start the gateway
pnpm dev
```

## Authentication

All endpoints (except `/api/health`) require:

```
Authorization: Bearer <AGENT_GATEWAY_KEY>
```

The key uses `crypto.timingSafeEqual` — immune to timing attacks.

## Endpoints

### POST /api/system — System Agent

Controls the OS. Can run shell commands, inspect processes, read files, check services.

```bash
curl -X POST http://headless-ip:4400/api/system \
  -H "Authorization: Bearer ktr_..." \
  -H "Content-Type: application/json" \
  -d '{"message": "How much RAM is free?", "history": []}'
```

**Tools:** `run_command`, `list_processes`, `system_info`, `list_files`, `read_file`, `service_status`

**Security:** Destructive commands blocked. Cannot read `.env`, private keys, or wallet files.

### POST /api/project — Project Agent

Read-only codebase navigator. Can search, read, and explain project code.

```bash
curl -X POST http://headless-ip:4400/api/project \
  -H "Authorization: Bearer ktr_..." \
  -H "Content-Type: application/json" \
  -d '{"message": "How does the rule engine evaluate triggers?", "history": []}'
```

**Tools:** `get_file_tree`, `read_source`, `search_code`, `get_git_status`, `get_migrations`, `get_dependencies`

**Security:** Read-only. Cannot modify files or execute commands.

### GET /api/health — Health Check

No auth required. Returns agent status, uptime, model info.

```bash
curl http://headless-ip:4400/api/health
```

## Connecting from Ops Console

In the trading terminal UI (AgentChat panel):

1. Click the ⚡ settings button
2. Scroll to "Headless Agent Gateway"
3. Enter the gateway URL: `http://headless-ip:4400`
4. Enter the API key: `ktr_...`
5. Click "SYS" or "PRJ" mode buttons to switch to headless agents

Settings are persisted in localStorage.

## Rate Limiting

- 30 requests per minute per IP
- In-memory tracking (resets on restart)

## Models

Default: `llama3.1:8b` for both agents. Override in `.env`:

```
SYSTEM_MODEL=mistral:7b
PROJECT_MODEL=codellama:34b
```

Any Ollama-compatible model works. Larger models give better tool-calling accuracy but require more VRAM.
