/**
 * POST /api/tokens/resolve
 * Body: { mint: string }
 *
 * Resolves a Solana SPL mint address into usable token metadata
 * (symbol, name, decimals) using a layered fallback chain:
 *
 *   1. Jupiter token list (tokens.jup.ag) — authoritative for decimals,
 *      covers every tradable SPL token on Solana.
 *   2. DexScreener — carries symbol on the baseToken of any pair;
 *      good fallback for memecoins not yet indexed by Jupiter.
 *   3. On-chain SPL Mint account — last resort for decimals only
 *      (symbol/name unavailable without Metaplex metadata parsing).
 *
 * Returns a normalized shape so the UI never has to branch on source:
 *   { ok: true, mint, symbol, name, decimals, logoURI?, source, pairCount? }
 *   { ok: false, error, detail? }
 *
 * Server-side cache is 5 minutes — keeps Quick-Add responsive for
 * repeated paste/preview cycles without hammering upstreams.
 */

import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/api-auth';
import { getConnectionForNetwork } from '@/lib/wallet-manager';
import { PublicKey } from '@solana/web3.js';
import { jupiterAuthHeaders } from '@/lib/jupiter/keys';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface ResolvedToken {
  mint: string;
  symbol: string;
  name: string;
  decimals: number;
  logoURI?: string;
  source: 'jupiter' | 'dexscreener' | 'onchain';
  pairCount?: number;
}

const CACHE_MS = 5 * 60_000;
const cache = new Map<string, { ts: number; body: ResolvedToken }>();

// Base58 public keys are 32–44 chars (typically 43–44 for 32-byte keys).
const MINT_PATTERN = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function isValidMint(mint: string): boolean {
  if (!MINT_PATTERN.test(mint)) return false;
  try {
    new PublicKey(mint);
    return true;
  } catch {
    return false;
  }
}

async function fromJupiter(mint: string): Promise<ResolvedToken | null> {
  // Prefer Jupiter's lite-api v2 search endpoint (active API). The older
  // tokens.jup.ag/token/<mint> route is deprecated and often 404s.
  //
  // This is DATA — resolves metadata only, no transaction side effects —
  // so the key resolver prefers KNIGHT2 (data-only) and falls back to
  // KNIGHT1 if KNIGHT2 isn't set. If no key is configured the call goes
  // keyless, which lite-api permits at a reduced rate.
  try {
    const res = await fetch(
      `https://lite-api.jup.ag/tokens/v2/search?query=${encodeURIComponent(mint)}`,
      {
        signal: AbortSignal.timeout(4_000),
        headers: {
          accept: 'application/json',
          ...jupiterAuthHeaders({ purpose: 'data' }),
        },
      },
    );
    if (!res.ok) return null;
    const arr = (await res.json()) as Array<{
      id?: string;
      symbol?: string;
      name?: string;
      decimals?: number;
      icon?: string;
    }>;
    if (!Array.isArray(arr) || arr.length === 0) return null;
    const hit = arr.find((t) => t.id === mint) ?? arr[0];
    if (!hit?.id || typeof hit.decimals !== 'number') return null;
    return {
      mint: hit.id,
      symbol: hit.symbol ?? shortMintFallback(mint),
      name: hit.name ?? hit.symbol ?? shortMintFallback(mint),
      decimals: hit.decimals,
      logoURI: hit.icon,
      source: 'jupiter',
    };
  } catch {
    return null;
  }
}

async function fromDexScreener(mint: string): Promise<ResolvedToken | null> {
  try {
    const res = await fetch(
      `https://api.dexscreener.com/latest/dex/tokens/${encodeURIComponent(mint)}`,
      { signal: AbortSignal.timeout(4_000), headers: { accept: 'application/json' } },
    );
    if (!res.ok) return null;
    const j = (await res.json()) as {
      pairs?: Array<{
        chainId?: string;
        baseToken?: { address?: string; name?: string; symbol?: string };
        liquidity?: { usd?: number };
      }> | null;
    };
    const solPairs = (j.pairs ?? []).filter(
      (p) => p.chainId === 'solana' && p.baseToken?.address === mint,
    );
    if (solPairs.length === 0) return null;
    const best = solPairs.reduce((a, b) =>
      (b.liquidity?.usd ?? 0) > (a.liquidity?.usd ?? 0) ? b : a,
    );
    const bt = best.baseToken!;
    return {
      mint,
      symbol: bt.symbol ?? shortMintFallback(mint),
      name: bt.name ?? bt.symbol ?? shortMintFallback(mint),
      // Decimals cannot be retrieved from DexScreener reliably; caller
      // can optionally follow up with the on-chain path. We default to -1
      // so the UI displays a clear "unknown — confirm on-chain" warning.
      decimals: -1,
      source: 'dexscreener',
      pairCount: solPairs.length,
    };
  } catch {
    return null;
  }
}

async function fromOnChain(mint: string): Promise<ResolvedToken | null> {
  try {
    // Always use mainnet for mint resolution. SPL mints are network-specific
    // and the tokens operators want to add are virtually always mainnet;
    // devnet-only mints are a rare testing edge case we can revisit if needed.
    const conn = getConnectionForNetwork('mainnet');
    const info = await conn.getParsedAccountInfo(new PublicKey(mint));
    const data: unknown = info.value?.data;
    if (
      data &&
      typeof data === 'object' &&
      'parsed' in data &&
      (data as { parsed?: { info?: { decimals?: number } } }).parsed?.info?.decimals != null
    ) {
      const decimals = (data as { parsed: { info: { decimals: number } } }).parsed.info.decimals;
      return {
        mint,
        symbol: shortMintFallback(mint),
        name: shortMintFallback(mint),
        decimals,
        source: 'onchain',
      };
    }
    return null;
  } catch {
    return null;
  }
}

function shortMintFallback(mint: string): string {
  return `${mint.slice(0, 4)}…${mint.slice(-4)}`;
}

export async function POST(req: Request) {
  const authErr = requireAuth(req);
  if (authErr) return authErr;

  let body: { mint?: string };
  try {
    body = (await req.json()) as { mint?: string };
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON body' }, { status: 400 });
  }

  const mint = String(body?.mint ?? '').trim();
  if (!isValidMint(mint)) {
    return NextResponse.json(
      { ok: false, error: 'Invalid mint address (must be base58, 32-44 chars)' },
      { status: 400 },
    );
  }

  const now = Date.now();
  const cached = cache.get(mint);
  if (cached && now - cached.ts < CACHE_MS) {
    return NextResponse.json({ ok: true, cached: true, ...cached.body });
  }

  // Jupiter first (fastest + has decimals). Fall back to DexScreener (may
  // lack decimals). If decimals still unknown, resolve on-chain.
  let resolved = await fromJupiter(mint);
  if (!resolved) resolved = await fromDexScreener(mint);
  if (resolved && resolved.decimals < 0) {
    const onChain = await fromOnChain(mint);
    if (onChain) resolved.decimals = onChain.decimals;
  }
  if (!resolved) resolved = await fromOnChain(mint);

  if (!resolved) {
    return NextResponse.json(
      {
        ok: false,
        error: 'Token not found on Jupiter, DexScreener, or Solana RPC',
        mint,
      },
      { status: 404 },
    );
  }

  cache.set(mint, { ts: now, body: resolved });
  return NextResponse.json({ ok: true, cached: false, ...resolved });
}
