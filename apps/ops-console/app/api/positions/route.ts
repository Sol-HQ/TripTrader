import { NextResponse } from 'next/server';
import { requireAuth } from '@/lib/api-auth';
import { supabaseAdmin } from '@/lib/supabase-admin';

export async function GET(req: Request) {
  const authErr = requireAuth(req);
  if (authErr) return authErr;

  try {
    const { data, error } = await supabaseAdmin
      .from('positions')
      .select('*')
      .order('opened_at', { ascending: false })
      .limit(50);

    if (error) {
      // Table may not exist yet — return empty array instead of 500
      if (error.code === '42P01' || error.message?.includes('does not exist')) {
        return NextResponse.json([]);
      }
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
    return NextResponse.json(data ?? []);
  } catch {
    return NextResponse.json([]);
  }
}
