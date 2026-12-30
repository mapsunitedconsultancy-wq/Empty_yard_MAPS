import { NextResponse, type NextRequest } from 'next/server';
import { UUID_RE } from '@/lib/server/continuity-helper';
import { getSupabaseServerClient } from '@/lib/supabase/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  const supabase = await getSupabaseServerClient();
  const { data: userData, error: authErr } = await supabase.auth.getUser();
  if (authErr || !userData.user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  let body: { batchId?: string } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const batchId = String(body.batchId ?? '').trim();
  if (!UUID_RE.test(batchId)) {
    return NextResponse.json({ error: 'Valid batchId is required' }, { status: 400 });
  }

  const { data, error } = await supabase.rpc('run_import_dry_run', {
    p_batch_id: batchId,
  });

  if (error) {
    return NextResponse.json({ error: error.message, code: 'DRY_RUN_ERROR' }, { status: 500 });
  }

  const res = (data ?? {}) as Record<string, unknown>;
  if (res.status === 'rejected') {
    const status = res.code === 'NOT_ALLOWED' ? 403 : 400;
    return NextResponse.json({ error: String(res.message ?? 'Dry run refused'), ...res }, { status });
  }

  return NextResponse.json(res);
}
