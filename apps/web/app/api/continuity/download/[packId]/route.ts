import crypto from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import type { BackupRangesMap } from '@/lib/domain/continuity';
import { buildPackArtifacts, runSubmitCommand, UUID_RE } from '@/lib/server/continuity-helper';
import { getSupabaseServerClient } from '@/lib/supabase/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ packId: string }> }
) {
  const supabase = await getSupabaseServerClient();
  const { data: userData, error: authErr } = await supabase.auth.getUser();
  if (authErr || !userData.user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  const { packId } = await context.params;
  if (!UUID_RE.test(packId)) {
    return NextResponse.json({ error: 'Invalid pack ID' }, { status: 400 });
  }

  const { data: pack, error } = await supabase
    .from('continuity_packs')
    .select('id, company_id, depot_id, made_at, file_path, ranges, depot:depots(code)')
    .eq('id', packId)
    .maybeSingle();

  if (error || !pack) {
    return NextResponse.json({ error: 'Continuity pack not found' }, { status: 404 });
  }

  const depotId = String(pack.depot_id);
  const depotObj = (Array.isArray(pack.depot) ? pack.depot[0] : pack.depot) as { code?: string } | null;
  const safeCode = String(depotObj?.code ?? 'DEP').replace(/[^A-Za-z0-9_-]/g, '_');
  const datePart = String(pack.made_at ?? new Date().toISOString()).slice(0, 10);
  const filename = `EmptyYard-Backup-Pack-${safeCode}-${datePart}.zip`;

  // Record who downloaded & when (best-effort audit via submit_command)
  await runSubmitCommand(supabase, {
    id: crypto.randomUUID(),
    type: 'continuity.record_download',
    depot_id: depotId,
    payload: { pack_id: packId },
  });

  if (pack.file_path) {
    const { data: blob, error: dlErr } = await supabase.storage
      .from('documents')
      .download(String(pack.file_path));
    if (!dlErr && blob) {
      const buf = Buffer.from(await blob.arrayBuffer());
      return new NextResponse(new Uint8Array(buf), {
        status: 200,
        headers: {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="${filename}"`,
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
  }

  // Regenerate deterministically if stored ZIP is missing
  try {
    const artifacts = await buildPackArtifacts(supabase, {
      packId,
      depotId,
      userEmail: userData.user.email ?? userData.user.id.slice(0, 8),
      madeAtIso: String(pack.made_at ?? new Date().toISOString()),
      ranges: (pack.ranges ?? {}) as BackupRangesMap,
    });
    return new NextResponse(new Uint8Array(artifacts.zipBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    console.error('[api/continuity/download] Regenerate failed:', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Could not download continuity pack' },
      { status: 500 }
    );
  }
}
