import crypto from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import { CONTINUITY_TEMPLATE_VERSION } from '@/lib/domain/continuity';
import { runSubmitCommand, UUID_RE } from '@/lib/server/continuity-helper';
import { parseContinuityWorkbookBuffer } from '@/lib/server/continuity-workbook';
import { getSupabaseServerClient } from '@/lib/supabase/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Accepts multipart upload of filled .xlsx continuity workbook:
 * 1) Computes SHA-256 and checks SAME_FILE duplicate
 * 2) Parses & cleans on server via ExcelJS (checks _meta template_version)
 * 3) Stores original .xlsx in private `imports` bucket at `{company_id}/{depot_id}/imports/{batch_id}.xlsx`
 * 4) Calls submit_command('import.create_batch')
 * 5) Runs real sub-transaction dry run (`run_import_dry_run`)
 */
export async function POST(request: NextRequest) {
  const supabase = await getSupabaseServerClient();
  const { data: userData, error: authErr } = await supabase.auth.getUser();
  if (authErr || !userData.user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: 'Expected multipart form-data with file and depotId' }, { status: 400 });
  }

  const depotId = String(form.get('depotId') ?? '').trim();
  const maintenanceWindowId = String(form.get('maintenanceWindowId') ?? '').trim() || null;
  const file = form.get('file');

  if (!UUID_RE.test(depotId)) {
    return NextResponse.json({ error: 'Valid depotId is required' }, { status: 400 });
  }
  if (!(file instanceof File)) {
    return NextResponse.json({ error: 'Please select an .xlsx backup workbook file' }, { status: 400 });
  }
  if (file.size === 0 || file.size > 20 * 1024 * 1024) {
    return NextResponse.json({ error: 'Workbook file must be between 1 byte and 20 MB' }, { status: 400 });
  }

  const { data: membership } = await supabase
    .from('memberships')
    .select('company_id, role')
    .eq('user_id', userData.user.id)
    .eq('depot_id', depotId)
    .eq('active', true)
    .maybeSingle();

  if (!membership) {
    return NextResponse.json({ error: 'You do not have access to this depot' }, { status: 403 });
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const fileSha256 = crypto.createHash('sha256').update(buffer).digest('hex');

  // Check duplicate upload before parsing/uploading
  const { data: existing } = await supabase
    .from('import_batches')
    .select('id, created_at, file_name, status, uploaded_by')
    .eq('depot_id', depotId)
    .eq('file_sha256', fileSha256)
    .limit(1)
    .maybeSingle();

  if (existing) {
    return NextResponse.json(
      {
        error: 'This file was already imported',
        code: 'SAME_FILE',
        existing_batch_id: existing.id,
        existing_created_at: existing.created_at,
        existing_file_name: existing.file_name,
      },
      { status: 409 }
    );
  }

  let parsed;
  try {
    parsed = await parseContinuityWorkbookBuffer(buffer, CONTINUITY_TEMPLATE_VERSION);
  } catch (err) {
    return NextResponse.json(
      {
        error: err instanceof Error ? err.message : 'Failed to read Excel workbook',
        code: 'INVALID_WORKBOOK',
      },
      { status: 400 }
    );
  }

  if (parsed.depotId && parsed.depotId !== depotId) {
    return NextResponse.json(
      {
        error: 'This workbook belongs to a different depot. Please select the matching depot first.',
        code: 'WRONG_DEPOT',
      },
      { status: 400 }
    );
  }

  const batchId = crypto.randomUUID();
  const companyId = String(membership.company_id);
  const storagePath = `${companyId}/${depotId}/imports/${batchId}.xlsx`;

  const { error: upErr } = await supabase.storage
    .from('imports')
    .upload(storagePath, buffer, {
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      upsert: false,
    });

  if (upErr) {
    return NextResponse.json(
      { error: `Failed to store uploaded workbook: ${upErr.message}` },
      { status: 500 }
    );
  }

  const createRes = await runSubmitCommand(supabase, {
    id: crypto.randomUUID(),
    type: 'import.create_batch',
    depot_id: depotId,
    payload: {
      batch_id: batchId,
      pack_id: parsed.packId && UUID_RE.test(parsed.packId) ? parsed.packId : null,
      maintenance_window_id:
        maintenanceWindowId && UUID_RE.test(maintenanceWindowId) ? maintenanceWindowId : null,
      file_name: file.name || 'continuity.xlsx',
      file_sha256: fileSha256,
      storage_path: storagePath,
      template_version: parsed.templateVersion,
      rows: parsed.rows,
    },
  });

  if (createRes.status !== 'applied') {
    const status = createRes.code === 'SAME_FILE' ? 409 : createRes.code === 'NOT_ALLOWED' ? 403 : 400;
    return NextResponse.json(
      {
        error: String(createRes.message ?? 'Could not create import batch'),
        code: createRes.code,
        existing_batch_id: (createRes.next as { existing_batch_id?: string } | undefined)?.existing_batch_id,
      },
      { status }
    );
  }

  // Trigger initial sub-transaction dry run immediately
  const { data: dryRunRes, error: dryErr } = await supabase.rpc('run_import_dry_run', {
    p_batch_id: batchId,
  });

  return NextResponse.json({
    status: 'applied',
    batch_id: batchId,
    pack_id: parsed.packId,
    row_count: parsed.rows.length,
    storage_path: storagePath,
    file_sha256: fileSha256,
    dry_run: dryErr ? { status: 'error', message: dryErr.message } : dryRunRes,
  });
}
