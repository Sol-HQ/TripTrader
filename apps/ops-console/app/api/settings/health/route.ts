import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/api-auth';
import { supabaseAdmin } from '@/lib/supabase-admin';

// GET /api/settings/health  →  { last_execution_attempt_at, last_incident_at,
//                                last_position_update_at, last_agent_write_at,
//                                last_purge_at, open_positions_count,
//                                seconds_since_last_write }
//
// Replaces the previous user-facing "Log Level" concept with a concrete
// "is data actually cycling?" signal. UI renders ACTIVE / STALE / DEAD
// based on seconds_since_last_write, and shows per-table relative times.

export async function GET(req: Request) {
  const authErr = requireAuth(req);
  if (authErr) return authErr;

  const { data, error } = await supabaseAdmin.rpc('data_pipeline_health');
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // RPC returns a set — we want the single row it produced
  const row = Array.isArray(data) && data.length > 0 ? data[0] : null;
  return NextResponse.json({ health: row });
}
