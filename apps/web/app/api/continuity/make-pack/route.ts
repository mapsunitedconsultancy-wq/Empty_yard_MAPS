import crypto from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import type { BackupRangesMap } from '@/lib/domain/continuity';
import { buildPackArtifacts, runSubmitCommand, UUID_RE } from '@/lib/server/continuity-helper';
import { getSupabaseServerClient } from '@/lib/supabase/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Creates a continuity pack (allocates BKP number blocks, builds Excel + blank paper PDF ZIP,
 * stores in private `documents` bucket at `{company_id}/{depot_id}/continuity/{pack_id}.zip`).
 * Strictly cookie-authenticated + RLS-scoped (ZERO service role key).
 */
export async function POST(request: NextRequest) {
  const supabase = await getSupabaseServerClient();
  const { data: userData, error: authErr } = await supabase.auth.getUser();
  if (authErr || !userData.user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  let body: { depotId?: string; maintenanceWindowId?: string | null; maxFormsPerType?: number } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const depotId = String(body.depotId ?? '').trim();
  if (!UUID_RE.test(depotId)) {
    return NextResponse.json({ error: 'Valid depotId is required' }, { status: 400 });
  }

  const packId = crypto.randomUUID();
  const makeRes = await runSubmitCommand(supabase, {
    id: crypto.randomUUID(),
    type: 'continuity.make_pack',
    depot_id: depotId,
    payload: {
      pack_id: packId,
      maintenance_window_id:
        body.maintenanceWindowId && UUID_RE.test(body.maintenanceWindowId)
          ? body.maintenanceWindowId
          : null,
    },
  });

  if (makeRes.status !== 'applied') {
    const status = makeRes.code === 'NOT_ALLOWED' ? 403 : 400;
    return NextResponse.json(
      { error: String(makeRes.message ?? 'Could not create continuity pack'), code: makeRes.code },
      { status }
    );
  }

  const ranges = (makeRes.ranges ?? {}) as BackupRangesMap;
  const madeAtIso = new Date().toISOString();

  try {
    const artifacts = await buildPackArtifacts(supabase, {
      packId,
      depotId,
      userEmail: userData.user.email ?? userData.user.id.slice(0, 8),
      madeAtIso,
      ranges,
      maxFormsPerType: body.maxFormsPerType ?? 100,
    });

    const storagePath = `${artifacts.companyId}/${depotId}/continuity/${packId}.zip`;
    const { error: upErr } = await supabase.storage
      .from('documents')
      .upload(storagePath, artifacts.zipBuffer, {
        contentType: 'application/zip',
        upsert: true,
      });

    if (upErr) {
      return NextResponse.json(
        {
          error: `Pack number blocks were allocated, but uploading ZIP failed: ${upErr.message}`,
          pack_id: packId,
        },
        { status: 500 }
      );
    }

    const attachRes = await runSubmitCommand(supabase, {
      id: crypto.randomUUID(),
      type: 'continuity.attach_file',
      depot_id: depotId,
      payload: {
        pack_id: packId,
        file_path: storagePath,
        sha256: artifacts.sha256,
      },
    });

    if (attachRes.status !== 'applied') {
      return NextResponse.json(
        { error: String(attachRes.message ?? 'Failed to attach pack ZIP metadata'), pack_id: packId },
        { status: 500 }
      );
    }

    return NextResponse.json({
      status: 'applied',
      pack_id: packId,
      file_path: storagePath,
      sha256: artifacts.sha256,
      size_bytes: artifacts.zipBuffer.byteLength,
      ranges,
    });
  } catch (err) {
    console.error('[api/continuity/make-pack] Error:', err);
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : 'Failed to build continuity pack archive',
        pack_id: packId,
      },
      { status: 500 }
    );
  }
}
