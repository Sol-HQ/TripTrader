# PROPOSAL · Wallet Setup UI Panel

> **Status:** Design · not yet implemented
> **Owner:** Rail 0.B
> **Target surface:** Settings → Wallets · PIN-gated
> **Depends on:** TEO service restart primitive (Rail 0.C), shared env-writer module (also used by Model Picker)

---

## 1. Operator ask (verbatim intent)

> "The wallets should be, again, hardwired and on the machine. In other
> words, if I'm going to be adding or subtracting wallets, we need a
> clear, secure place to do so. And that would be on one of, obviously
> one of our main documents where we have all our keys, all our routes,
> anything that lines to and from and their sequences."

Translation:

- Wallet keys live on TEO, in `.env.local`. Not on the laptop. Not on Vercel.
- Adding, rotating, or removing a wallet must NOT require hand-editing `.env.local`.
- The place to do this is a **PIN-gated UI panel** on TEO itself.
- The panel is documented in [`docs/MASTER-CONFIG.md`](../MASTER-CONFIG.md) as the single entry point for all key changes.

---

## 2. Panel scope

The panel manages **four wallet slots**:

| Slot | Required fields | Optional |
|------|-----------------|----------|
| **Trading** | `TRADING_WALLET_PRIVATE_KEY` (base58), `TRADING_WALLET_ADDRESS` | — |
| **Funding** | `FUNDING_WALLET_PRIVATE_KEY` (base58), `FUNDING_WALLET_ADDRESS` | — |
| **Cold** | `COLD_WALLET_ADDRESS` only | — |
| **Backup / Rotation** | Staged key ready for promotion | Timestamp, notes |

It also exposes three adjacent-but-related controls because they cluster
in the operator's head with "wallet stuff":

- Change `SITE_PIN`
- Change `AGENT_GATEWAY_KEY`
- Change `SUPABASE_SERVICE_KEY`

Grouping them here means the operator never has to know which file to
edit for any secret. One panel, one mental model.

---

## 3. UI layout

```
┌─ SETTINGS › WALLETS & SECRETS ───────────────────────────────── PIN required ──┐
│                                                                                 │
│  TRADING WALLET                                              [ACTIVE]  [rotate] │
│  address  4sjd...pjsq           ░░░░░░░░░░░ 0.8421 SOL                          │
│  key      ••••••••••••A4B2      last set: 2026-04-01 · fingerprint cs7…         │
│  ─────────────────────────────────────────────────────────────────────────────  │
│  [ replace key ]   [ export address QR ]                                        │
│                                                                                 │
│  FUNDING WALLET                                                       [ACTIVE]  │
│  address  9kFm...n2UY           ░░░░░░░░░░░░░░░░░░░░░░░░░░░ 142.00 SOL          │
│  key      ••••••••••••R7qX      last set: 2026-03-28 · fingerprint 3ab…         │
│  [ replace key ]                                                                │
│                                                                                 │
│  COLD WALLET (address only — receive-only)                                      │
│  address  7hPe...dXr2            ░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░ 531.40 SOL       │
│  [ replace address ]                                                            │
│                                                                                 │
│  ─── OTHER SECRETS ─────────────────────────────────────────────────────────── │
│  SITE_PIN                ••••      last set 2026-04-15     [change]             │
│  AGENT_GATEWAY_KEY       ••••••••  last set 2026-04-12     [rotate]             │
│  SUPABASE_SERVICE_KEY    ••••••••  last set 2026-03-20     [rotate]             │
│                                                                                 │
└────────────────────────────────────────────────────────────────────────────────┘
```

### States per wallet

| State | Visual | Meaning |
|-------|--------|---------|
| **ACTIVE** | green pill | key loaded in server process · balances fetching |
| **STAGED** | amber pill | new key saved but old key still active (rotation window) |
| **MISSING** | red dotted | slot exists in config but no key set |
| **ERROR** | red solid | key loaded but recent signing attempt failed |

---

## 4. Flows

### 4.1 Replace trading wallet key (rotation)

```
Operator clicks [replace key] on Trading row
    │
    ▼
1. Modal opens, demands PIN re-entry (`SITE_PIN`)
2. Operator pastes new base58 key into masked textarea
3. Client calls POST /api/wallet/setup/stage
       { slot: "trading", key: "...", address_hint: "..." }
    │
    ▼
Server (on TEO):
    a. requireAuth() re-validates PIN
    b. derives pubkey from secret key
    c. verifies address_hint matches (prevents typo disasters)
    d. fetches balance + recent tx count for sanity
    e. writes to .env.local.staging (NOT .env.local yet)
    f. returns { ok, fingerprint, balance, tx_count }
    │
    ▼
UI shows "Stage confirmed → 0.42 SOL · 18 txs · fp cs7…"
    │
    ▼
Operator clicks [PROMOTE]
    │
    ▼
POST /api/wallet/setup/promote { slot: "trading" }
       a. atomic rename: .env.local → .env.local.prev ; .env.local.staging → .env.local
       b. graceful restart: nssm restart ops-console (~3s)
       c. health-check probe every 500ms for up to 15s
       d. on success: return { ok, restarted_at }
       e. on failure: roll back (.env.local.prev → .env.local) and report
    │
    ▼
UI reconnects · banner "Trading wallet rotated at 14:12:03. Previous key archived to .env.local.prev on TEO."
```

**Why staging?** Protects against fat-fingered keys. The new key is
balance-checked BEFORE it replaces the active one.

### 4.2 Remove a wallet slot

Removal = clear the key, keep the address for display, mark slot MISSING.
The hot path will refuse to sign on a MISSING slot. No rotation flow
needed — just `POST /api/wallet/setup/clear { slot }`.

### 4.3 Change SITE_PIN

Special: the new PIN must be re-entered twice, and the OLD PIN is still
required as `Authorization`. Writes both `SITE_PIN` and
`NEXT_PUBLIC_SITE_PIN` in one shot. Forces a full reload of all UI
sessions by bumping a `bot_settings.pin_epoch` counter.

### 4.4 Rotate AGENT_GATEWAY_KEY

Writes new value to **both** ops-console `.env.local` (the client half)
and `services/agent-gateway/.env` (the server half) atomically, then
restarts only the agent-gateway. Ops-console keeps serving.

---

## 5. Server-side pieces

### Routes

| Route | Method | Auth | Purpose |
|-------|--------|------|---------|
| `/api/wallet/setup` | GET | `requireAuth` | List slots: `{slot, state, address, fingerprint, last_set, balance}` |
| `/api/wallet/setup/stage` | POST | `requireAuth` + fresh PIN | Stage a new key for a slot |
| `/api/wallet/setup/promote` | POST | `requireAuth` + fresh PIN | Atomic promote + restart + health-check |
| `/api/wallet/setup/clear` | POST | `requireAuth` + fresh PIN | Clear a slot |
| `/api/wallet/setup/pin` | POST | `requireAuth` + OLD PIN | Change `SITE_PIN` |
| `/api/wallet/setup/gateway-key` | POST | `requireAuth` + fresh PIN | Rotate `AGENT_GATEWAY_KEY` |
| `/api/wallet/setup/service-key` | POST | `requireAuth` + fresh PIN | Rotate `SUPABASE_SERVICE_KEY` |

### Shared env writer module

`apps/ops-console/lib/env-writer.ts` (new). Used by this panel AND by
the Model Picker (Rail 0.D). Contract:

```ts
type EnvOp =
  | { op: "set"; key: string; value: string }
  | { op: "delete"; key: string }

async function applyEnvOps(
  file: string,       // absolute path
  ops: EnvOp[],
  opts?: { backup: boolean }
): Promise<{ ok: true } | { ok: false; error: string }>
```

- Line-oriented parse (preserves comments, whitespace, unrelated vars).
- Backup to `.env.local.prev` before write.
- Atomic write via `fs.rename`.
- Refuses to write to `.env` if the file path doesn't match a known
  allowlist (defense-in-depth against path injection).

### Restart module

`apps/ops-console/lib/service-restart.ts` (new). Contract:

```ts
type RestartTarget = "ops-console" | "agent-gateway"

async function restartService(target: RestartTarget): Promise<{
  ok: boolean
  restarted_at: string
  health: { healthy: boolean; latency_ms: number } | null
}>
```

- Shells out to `nssm restart <service-name>` on Windows.
- Polls health endpoint every 500ms up to 15s.
- Returns early on first healthy probe.
- On failure: attempts `nssm stop` + roll back env via backup file + `nssm start`.

---

## 6. Security

- **All mutations require PIN re-entry** (not just session-alive PIN). The modal demands the PIN even for logged-in users.
- **`assertCanSign()` is enforced** — these routes refuse to run on Vercel.
- **Keys never leave the server.** UI sees only `{fingerprint, last_4, balance}`, never the full key.
- **Fingerprint = first 8 chars of SHA-256 of the base58 key.** Lets the operator recognize "is this the same key I staged 2 minutes ago?" without exposing the secret.
- **Audit trail** — every slot change writes a row to `agent_context`:
  `{context_type: 'wallet_setup', data: {slot, action, fingerprint_before, fingerprint_after, operator_ip, at}}`.
- **Rate limit** — 5 staging attempts per minute per slot. Prevents brute-force if PIN is somehow exposed.
- **No key appears in any log line.** The writer module redacts values when logging ("SET GROQ_API_KEY=•••• (len=56)").

---

## 7. Key derivation & sanity checks

When a key is staged the server performs:

1. Base58 decode → must be 64 bytes → else reject.
2. `Keypair.fromSecretKey()` → must not throw → else reject.
3. Derive pubkey → compare to `address_hint` field → else reject with "typo?".
4. `connection.getBalance(pubkey)` on mainnet → display balance.
5. `connection.getSignaturesForAddress(pubkey, {limit: 5})` → display tx count as a sanity signal (is this a real, used wallet?).

All four must pass before the UI shows [PROMOTE].

---

## 8. Rollback

Every promote writes a backup:

```
apps/ops-console/.env.local.prev   ← previous .env.local
apps/ops-console/.env.local        ← new values
```

If the health-check fails after restart:
- Automatic: the restart module rolls back (`.env.local.prev → .env.local`, restart again, probe).
- Manual: operator can click **[restore previous]** on the panel (PIN-gated) to do the same dance.

Only one level of rollback is kept (the most recent prev). History lives
in `agent_context` via the audit trail.

---

## 9. Success criteria

The design is done when:
- [ ] Operator can rotate the trading key **without SSH / without editing .env.local by hand**.
- [ ] A bad key never reaches production — staging catches it.
- [ ] After a rotation, the signing routes work within **≤ 15 seconds**.
- [ ] Key material never appears in browser devtools / network tab / console logs.
- [ ] The panel is the **single** place documented in `MASTER-CONFIG.md` for secret changes.

---

## 10. Open questions (for operator)

1. **Multi-key rotation at once.** Rotate both trading + funding in one transaction, or one at a time? Recommendation: **one at a time** — simpler rollback.
2. **Key export.** Should the panel ever allow exporting a saved key (for backup)? Recommendation: **no** — export-to-vault is the operator's responsibility, and adding an export path creates a massive exfil surface.
3. **QR for address-only export.** Useful for funding from a phone wallet. Recommendation: **yes**, one-click QR of the *address* (not the key) per slot.
4. **Pre-flight simulation.** Before promoting, should we submit a 0-lamport self-transfer as a dry-run signing check? Recommendation: **yes** — catches key-mismatch in a couple of seconds, costs nothing meaningful.

---

## Change log

| Date | What |
|------|------|
| 2026-04-21 | Initial proposal · Rail 0.B design |
