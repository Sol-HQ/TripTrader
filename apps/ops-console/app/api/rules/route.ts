import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase-admin';
import { requireAuth } from '@/lib/api-auth';

/**
 * GET /api/rules — List all rules (optionally filter by enabled=true)
 * POST /api/rules — Create a new rule
 * PATCH /api/rules — Update a rule by id
 * DELETE /api/rules?id=X — Delete a rule by id
 */

export async function GET(req: NextRequest) {
  const authError = requireAuth(req);
  if (authError) return authError;

  const enabledOnly = req.nextUrl.searchParams.get('enabled');

  let query = supabaseAdmin.from('strategy_rules').select('*').order('created_at', { ascending: false });
  if (enabledOnly === 'true') {
    query = query.eq('enabled', true);
  }

  const { data, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data ?? []);
}

export async function POST(req: NextRequest) {
  const authError = requireAuth(req);
  if (authError) return authError;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const {
    token_mint,
    mode = 'alert',
    trigger_type,
    threshold,
    action_type = 'notify',
    action_payload,
    cooldown_ms = 0,
    max_notional_usd,
    enabled = true,
  } = body as {
    token_mint?: string;
    mode?: string;
    trigger_type?: string;
    threshold?: string;
    action_type?: string;
    action_payload?: Record<string, unknown>;
    cooldown_ms?: number;
    max_notional_usd?: number;
    enabled?: boolean;
  };

  if (!token_mint || !trigger_type || !threshold) {
    return NextResponse.json(
      { error: 'Required: token_mint, trigger_type, threshold' },
      { status: 400 },
    );
  }

  const validModes = ['observe', 'alert', 'autopilot'];
  if (!validModes.includes(mode)) {
    return NextResponse.json({ error: `mode must be one of: ${validModes.join(', ')}` }, { status: 400 });
  }

  const validTriggers = [
    'price_above',
    'price_below',
    'price_drop_pct',
    'price_rise_pct',
    'volume_surge',
  ];
  if (!validTriggers.includes(trigger_type)) {
    return NextResponse.json(
      { error: `trigger_type must be one of: ${validTriggers.join(', ')}` },
      { status: 400 },
    );
  }

  const { data, error } = await supabaseAdmin
    .from('strategy_rules')
    .insert({
      token_mint,
      mode,
      trigger_type,
      threshold: String(threshold),
      action_type,
      action_payload: action_payload ?? null,
      cooldown_ms: Math.max(0, Number(cooldown_ms) || 0),
      max_notional_usd: max_notional_usd ?? null,
      persistence_ms: 0,
      enabled,
    })
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const authError = requireAuth(req);
  if (authError) return authError;

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  const { id, ...updates } = body;
  if (!id || typeof id !== 'string') {
    return NextResponse.json({ error: 'id required' }, { status: 400 });
  }

  const allowedKeys = [
    'mode', 'trigger_type', 'threshold',
    'action_type', 'action_payload',
    'cooldown_ms', 'max_notional_usd', 'enabled',
  ];
  const safeUpdates: Record<string, unknown> = {};
  for (const key of allowedKeys) {
    if (key in updates) {
      safeUpdates[key] = updates[key];
    }
  }

  if (Object.keys(safeUpdates).length === 0) {
    return NextResponse.json({ error: 'No valid fields to update' }, { status: 400 });
  }

  const { data, error } = await supabaseAdmin
    .from('strategy_rules')
    .update(safeUpdates)
    .eq('id', id)
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data);
}

export async function DELETE(req: NextRequest) {
  const authError = requireAuth(req);
  if (authError) return authError;

  const id = req.nextUrl.searchParams.get('id');
  if (!id) {
    return NextResponse.json({ error: 'id required' }, { status: 400 });
  }

  const { error } = await supabaseAdmin
    .from('strategy_rules')
    .delete()
    .eq('id', id);

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ deleted: id });
}
