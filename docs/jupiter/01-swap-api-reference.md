# Jupiter Swap API V2 — Complete Reference

> Source: https://developers.jup.ag/docs/swap (verified 2026-04-14)
> Base URL: `https://api.jup.ag/swap/v2`
> Auth: `x-api-key` header required on ALL endpoints. Get key at https://developers.jup.ag/portal

---

## 1. ENDPOINTS

| Path | Method | Purpose |
|------|--------|---------|
| `/order` | GET | Quote + assembled transaction (all routers compete) |
| `/execute` | POST | Execute a signed `/order` transaction with managed landing |
| `/build` | GET | Quote + raw swap instructions (Metis only) |

Transaction API at `https://api.jup.ag/tx/v1`:

| Path | Method | Purpose |
|------|--------|---------|
| `/submit` | POST | Submit any signed transaction through Jupiter's landing infra |

---

## 2. TWO PATHS — `/order` vs `/build`

| | `/order` + `/execute` | `/build` |
|---|---|---|
| Returns | Assembled transaction | Raw swap instructions |
| Routers | All (Metis, JupiterZ/RFQ, Dflow, OKX) | Metis only |
| Best for | Most integrations. Best price, simplest flow | Custom transactions, CPI, composability |
| Transaction landing | Managed via `/execute` (optimised slippage, priority fees, Jupiter Beam) | Self-managed, or via `/submit` with SOL tips |
| Swap fees | Yes (Jupiter platform fee) | No |
| Integrator fees | referralAccount + referralFee | platformFeeBps or DIY |
| Gasless | Automatic gasless, or your own payer | Use your own payer |
| Transaction modification | No | Full control |

**Rule**: Start with `/order`. Only use `/build` if you need to modify the transaction.

---

## 3. GET /order — Quote + Assembled Transaction

### Required Parameters

| Param | Type | Description |
|-------|------|-------------|
| `inputMint` | string | Mint address of the input token |
| `outputMint` | string | Mint address of the output token |
| `amount` | string | Amount in smallest unit of input token (lamports for SOL) |
| `taker` | string | Wallet address that will sign. Without taker → quote only (no tx) |

### Optional Parameters

| Param | Type | Description | Routing Impact |
|-------|------|-------------|----------------|
| `slippageBps` | integer | 0–10000. If not set, Jupiter uses RTSE (auto-optimal) | Overriding disables JupiterZ |
| `receiver` | string | Different output recipient (not taker). Must differ from taker | Disables JupiterZ |
| `referralAccount` | string | Jupiter Referral Program account. Must pair with referralFee | Disables JupiterZ |
| `referralFee` | number | 50–255 bps. Must pair with referralAccount | Disables JupiterZ |
| `payer` | string | Integrator covers gas on behalf of taker | Metis only |
| `priorityFeeLamports` | number | Override auto priority fee | — |
| `jitoTipLamports` | number | Jito MEV tip for faster inclusion | — |
| `broadcastFeeType` | enum | `maxCap` or `exactFee` | — |
| `excludeRouters` | string | Comma-separated: `iris`, `jupiterz`, `dflow`, `okx` | Per exclusion |
| `excludeDexes` | string | Comma-separated DEX names (Metis router only) | — |
| `swapMode` | enum | `ExactIn` only (currently) | — |

### Response (200)

```json
{
  "mode": "ultra",           // "ultra" = all routers, "manual" = restricted by params
  "inputMint": "So111...",
  "outputMint": "EPjFW...",
  "inAmount": "1000000000",  // smallest unit
  "outAmount": "142357100",  // smallest unit
  "inUsdValue": 142.35,
  "outUsdValue": 142.36,
  "priceImpact": -0.001,     // decimal (NEW — use this, not priceImpactPct)
  "swapUsdValue": 142.35,
  "otherAmountThreshold": "141933314",  // min output after slippage
  "swapMode": "ExactIn",
  "slippageBps": 50,
  "priceImpactPct": "0.1",   // DEPRECATED — use priceImpact
  "routePlan": [
    {
      "swapInfo": {
        "ammKey": "...",
        "label": "Raydium",
        "inputMint": "So111...",
        "outputMint": "EPjFW...",
        "inAmount": "1000000000",
        "outAmount": "142357100"
      },
      "percent": 100,
      "bps": 0,
      "usdValue": 142.35
    }
  ],
  "feeMint": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "feeBps": 2,
  "platformFee": {
    "amount": "8529",
    "feeBps": 2,
    "feeMint": "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
  },
  "signatureFeeLamports": 5000,
  "signatureFeePayer": null,
  "prioritizationFeeLamports": 50000,
  "prioritizationFeePayer": null,
  "rentFeeLamports": 2039280,
  "rentFeePayer": null,
  "router": "iris",             // which router won: iris | jupiterz | dflow | okx
  "transaction": "base64...",   // null if taker not set
  "lastValidBlockHeight": "123456789",
  "gasless": false,
  "requestId": "uuid-...",     // REQUIRED for /execute
  "totalTime": 150,
  "taker": "wallet...",
  "quoteId": "...",            // RFQ swaps only
  "maker": "...",              // RFQ swaps only
  "expireAt": "...",           // RFQ swaps only
  "errorCode": null,
  "errorMessage": null
}
```

### Error Handling

If `taker` is provided but `transaction` is empty string (`""`), check `errorCode` and `errorMessage`.

---

## 4. POST /execute — Managed Transaction Landing

### Request

```json
{
  "signedTransaction": "base64-encoded-signed-tx",  // required
  "requestId": "uuid-from-order-response",           // required
  "lastValidBlockHeight": "123456789"                 // optional
}
```

### Response (200)

```json
{
  "status": "Success",        // "Success" or "Failed"
  "signature": "5xK7z...",
  "slot": "123456789",
  "error": null,
  "code": 0,                  // 0 = success, see error codes below
  "totalInputAmount": "1000000000",
  "totalOutputAmount": "142357100",
  "inputAmountResult": "1000000000",
  "outputAmountResult": "142357100",
  "swapEvents": [
    {
      "inputMint": "So111...",
      "inputAmount": "1000000000",
      "outputMint": "EPjFW...",
      "outputAmount": "142357100"
    }
  ]
}
```

### Error Codes

| Code | Source | Meaning |
|------|--------|---------|
| 0 | — | Success |
| -1 | Execute | Missing cached order (requestId expired) |
| -2 | Execute | Invalid signed transaction |
| -3 | Execute | Invalid message bytes |
| -1000 | Aggregator | Failed to land |
| -1001 | Aggregator | Unknown error |
| -1002 | Aggregator | Invalid transaction |
| -1003 | Aggregator | Transaction not fully signed |
| -1004 | Aggregator | Invalid block height |
| -2000 | RFQ | Failed to land |
| -2001 | RFQ | Unknown error |
| -2002 | RFQ | Invalid payload |
| -2003 | RFQ | Quote expired |
| -2004 | RFQ | Swap rejected |

---

## 5. GET /build — Quote + Raw Instructions

### Required Parameters

| Param | Type | Description |
|-------|------|-------------|
| `inputMint` | string | Mint address of input token |
| `outputMint` | string | Mint address of output token |
| `amount` | string | Amount in smallest unit of input token |
| `taker` | string | Public key of the swapper (required) |

### Optional Parameters

| Param | Type | Default | Description |
|-------|------|---------|-------------|
| `slippageBps` | string | `50` | Fixed bps, or `"rtse"` for auto estimation |
| `mode` | enum | — | `"fast"` trades optimality for speed |
| `dexes` | string | — | Whitelist DEXes (mutually exclusive with excludeDexes) |
| `excludeDexes` | string | — | Blacklist DEXes |
| `platformFeeBps` | integer | 0 | Integrator fee (0–10000). Requires feeAccount |
| `feeAccount` | string | — | Token account for collecting fees |
| `maxAccounts` | integer | 64 | Max accounts in route (1–64) |
| `payer` | string | taker | Alternate fee payer |
| `wrapAndUnwrapSol` | boolean | true | Auto wrap/unwrap SOL |
| `destinationTokenAccount` | string | — | Custom output token account |
| `nativeDestinationAccount` | string | — | Native SOL destination |
| `blockhashSlotsToExpiry` | integer | 150 | Slots until blockhash expires (1–300) |
| `tipAmount` | string | — | SOL tip in lamports for /submit |
| `computeUnitPricePercentile` | string | — | `"medium"` (25th), `"high"` (50th), `"veryHigh"` (75th), or 0–10000 bps |

### Response (200)

```json
{
  "inputMint": "...",
  "outputMint": "...",
  "inAmount": "...",
  "outAmount": "...",
  "otherAmountThreshold": "...",
  "swapMode": "ExactIn",
  "slippageBps": 50,
  "routePlan": [...],
  "computeBudgetInstructions": [
    { "programId": "...", "accounts": [...], "data": "..." }
  ],
  "setupInstructions": [
    { "programId": "...", "accounts": [...], "data": "..." }
  ],
  "swapInstruction": {
    "programId": "...", "accounts": [...], "data": "..."
  },
  "cleanupInstruction": {
    "programId": "...", "accounts": [...], "data": "..."
  },
  "otherInstructions": [...],
  "tipInstruction": { ... },
  "addressesByLookupTableAddress": { ... },
  "blockhashWithMetadata": {
    "blockhash": [...],
    "lastValidBlockHeight": 123456
  }
}
```

**Build your transaction**: computeBudgetInstructions → setupInstructions → swapInstruction → cleanupInstruction → tipInstruction (if using /submit)

---

## 6. POST /submit — Transaction Landing Infrastructure

Base URL: `https://api.jup.ag/tx/v1`

### Request

```json
{
  "signedTransaction": "base64-encoded-signed-tx"
}
```

### Response (200)

```json
{
  "signature": "5xK7z..."
}
```

Use with `/build` transactions that include a `tipAmount`.

---

## 7. ROUTING

### Architecture

| Router | Description |
|--------|-------------|
| **Metis** (iris) | Jupiter's onchain routing engine. Multi-hop, multi-split across Solana DEXes |
| **JupiterZ** (jupiterz) | RFQ system — market makers compete for off-chain liquidity. Beats onchain by 5–20bps on major pairs |
| **Dflow** | Third-party decentralised order flow |
| **OKX** | Third-party OKX liquidity |

### Router Availability by Endpoint

| Endpoint | Routers Available |
|----------|-------------------|
| `/order` (no optional params) | ALL — Metis, JupiterZ, Dflow, OKX |
| `/order` (with optional params) | Depends on params (see matrix) |
| `/build` | Metis only |
| Legacy V1 (`/v6/quote` + `/v6/swap`) | Metis only |

### Routing Impact Matrix (`/order` optional params)

| Parameter | Metis | JupiterZ | Dflow | OKX |
|-----------|-------|----------|-------|-----|
| (no optional params) | ✅ | ✅ | ✅ | ✅ |
| `receiver` | ✅ | ❌ | ✅ | ✅ |
| `referralAccount` + `referralFee` | ✅ | ❌ | ✅ | ✅ |
| `payer` (integrator gasless) | ✅ | ❌ | ❌ | ❌ |
| `excludeRouters: jupiterz` | ✅ | ❌ | ✅ | ✅ |
| `slippageBps` (override) | ✅ | ❌ | ✅ | ✅ |

### Order Mode

Response includes `mode` field:
- `"ultra"` — No optional params used. All routers competed. Best price.
- `"manual"` — Optional params detected. Routing may be restricted.

---

## 8. FEES

### `/order` Platform Fee (automatic)

| Pair Type | Fee (bps) |
|-----------|-----------|
| Buying Jupiter tokens (SOL/Stable → JUP/JLP/jupSOL) | 0 |
| Pegged assets (LST-LST, Stable-Stable) | 0 |
| SOL-Stable | 2 |
| LST-Stable | 5 |
| Everything else | 10 |
| New tokens (within 24h of token age) | 50 |

### Fee Mint Priority

Jupiter collects fees in this priority order:
1. SOL
2. Stablecoins (USDC, USDT)
3. Liquid staked tokens (jupSOL)
4. Bluechips
5. Others

### `/build` Fees

No Jupiter swap fee. Only integrator fee via `platformFeeBps` + `feeAccount`.

### Response Fields

| Field | Description |
|-------|-------------|
| `feeBps` | Total fees (platform + other) in bps |
| `feeMint` | Token fees are collected in |
| `platformFee.amount` | Jupiter platform fee amount |
| `platformFee.feeBps` | Jupiter platform fee rate |
| `referralAccount` | Referral account used (if set) |

---

## 9. SLIPPAGE — RTSE (Real-Time Slippage Estimator)

### How RTSE Works

RTSE estimates optimal slippage at order time (not execution time). Uses:
- **Heuristics**: token categories, historical/real-time slippage data
- **Algorithms**: Exponential Moving Average (EMA) on slippage data
- **Monitoring**: real-time failure rates → reactively increases slippage

### `/order` vs `/build`

| | `/order` | `/build` |
|---|---|---|
| RTSE | Automatic (no param needed) | Opt-in: `slippageBps=rtse` |
| Default | RTSE | `slippageBps=50` (fixed 0.5%) |
| Override | Pass `slippageBps` number (restricts to Metis-only) | Pass number or `"rtse"` |

### When to Use RTSE vs Fixed

**RTSE (recommended)**: most swaps, unpredictable volatility, minimize failures
**Fixed**: memecoins (accept high slippage), user-facing slippage UI, deterministic testing

---

## 10. GASLESS SWAPS

### Automatic Gasless (`/order`)

Jupiter auto-covers all gas when:
- Taker has < 0.01 SOL
- Minimum trade ~$10
- No optional params used

Covers: signature fee, priority fee, ATA rent, other account rent.
Increases feeBps to compensate.

### JupiterZ Gasless

When RFQ market maker wins the quote, MM pays gas (signature + priority fee). Taker must have SOL for ATA rent.

### Integrator Payer (`payer` param)

Pass `payer` to cover all gas on behalf of user. Requires `referralAccount` + `referralFee`. Routes through Metis only.

---

## 11. COMPLETE ORDER + EXECUTE FLOW (Code)

```typescript
// Step 1: Get order (quote + assembled tx)
const orderRes = await fetch(
  `https://api.jup.ag/swap/v2/order?` + new URLSearchParams({
    inputMint: "So11111111111111111111111111111111111111112",
    outputMint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
    amount: "1000000000",  // 1 SOL in lamports
    taker: walletAddress,
  }),
  { headers: { "x-api-key": API_KEY } }
);
const order = await orderRes.json();

// Step 2: Sign the transaction
// Use PARTIAL signing — JupiterZ requires additional MM signature via /execute
const txBytes = Buffer.from(order.transaction, "base64");
const transaction = getTransactionDecoder().decode(txBytes);
const signed = await partiallySignTransaction([signer.keyPair], transaction);

// Step 3: Execute with managed landing
const execRes = await fetch("https://api.jup.ag/swap/v2/execute", {
  method: "POST",
  headers: {
    "Content-Type": "application/json",
    "x-api-key": API_KEY,
  },
  body: JSON.stringify({
    signedTransaction: Buffer.from(getTransactionEncoder().encode(signed)).toString("base64"),
    requestId: order.requestId,
  }),
});
const result = await execRes.json();
// result.status === "Success" | "Failed"
// result.signature → Solscan link
```

**CRITICAL**: Use `partiallySignTransaction`, NOT `signAndSendTransaction`. JupiterZ routes need an additional market maker signature added during `/execute`.

---

## 12. LEGACY V1 API (DEPRECATED BUT STILL USED)

Our current `/api/jupiter/quote` endpoint uses V1:
- Quote: `https://api.jup.ag/swap/v1/quote` (was `https://quote-api.jup.ag/v6/quote`)
- Swap: `https://api.jup.ag/swap/v1/swap` (was `https://quote-api.jup.ag/v6/swap`)

V1 = Metis only. No RFQ routing. Same engine, fewer routers.

**Migration path**: Move to `/order` + `/execute` for better pricing (RFQ market makers).

---

## 13. CRITICAL RULES FOR OUR CODEBASE

1. **Always pass `x-api-key` header** — all V2 endpoints require it
2. **Use `/order` for best price** — only fall back to `/build` for custom txns
3. **`priceImpact` (number) replaces `priceImpactPct` (string)** — latter is deprecated
4. **Partial signing required** — JupiterZ adds MM signature in `/execute`
5. **`requestId` is ephemeral** — fetch order + execute in quick succession
6. **RTSE handles slippage automatically on `/order`** — don't override unless user wants manual control
7. **Adding referral/receiver/payer disables JupiterZ** — accept routing tradeoff
8. **Amount is always in smallest unit** — lamports for SOL (× 10^9), micro-units for USDC (× 10^6)
