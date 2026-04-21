/**
 * DELETE /api/watchlist/[mint]
 *
 * Removes a token from the watchlist. Deliberately refuses to delete SOL
 * (the default anchor token the rest of the UI assumes exists).
 *
 * Requires auth. Idempotent — returns 200 with deleted=false when the
 * mint wasn't present, and 200 with deleted=true on a real delete.
 */

import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { requireAuth } from '@/lib/api-auth';
import { SOL_MINT } from '@/lib/tokens';

export const runtime = 'nodejs';

export async function DELETE(
  req: Request,
  ctx: { params: Promise<{ mint: string }> },
) {
  const authErr = requireAuth(req);
  if (authErr) return authErr;

  const { mint } = await ctx.params;
  if (!mint) {
    return NextResponse.json({ error: 'mint is required' }, { status: 400 });
  }
  if (mint === SOL_MINT) {
    return NextResponse.json(
      { error: 'SOL cannot be removed from the watchlist' },
      { status: 400 },
    );
  }

  const { data, error } = await supabaseAdmin
    .from('watchlists')
    .delete()
    .eq('token_mint', mint)
    .select('token_mint')
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ ok: true, deleted: !!data, mint });
}
