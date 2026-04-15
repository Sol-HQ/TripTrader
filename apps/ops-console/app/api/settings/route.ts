import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/api-auth';
import { supabaseAdmin } from '@/lib/supabase-admin';

export async function GET() {
  const { data, error } = await supabaseAdmin.from('bot_settings').select('key, value');
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const settings: Record<string, unknown> = {};
  for (const row of data ?? []) {
    settings[row.key] = row.value;
  }
  return NextResponse.json(settings);
}

export async function PATCH(req: Request) {
  const authErr = requireAuth(req);
  if (authErr) return authErr;

  const body = await req.json();
  const { key, value } = body;
  if (!key) return NextResponse.json({ error: 'key required' }, { status: 400 });

  const { error } = await supabaseAdmin
    .from('bot_settings')
    .upsert(
      { key, value: JSON.stringify(value), updated_at: new Date().toISOString() },
      { onConflict: 'key' },
    );

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
