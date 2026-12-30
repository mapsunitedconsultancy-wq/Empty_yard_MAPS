import React from 'react';
import { NextResponse, type NextRequest } from 'next/server';
import { CONTINUITY_SHEETS } from '@/lib/domain/continuity';
import {
  BackupImportReportDocument,
  type BackupImportReportPdfData,
} from '@/lib/pdf/backup-import-report';
import { pdfResponse, requirePdfUser } from '@/lib/pdf/response';
import { loadDepotPrintHeaderForContinuity, UUID_RE } from '@/lib/server/continuity-helper';
import { getSupabaseServerClient } from '@/lib/supabase/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ batchId: string }> }
) {
  const auth = await requirePdfUser();
  if (auth instanceof NextResponse) return auth;

  const { batchId } = await context.params;
  if (!UUID_RE.test(batchId)) {
    return NextResponse.json({ error: 'Invalid batch ID' }, { status: 400 });
  }

  const supabase = await getSupabaseServerClient();
  const { data: batch, error } = await supabase
    .from('import_batches')
    .select('*')
    .eq('id', batchId)
    .maybeSingle();

  if (error || !batch) {
    return NextResponse.json({ error: 'Import batch not found' }, { status: 404 });
  }

  const depotId = String(batch.depot_id);
  const { header } = await loadDepotPrintHeaderForContinuity(supabase, depotId, auth.email);

  const [rowsRes, conflictsRes, profilesRes, packRes] = await Promise.all([
    supabase
      .from('import_rows')
      .select('id, sheet, row_no, status, error_message, data')
      .eq('batch_id', batchId)
      .order('sheet_order')
      .order('row_no'),
    supabase.from('import_conflicts').select('row_id, resolved_at').eq('depot_id', depotId),
    supabase.from('profiles').select('user_id, full_name').eq('depot_id', depotId),
    batch.pack_id
      ? supabase.from('continuity_packs').select('ranges').eq('id', batch.pack_id).maybeSingle()
      : Promise.resolve({ data: null }),
  ]);

  const rows = (rowsRes.data ?? []) as Array<{
    id: string;
    sheet: string;
    row_no: number;
    status: string;
    error_message: string | null;
    data: Record<string, unknown>;
  }>;
  const rowIdSet = new Set(rows.map((r) => r.id));
  const resolvedRowIds = new Set(
    (conflictsRes.data ?? [])
      .filter((c) => rowIdSet.has(String(c.row_id)) && c.resolved_at)
      .map((c) => String(c.row_id))
  );

  const profileMap = new Map<string, string>();
  for (const p of profilesRes.data ?? []) {
    profileMap.set(String(p.user_id), String(p.full_name ?? 'Operator'));
  }

  const sheetCounts = CONTINUITY_SHEETS.map((sheet) => {
    const sRows = rows.filter((r) => r.sheet === sheet);
    return {
      sheet,
      rowsIn: sRows.length,
      applied: sRows.filter((r) => r.status === 'applied').length,
      skipped: sRows.filter((r) => r.status === 'skipped').length,
      resolved: sRows.filter((r) => resolvedRowIds.has(r.id)).length,
      rejected: sRows.filter((r) => r.status === 'rejected' || r.status === 'error').length,
    };
  });

  const recon = (batch.reconciliation ?? {}) as Record<string, unknown>;
  const before = Number(recon.before ?? 0);
  const gateIns = Number(recon.gate_ins ?? 0);
  const gateOuts = Number(recon.gate_outs ?? 0);
  const after = Number(recon.after ?? 0);
  const expectedAfter = before + gateIns - gateOuts;
  const reconciled = recon.reconciled === undefined ? after === expectedAfter : Boolean(recon.reconciled);

  // Paper usage counts per doc type
  const packRanges = ((packRes.data as { ranges?: Record<string, { from: number; to: number }> } | null)?.ranges ?? {}) as Record<string, { from: number; to: number }>;
  const usedByType: Record<string, Set<string>> = {
    GP_IN: new Set(),
    GP_OUT: new Set(),
    EIR_IN: new Set(),
    EIR_OUT: new Set(),
    RCPT: new Set(),
  };
  for (const r of rows) {
    if (r.status !== 'applied') continue;
    if (r.sheet === 'Gate_In') {
      if (r.data?.gate_pass_no) usedByType.GP_IN!.add(String(r.data.gate_pass_no));
      if (r.data?.eir_no) usedByType.EIR_IN!.add(String(r.data.eir_no));
      if (r.data?.receipt_no) usedByType.RCPT!.add(String(r.data.receipt_no));
    } else if (r.sheet === 'Gate_Out') {
      if (r.data?.gate_pass_no) usedByType.GP_OUT!.add(String(r.data.gate_pass_no));
      if (r.data?.eir_no) usedByType.EIR_OUT!.add(String(r.data.eir_no));
      if (r.data?.receipt_no) usedByType.RCPT!.add(String(r.data.receipt_no));
    } else if (r.sheet === 'Cash_Receipts' && r.data?.receipt_no) {
      usedByType.RCPT!.add(String(r.data.receipt_no));
    }
  }

  const paperRanges = Object.entries(usedByType).map(([docType, set]) => {
    const rng = packRanges[docType];
    const total = rng ? Math.max(0, rng.to - rng.from + 1) : 100;
    return { docType, used: set.size, unused: Math.max(0, total - set.size) };
  });

  const pdfData: BackupImportReportPdfData = {
    header,
    batchId,
    fileName: String(batch.file_name ?? 'continuity.xlsx'),
    uploadedBy: profileMap.get(String(batch.uploaded_by ?? '')) ?? 'Supervisor',
    uploadedAt: String(batch.created_at ?? new Date().toISOString()),
    appliedBy: batch.applied_by ? profileMap.get(String(batch.applied_by)) ?? 'Supervisor' : null,
    appliedAt: (batch.applied_at as string | null) ?? null,
    status: String(batch.status ?? 'done'),
    sheetCounts,
    reconciliationRows: [
      {
        line: 'All Shipping Lines',
        sizeType: 'ALL',
        before,
        gateIns,
        gateOuts,
        after,
        expectedAfter,
      },
    ],
    rejectedRows: rows
      .filter((r) => r.status === 'rejected' || r.status === 'error')
      .map((r) => ({
        sheet: r.sheet,
        rowNo: r.row_no,
        containerNo: String(r.data?.container_no ?? ''),
        reason: String(r.error_message ?? 'Rejected'),
      })),
    paperRanges,
    reconciled,
  };

  const download = request.nextUrl.searchParams.get('download') === '1';
  return pdfResponse(
    React.createElement(BackupImportReportDocument, { data: pdfData }),
    `Backup-Import-Report-${batchId.slice(0, 8)}.pdf`,
    { download }
  );
}
