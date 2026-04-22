/**
 * wallet-manager.ts — Server-side only wallet management.
 *
 * SECURITY MODEL:
 *   - Private key loaded from env var, NEVER sent to client.
 *   - All signing happens server-side in API routes.
 *   - Funding wallet is just a watched address (read-only).
 *   - Cold wallet is just a destination address (send-only target).
 *   - Trading wallet Keypair is cached in memory (singleton).
 */

import { Keypair, Connection, PublicKey, LAMPORTS_PER_SOL, VersionedTransaction } from '@solana/web3.js';
import bs58 from 'bs58';
import type { WalletConfig } from '@/types/trading';
import { getTradingHostApiBase, isSigningCapableForUi } from './trading-host-proxy';

// ── RPC Connection (per-network singletons) ────────────────────

let _connectionDevnet: Connection | null = null;
let _connectionMainnet: Connection | null = null;

/**
 * RPC endpoint resolution — canonical names first, legacy fallbacks for backward compat.
 *
 * CANONICAL (set these on Vercel):
 *   HELIUS_DEVNET_RPC_URL              ← server-side devnet RPC
 *   HELIUS_MAINNET_RPC_URL             ← server-side mainnet RPC
 *   NEXT_PUBLIC_HELIUS_DEVNET_RPC_URL  ← browser-side devnet RPC (wallet adapter)
 *   NEXT_PUBLIC_HELIUS_MAINNET_RPC_URL ← browser-side mainnet RPC (wallet adapter)
 *
 * LEGACY ALIASES (accepted but please remove from Vercel after migration):
 *   HELIUS_RPC_URL           → treated as devnet server
 *   SOLANA_RPC_URL           → treated as devnet server
 *   NEXT_PUBLIC_HELIUS_RPC_URL → treated as devnet client
 *
 * UNRELATED (keep these):
 *   HELIUS_API_KEY     → Helius Sender + DAS authentication
 *   HELIUS_SENDER_URL  → Helius Sender transaction submission endpoint
 */
function resolveDevnetRpc(): string {
  return (
    process.env.HELIUS_DEVNET_RPC_URL ??
    process.env.HELIUS_RPC_URL ??
    process.env.SOLANA_RPC_URL ??
    process.env.NEXT_PUBLIC_HELIUS_DEVNET_RPC_URL ??
    'https://api.devnet.solana.com'
  );
}

function resolveMainnetRpc(): string {
  return (
    process.env.HELIUS_MAINNET_RPC_URL ??
    process.env.NEXT_PUBLIC_HELIUS_MAINNET_RPC_URL ??
    'https://api.mainnet-beta.solana.com'
  );
}

/** Default connection (uses canonical devnet RPC). */
export function getConnection(): Connection {
  return getConnectionForNetwork(
    (process.env.NEXT_PUBLIC_NETWORK_MODE as 'devnet' | 'mainnet') ?? 'devnet',
  );
}

/** Network-aware connection — returns the correct RPC for devnet or mainnet. */
export function getConnectionForNetwork(network: 'devnet' | 'mainnet'): Connection {
  if (network === 'mainnet') {
    if (!_connectionMainnet) {
      _connectionMainnet = new Connection(resolveMainnetRpc(), 'confirmed');
    }
    return _connectionMainnet;
  }
  // devnet
  if (!_connectionDevnet) {
    _connectionDevnet = new Connection(resolveDevnetRpc(), 'confirmed');
  }
  return _connectionDevnet;
}

// ── Trading Wallet (hot wallet — has private key) ───────────────

let _tradingKeypair: Keypair | null = null;

export function getTradingKeypair(): Keypair {
  if (!_tradingKeypair) {
    const pk = process.env.TRADING_WALLET_PRIVATE_KEY;
    if (!pk) {
      throw new Error(
        'TRADING_WALLET_PRIVATE_KEY not set in .env.local. ' +
        'Run: npx ts-node --esm scripts/generate-wallet.ts',
      );
    }
    try {
      const decoded = bs58.decode(pk.trim());
      _tradingKeypair = Keypair.fromSecretKey(decoded);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new Error(`TRADING_WALLET_PRIVATE_KEY is not valid base58: ${msg}`);
    }
  }
  return _tradingKeypair;
}

export function getTradingPublicKey(): string {
  return getTradingKeypair().publicKey.toBase58();
}

/**
 * Get trading wallet address even if the private key failed to decode.
 * Falls back to TRADING_WALLET_ADDRESS env var (read-only).
 */
export function getTradingAddress(): string | null {
  try {
    return getTradingPublicKey();
  } catch {
    // Fall back to address-only env var (like funding wallet does)
    return process.env.TRADING_WALLET_ADDRESS?.trim() || null;
  }
}

// ── Funding Wallet (has optional private key for deposits → trading) ──

let _fundingKeypair: Keypair | null = null;

export function getFundingKeypair(): Keypair | null {
  if (_fundingKeypair) return _fundingKeypair;
  const pk = process.env.FUNDING_WALLET_PRIVATE_KEY;
  if (!pk) return null;
  try {
    _fundingKeypair = Keypair.fromSecretKey(bs58.decode(pk.trim()));
    return _fundingKeypair;
  } catch {
    return null;
  }
}

export function getFundingAddress(): string | null {
  // Prefer deriving from private key, fall back to address-only env var
  const kp = getFundingKeypair();
  if (kp) return kp.publicKey.toBase58();
  return process.env.FUNDING_WALLET_ADDRESS || null;
}

export function getFundingPublicKey(): string | null {
  const kp = getFundingKeypair();
  return kp ? kp.publicKey.toBase58() : null;
}

// ── Cold Wallet / Treasury (destination only) ───────────────────

export function getColdWalletAddress(): string | null {
  return process.env.COLD_WALLET_ADDRESS || null;
}

// ── Balance Fetching ────────────────────────────────────────────

export interface WalletBalance {
  address: string;
  role: 'trading' | 'funding' | 'cold';
  solLamports: number;
  solBalance: number;
  tokens: TokenBalance[];
  totalTokenAccounts: number;
}

export interface TokenBalance {
  mint: string;
  amount: string;
  decimals: number;
  uiAmount: number;
}

export async function fetchWalletBalance(
  address: string,
  role: 'trading' | 'funding' | 'cold',
  network?: 'devnet' | 'mainnet',
): Promise<WalletBalance> {
  const conn = network ? getConnectionForNetwork(network) : getConnection();
  const pubkey = new PublicKey(address);

  // SOL balance
  const solLamports = await conn.getBalance(pubkey);

  // SPL token accounts
  const tokenAccounts = await conn.getParsedTokenAccountsByOwner(pubkey, {
    programId: new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'),
  });

  const tokens: TokenBalance[] = [];
  for (const acct of tokenAccounts.value) {
    const info = acct.account.data.parsed?.info;
    if (!info) continue;
    const uiAmount: number = info.tokenAmount?.uiAmount ?? 0;
    if (uiAmount > 0) {
      tokens.push({
        mint: info.mint,
        amount: info.tokenAmount?.amount ?? '0',
        decimals: info.tokenAmount?.decimals ?? 0,
        uiAmount,
      });
    }
  }

  return {
    address,
    role,
    solLamports,
    solBalance: solLamports / LAMPORTS_PER_SOL,
    tokens,
    totalTokenAccounts: tokens.length,
  };
}

/**
 * Fetch balances for all configured wallets.
 * Skips wallets that aren't configured.
 */
export async function fetchAllWalletBalances(network?: 'devnet' | 'mainnet'): Promise<WalletBalance[]> {
  const results: WalletBalance[] = [];
  const fetches: Promise<void>[] = [];

  // Trading wallet — try keypair first, fall back to address-only (read-only balance)
  let tradingAddr: string | null = null;
  try {
    tradingAddr = getTradingPublicKey();
  } catch {
    // Key decode failed — try address-only fallback
    tradingAddr = getTradingAddress();
  }
  if (tradingAddr) {
    fetches.push(
      fetchWalletBalance(tradingAddr, 'trading', network).then((b) => { results.push(b); }),
    );
  }

  // Funding wallet
  const fundingAddr = getFundingAddress();
  if (fundingAddr) {
    fetches.push(
      fetchWalletBalance(fundingAddr, 'funding', network).then((b) => { results.push(b); }),
    );
  }

  // Cold wallet
  const coldAddr = getColdWalletAddress();
  if (coldAddr) {
    fetches.push(
      fetchWalletBalance(coldAddr, 'cold', network).then((b) => { results.push(b); }),
    );
  }

  await Promise.allSettled(fetches);

  // Sort: funding → trading → cold
  const order = { funding: 0, trading: 1, cold: 2 };
  results.sort((a, b) => order[a.role] - order[b.role]);

  return results;
}

// ── Transaction Signing ─────────────────────────────────────────

/**
 * Sign a versioned transaction with the trading wallet keypair.
 * Used for Jupiter swap execution.
 */
export function signTransaction(tx: VersionedTransaction): VersionedTransaction {
  const keypair = getTradingKeypair();
  tx.sign([keypair]);
  return tx;
}

/**
 * Sign a base64-encoded versioned transaction without sending it.
 * Returns the signed transaction re-serialized as base64.
 * Used for Jupiter V2 /execute flow where Jupiter handles managed landing.
 *
 * @param serializedTx  Base64-encoded unsigned VersionedTransaction
 * @param walletRole    Which server wallet to sign with ('trading' or 'funding')
 */
export function signTransactionOnly(
  serializedTx: string,
  walletRole: 'trading' | 'funding' = 'trading',
): string {
  let keypair: Keypair;
  if (walletRole === 'funding') {
    const fkp = getFundingKeypair();
    if (!fkp) throw new Error('Funding wallet private key not configured');
    keypair = fkp;
  } else {
    keypair = getTradingKeypair();
  }

  const txBuffer = Buffer.from(serializedTx, 'base64');
  const tx = VersionedTransaction.deserialize(txBuffer);
  tx.sign([keypair]);
  return Buffer.from(tx.serialize()).toString('base64');
}

/**
 * Sign and send a versioned transaction via Helius Sender (staked connections).
 * Falls back to standard RPC sendTransaction when Helius is not configured.
 *
 * @param serializedTx          Base64-encoded VersionedTransaction
 * @param walletRole            Which server wallet to sign with ('trading' or 'funding')
 * @param lastValidBlockHeight  Optional block height from Jupiter /order for confirmation timeout
 * Returns the transaction signature.
 */
export async function signAndSendTransaction(
  serializedTx: string,
  walletRole: 'trading' | 'funding' = 'trading',
  lastValidBlockHeight?: number,
  network?: 'devnet' | 'mainnet',
): Promise<{ signature: string; slot: number }> {
  const conn = network ? getConnectionForNetwork(network) : getConnection();

  let keypair: Keypair;
  if (walletRole === 'funding') {
    const fkp = getFundingKeypair();
    if (!fkp) throw new Error('Funding wallet private key not configured');
    keypair = fkp;
  } else {
    keypair = getTradingKeypair();
  }

  // Deserialize the transaction from base64
  const txBuffer = Buffer.from(serializedTx, 'base64');
  const tx = VersionedTransaction.deserialize(txBuffer);

  // Sign with wallet keypair
  tx.sign([keypair]);

  const senderUrl = process.env.HELIUS_SENDER_URL;
  const apiKey = process.env.HELIUS_API_KEY;
  let signature: string;

  if (senderUrl && apiKey) {
    // ── Helius Sender (staked connections, faster landing) ──
    const rawTx = Buffer.from(tx.serialize()).toString('base64');
    const res = await fetch(`${senderUrl}?api-key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'sendTransaction',
        params: [
          rawTx,
          {
            encoding: 'base64',
            skipPreflight: true,   // Sender does its own preflight
            maxRetries: 0,         // Sender handles rebroadcast internally
          },
        ],
      }),
      signal: AbortSignal.timeout(10_000),
    });

    const json = await res.json() as { result?: string; error?: { message: string } };
    if (json.error) {
      throw new Error(`Helius Sender error: ${json.error.message}`);
    }
    signature = json.result!;
  } else {
    // ── Standard RPC fallback ──
    signature = await conn.sendTransaction(tx, {
      skipPreflight: false,
      maxRetries: 3,
    });
  }

  // Wait for confirmation — use Jupiter's lastValidBlockHeight when available
  // so the timeout matches the transaction's actual expiry, not a fresh blockhash
  let confirmBlockhash: string;
  let confirmBlockHeight: number;

  if (lastValidBlockHeight) {
    // Use the blockhash embedded in the transaction for confirmation timeout
    const latestBh = await conn.getLatestBlockhash();
    confirmBlockhash = latestBh.blockhash;
    confirmBlockHeight = lastValidBlockHeight;
  } else {
    const latestBh = await conn.getLatestBlockhash();
    confirmBlockhash = latestBh.blockhash;
    confirmBlockHeight = latestBh.lastValidBlockHeight;
  }

  const confirmation = await conn.confirmTransaction({
    signature,
    blockhash: confirmBlockhash,
    lastValidBlockHeight: confirmBlockHeight,
  });

  if (confirmation.value.err) {
    throw new Error(`Transaction failed: ${JSON.stringify(confirmation.value.err)}`);
  }

  return { signature, slot: confirmation.context.slot };
}

// ── Wallet Config Summary (safe for client) ─────────────────────

export function getWalletConfig(): WalletConfig {
  const signingHost = isSigningCapableForUi();
  const tradesProxiedToTradingHost = Boolean(
    (process.env.VERCEL || process.env.VERCEL_ENV) && getTradingHostApiBase(),
  );
  let tradingAddress: string | null = null;
  let tradingKeyConfigured = false;
  let tradingKeyError: string | undefined;
  let fundingKeyError: string | undefined;

  try {
    tradingAddress = getTradingPublicKey();
    tradingKeyConfigured = true;
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    console.warn('[wallet-manager] Trading key failed:', msg);
    if (process.env.TRADING_WALLET_PRIVATE_KEY) {
      tradingKeyError = 'Key is set but failed to decode — must be base58 64-byte secret key';
      console.warn('[wallet-manager]', tradingKeyError);
    } else {
      tradingKeyError = 'TRADING_WALLET_PRIVATE_KEY is not set';
      console.warn('[wallet-manager]', tradingKeyError);
    }
    // Try address-only fallback
    tradingAddress = getTradingAddress();
  }

  const fundingKp = getFundingKeypair();
  if (!fundingKp && process.env.FUNDING_WALLET_PRIVATE_KEY) {
    fundingKeyError = 'Key is set but failed to decode — must be base58 64-byte secret key';
    console.warn('[wallet-manager] FUNDING_WALLET_PRIVATE_KEY:', fundingKeyError);
  } else if (!fundingKp && !process.env.FUNDING_WALLET_PRIVATE_KEY) {
    // Not an error — funding can be address-only (watch mode)
  }

  return {
    tradingAddress,
    fundingAddress: getFundingAddress(),
    coldAddress: getColdWalletAddress(),
    tradingKeyConfigured,
    fundingKeyConfigured: !!fundingKp,
    signingHost,
    ...(tradesProxiedToTradingHost ? { tradesProxiedToTradingHost: true } : {}),
    ...(tradingKeyError ? { tradingKeyError } : {}),
    ...(fundingKeyError ? { fundingKeyError } : {}),
  };
}
