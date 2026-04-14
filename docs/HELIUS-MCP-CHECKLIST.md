# Helius MCP & API Integration Checklist

> **BOLD NOTE**: Every agent workflow touching Solana data MUST use Helius APIs.
> This is the single source of truth for what Helius endpoints we use and what we still need.

## Current Integration Status

### Already Wired

| Feature | Endpoint | Where Used | Status |
|---------|----------|------------|--------|
| RPC Node | `devnet.helius-rpc.com` / `mainnet.helius-rpc.com` | `HELIUS_RPC_URL` in `.env.local` | ✅ LIVE |
| Staked Sender | `sender.helius-rpc.com/fast` | `wallet/transfer`, `trade/execute` | ✅ LIVE |
| API Key | `HELIUS_API_KEY` | `.env.local` | ✅ SET |
| Webhook ID | `HELIUS_WEBHOOK_ID` | `.env.local` | ✅ SET |
| Webhook URL | `HELIUS_WEBHOOK_URL` → `/api/webhook/helius` | `.env.local` | ✅ SET |

### Must Add (Priority Order)

| # | Feature | Helius Endpoint | Why | Priority |
|---|---------|----------------|-----|----------|
| 1 | **DAS — getAssetsByOwner** | `POST /v0/addresses/{address}/balances` or DAS API | Show all token holdings for any wallet (trading, funding, watched) | **P0** |
| 2 | **Enhanced Transactions** | `POST /v0/transactions` | Parse swap results, track P&L, fill trade history | **P0** |
| 3 | **Token Metadata** | `POST /v0/token-metadata` | Auto-resolve token name/symbol/decimals for unknown mints | **P1** |
| 4 | **Webhook — Transaction** | Enhanced webhook on trading wallet | Real-time trade confirmation, auto-refresh balances | **P1** |
| 5 | **Priority Fee Estimate** | `GET /v1/priority-fee-estimate` | Dynamic fee for swap txns instead of hardcoded | **P1** |
| 6 | **getSignaturesForAddress** | Standard RPC via Helius | Trade history, tx audit trail | **P2** |
| 7 | **Stake-weighted QoS** | Helius Sender with `maxRetries` tuning | Faster landing on mainnet | **P2** |

## Helius MCP Server (Agent Workflows)

### What It Does
The Helius MCP Server gives AI agents direct access to Solana blockchain data via tool calls.
Install: `npx helius-mcp-server` or configure in VS Code / Claude Desktop.

### Agent Tools Available via MCP

| Tool | What It Does | Agent Use Case |
|------|-------------|----------------|
| `helius_get_asset` | Get full metadata for a single asset | "What token is this mint?" |
| `helius_get_assets_by_owner` | All tokens held by a wallet | "What does my trading wallet hold?" |
| `helius_search_assets` | Search tokens by name, collection, creator | "Find all BONK-related tokens" |
| `helius_get_token_accounts` | Token accounts for a wallet | "What SPL token accounts exist?" |
| `helius_get_signatures` | Recent transactions for an address | "Show last 10 txns for trading wallet" |
| `helius_get_parsed_transactions` | Enhanced parsed tx history | "Parse my last swap — what did I get?" |
| `helius_get_current_tps` | Network TPS | "Is Solana congested right now?" |
| `helius_get_priority_fee_estimate` | Recommended priority fee | "What fee should I use for this swap?" |

### MCP Config for VS Code (`.vscode/mcp.json`)

```json
{
  "servers": {
    "helius": {
      "command": "npx",
      "args": ["-y", "helius-mcp-server"],
      "env": {
        "HELIUS_API_KEY": "${env:HELIUS_API_KEY}"
      }
    }
  }
}
```

### MCP Config for Claude Desktop

```json
{
  "mcpServers": {
    "helius": {
      "command": "npx",
      "args": ["-y", "helius-mcp-server"],
      "env": {
        "HELIUS_API_KEY": "your-api-key-here"
      }
    }
  }
}
```

## Helius CLI (Quick Commands)

```bash
# Install
npm install -g helius-cli

# Check balance
helius balance <address> --network devnet

# Get token metadata
helius token-metadata <mint>

# Parse transaction
helius parse-tx <signature>

# Priority fee estimate
helius priority-fee --accounts <address>
```

## Environment Variables Reference

```env
# Required
HELIUS_API_KEY=badb92df-15da-48ac-ad2d-ca44b56213db
HELIUS_RPC_URL=https://devnet.helius-rpc.com/?api-key=${HELIUS_API_KEY}

# Optional — for staked sending (faster tx landing)
HELIUS_SENDER_URL=https://sender.helius-rpc.com/fast

# Optional — for webhook push notifications
HELIUS_WEBHOOK_ID=your-webhook-id
HELIUS_WEBHOOK_URL=https://yourdomain.com/api/webhook/helius
```

## Security Notes

- **Never expose `HELIUS_API_KEY` client-side** — all Helius calls go through API routes
- Helius Sender URL includes the API key as a query param — this is server-only
- Webhook endpoint must validate Helius signature headers (TODO)
- Rate limits: Free tier = 50 RPC req/sec, Pro = 500 req/sec

## Next Steps

1. [ ] Wire `getAssetsByOwner` into wallet balances for full token discovery
2. [ ] Add enhanced transaction parsing to trade history
3. [ ] Set up priority fee estimation for dynamic fees
4. [ ] Validate webhook signatures on incoming events
5. [ ] Configure Helius MCP in `.vscode/mcp.json` for agent access
6. [ ] Test all endpoints on devnet before mainnet
