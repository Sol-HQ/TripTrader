import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/api-auth';
import { supabaseAdmin } from '@/lib/supabase-admin';

// GET  /api/settings/retention  → preview counts (auth'd — reads only)
// POST /api/settings/retention  → run purge_old_data() (auth'd)
//
// Both endpoints require the same auth header as other admin mutations.
// Destructive action (POST) is additionally gated by hold-to-confirm in the
// UI, but server-side we still require the shared admin token.

export async function GET(req: Request) {
  const authErr = requireAuth(req);
  if (authErr) return authErr;

  const { data, error } = await supabaseAdmin.rpc('retention_preview');
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ preview: data ?? [] });
}

export async function POST(req: Request) {
  const authErr = requireAuth(req);
  if (authErr) return authErr;

  const { data, error } = await supabaseAdmin.rpc('purge_old_data');
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const totalPurged = Array.isArray(data)
    ? data.reduce((sum: number, row: { rows_purged?: number }) => sum + (Number(row.rows_purged) || 0), 0)
    : 0;

  return NextResponse.json({ ok: true, purged: data ?? [], total: totalPurged });
}
