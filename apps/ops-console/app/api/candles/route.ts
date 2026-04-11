import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';

export async function GET(req: NextRequest) {
  const { searchParams } = req.nextUrl;
  const mint = searchParams.get('mint');
  const limit = Math.min(Number(searchParams.get('limit') ?? 500), 2000);

  if (!mint) return NextResponse.json({ error: 'mint required' }, { status: 400 });

  const { data, error } = await supabaseAdmin
    .from('candles_1s')
    .select('*')
    .eq('token_mint', mint)
    .gt('open', 0)
    .order('bucket_start', { ascending: true })
    .limit(limit);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data ?? []);
}
