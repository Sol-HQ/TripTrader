/**
 * /api/watchlist
 *
 * GET  — list all tokens in the watchlist (public within SitePin gate).
 * POST — add a new token by mint; resolves metadata via /api/tokens/resolve
 *        so the client just hands us a mint address and a tier.
 *
 * Mutations require auth. GET is unauthed for now (matches legacy call
 * sites in app/page.tsx) — callers inside the SitePin gate effectively
 * still can't reach it from outside the screen lock.
 */

import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { requireAuth } from '@/lib/api-auth';
import { PublicKey } from '@solana/web3.js';

export const runtime = 'nodejs';

const MINT_PATTERN = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const TIERS = ['A', 'B', 'C'] as const;
type Tier = (typeof TIERS)[number];

function isValidMint(mint: string): boolean {
  if (!MINT_PATTERN.test(mint)) return false;
  try {
    new PublicKey(mint);
    return true;
  } catch {
    return false;
  }
}

export async function GET() {
  const { data, error } = await supabaseAdmin
    .from('watchlists')
    .select('token_mint, symbol, token_tier, auto_trade_allowed')
    .order('created_at', { ascending: true });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data ?? []);
}

export async function POST(req: Request) {
  const authErr = requireAuth(req);
  if (authErr) return authErr;

  let body: {
    mint?: string;
    symbol?: string;
    tier?: string;
    auto_trade_allowed?: boolean;
  };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const mint = String(body?.mint ?? '').trim();
  if (!isValidMint(mint)) {
    return NextResponse.json(
      { error: 'Invalid mint address (must be base58, 32-44 chars)' },
      { status: 400 },
    );
  }

  const symbol = String(body?.symbol ?? '').trim();
  if (!symbol || symbol.length > 32) {
    return NextResponse.json(
      { error: 'symbol is required and must be \u226432 chars' },
      { status: 400 },
    );
  }

  const tierInput = String(body?.tier ?? 'C').toUpperCase();
  if (!TIERS.includes(tierInput as Tier)) {
    return NextResponse.json(
      { error: `tier must be one of ${TIERS.join(',')}` },
      { status: 400 },
    );
  }

  // Default auto_trade_allowed=false for Quick-Add — user must explicitly
  // enable in the rules panel. Keeps the risk surface tight.
  const autoTrade = body?.auto_trade_allowed === true;

  // Duplicate check — token_mint is unique, so a second insert would
  // 23505 error. Check first so we can return a friendlier 409.
  const existing = await supabaseAdmin
    .from('watchlists')
    .select('token_mint, symbol')
    .eq('token_mint', mint)
    .maybeSingle();
  if (existing.data) {
    return NextResponse.json(
      {
        error: 'Token already in watchlist',
        existing: existing.data,
      },
      { status: 409 },
    );
  }

  const { data, error } = await supabaseAdmin
    .from('watchlists')
    .insert({
      token_mint: mint,
      symbol,
      token_tier: tierInput,
      auto_trade_allowed: autoTrade,
    })
    .select('token_mint, symbol, token_tier, auto_trade_allowed')
    .single();

  if (error) {
    return NextResponse.json(
      { error: error.message ?? 'Insert failed' },
      { status: 500 },
    );
  }

  return NextResponse.json({ ok: true, item: data }, { status: 201 });
}
