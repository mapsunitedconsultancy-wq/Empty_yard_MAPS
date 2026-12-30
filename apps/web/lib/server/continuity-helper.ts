import crypto from 'node:crypto';
import React from 'react';
import { renderToBuffer, type DocumentProps } from '@react-pdf/renderer';
import { formatBackupNumber, type BackupRangesMap } from '@/lib/domain/continuity';
import { formatIstDateTime } from '@/lib/domain/dates';
import { BackupFormsDocument, type FreeSlotBlockPage } from '@/lib/pdf/backup-forms';
import type { DepotPrintHeader } from '@/lib/pdf/types';
import { buildContinuityWorkbookBuffer, type ContinuityPackLists, type ContinuityStockRow } from './continuity-workbook';
import { buildZipBuffer } from './zip';
import type { SupabaseClient } from '@supabase/supabase-js';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function loadDepotPrintHeaderForContinuity(
  supabase: SupabaseClient,
  depotId: string,
  userEmail: string
): Promise<{ header: DepotPrintHeader; companyId: string; depotName: string; depotCode: string; supportPhone: string | null }> {
  const { data: depot, error } = await supabase
    .from('depots')
    .select('id, company_id, code, name, address, gstin, state_code, published_app_url, settings')
    .eq('id', depotId)
    .single();
  if (error || !depot) {
    throw new Error(`Depot not found or unauthorized${error?.message ? `: ${error.message}` : ''}`);
  }
  const { data: company } = await supabase
    .from('companies')
    .select('legal_name, gstin, pan, state_code, is_demo')
    .eq('id', depot.company_id as string)
    .single();
  const settings = (depot.settings ?? {}) as Record<string, unknown>;
  const supportPhone = typeof settings.phone === 'string' ? settings.phone : null;
  const header: DepotPrintHeader = {
    companyName: (company?.legal_name as string | undefined) ?? 'MAPS Empty Yard Pro',
    depotName: String(depot.name ?? 'Depot'),
    depotCode: String(depot.code ?? 'DEP'),
    address: String(depot.address ?? ''),
    phone: supportPhone,
    email: typeof settings.email === 'string' ? settings.email : null,
    gstin: (depot.gstin as string | null) ?? (company?.gstin as string | null) ?? null,
    pan: (company?.pan as string | null) ?? null,
    stateCode: String(depot.state_code ?? company?.state_code ?? '24'),
    isDemo: Boolean(company?.is_demo),
    publishedAppUrl: (depot.published_app_url as string | null) ?? null,
    gatePassCopies: settings.gate_pass_copies === 'two_per_a4' ? 'two_per_a4' : 'driver_only',
    generatedBy: userEmail || 'Operator',
    generatedAtIso: new Date().toISOString(),
  };
  return {
    header,
    companyId: String(depot.company_id),
    depotName: header.depotName,
    depotCode: header.depotCode,
    supportPhone,
  };
}

export async function buildPackArtifacts(
  supabase: SupabaseClient,
  params: {
    packId: string;
    depotId: string;
    userEmail: string;
    madeAtIso: string;
    ranges: BackupRangesMap;
    maxFormsPerType?: number;
  }
): Promise<{ zipBuffer: Buffer; sha256: string; excelFilename: string; companyId: string; depotCode: string }> {
  const { header, companyId, depotName, depotCode, supportPhone } =
    await loadDepotPrintHeaderForContinuity(supabase, params.depotId, params.userEmail);

  const [partiesRes, typesRes, dmgRes, slotsRes, rosRes, stockRes, blocksRes, placementsRes] =
    await Promise.all([
      supabase.from('parties').select('name, short_name, kind, active').eq('depot_id', params.depotId).eq('active', true).order('name'),
      supabase.from('container_types').select('iso_code, active').eq('depot_id', params.depotId).eq('active', true).order('iso_code'),
      supabase.from('damage_codes').select('code, active').eq('depot_id', params.depotId).eq('active', true).order('code'),
      supabase.from('slots').select('id, code, size_ft, max_tiers, blocked_reason, block:blocks(code, name)').eq('depot_id', params.depotId).order('code'),
      supabase.from('release_orders').select('number, status, lines:release_order_lines(qty, issued)').eq('depot_id', params.depotId).in('status', ['open', 'partial']).order('number'),
      supabase.from('v_report_daily_stock').select('container_no, owner_name, iso_code, grade, status, hold_reason, slot_code, tier, in_at, dwell_days_ist').eq('depot_id', params.depotId).order('slot_code'),
      supabase.from('blocks').select('code, name, size_ft').eq('depot_id', params.depotId).order('code'),
      supabase.from('placements').select('slot_id, tier').eq('depot_id', params.depotId).is('removed_at', null),
    ]);

  const partiesData = (partiesRes.data ?? []) as Array<{ name?: string; short_name?: string | null; kind?: string }>;
  const lines = partiesData
    .filter((p) => p.kind === 'line')
    .map((p) => (p.short_name || p.name || '').trim())
    .filter(Boolean);
  const transporters = partiesData
    .filter((p) => p.kind === 'transporter')
    .map((p) => (p.name || '').trim())
    .filter(Boolean);
  const parties = partiesData.map((p) => (p.name || '').trim()).filter(Boolean);

  const isoCodes = (typesRes.data ?? []).map((t) => String(t.iso_code ?? '').toUpperCase()).filter(Boolean);
  const damageCodes = (dmgRes.data ?? []).map((d) => String(d.code ?? '').toUpperCase()).filter(Boolean);

  const allSlots = (slotsRes.data ?? []) as Array<{
    id: string;
    code: string;
    size_ft: number;
    max_tiers: number;
    blocked_reason: string | null;
    block?: { code?: string; name?: string } | Array<{ code?: string; name?: string }> | null;
  }>;
  const slotCodes = allSlots.filter((s) => !s.blocked_reason).map((s) => s.code);

  const openRos = (rosRes.data ?? [])
    .filter((r) => {
      const ls = (r.lines ?? []) as Array<{ qty?: number; issued?: number }>;
      return ls.length === 0 || ls.some((l) => (Number(l.qty) || 0) > (Number(l.issued) || 0));
    })
    .map((r) => String(r.number ?? '').trim())
    .filter(Boolean);

  const lists: ContinuityPackLists = {
    lines: lines.length ? lines : ['MAERSK', 'MSC', 'CMA CGM', 'HAPAG'],
    isoCodes: isoCodes.length ? isoCodes : ['22G1', '42G1', '45G1', '22R1', '45R1'],
    parties,
    transporters,
    damageCodes: damageCodes.length ? damageCodes : ['DT', 'BT', 'HO', 'CU', 'BR', 'MS', 'CO', 'DY'],
    slotCodes,
    openRos,
  };

  const stock: ContinuityStockRow[] = (stockRes.data ?? []).map((r) => ({
    container_no: String(r.container_no ?? ''),
    line: String(r.owner_name ?? ''),
    iso_code: String(r.iso_code ?? ''),
    grade: String(r.grade ?? ''),
    status: String(r.status ?? ''),
    hold: r.hold_reason ? String(r.hold_reason) : '',
    slot: String(r.slot_code ?? ''),
    tier: r.tier !== null && r.tier !== undefined ? Number(r.tier) : null,
    in_date: r.in_at ? formatIstDateTime(String(r.in_at)).slice(0, 10) : '',
    days: Number(r.dwell_days_ist ?? 0),
    ro_allocated: '',
  }));

  // Occupied slot tier counts for Free Slots A4 PDF pages
  const occupiedCount = new Map<string, number>();
  for (const pl of placementsRes.data ?? []) {
    const sid = String(pl.slot_id ?? '');
    if (sid) occupiedCount.set(sid, (occupiedCount.get(sid) ?? 0) + 1);
  }
  const freeByBlock = new Map<string, string[]>();
  for (const s of allSlots) {
    if (s.blocked_reason) continue;
    const occ = occupiedCount.get(s.id) ?? 0;
    if (occ >= (s.max_tiers || 1)) continue;
    const blkObj = Array.isArray(s.block) ? s.block[0] : s.block;
    const blkCode = String(blkObj?.code ?? s.code.split('-')[0] ?? 'A');
    const arr = freeByBlock.get(blkCode) ?? [];
    arr.push(s.code);
    freeByBlock.set(blkCode, arr);
  }
  const freeBlocks: FreeSlotBlockPage[] = ((blocksRes.data ?? []) as Array<{ code?: string; name?: string; size_ft?: number }>).map(
    (b) => ({
      blockCode: String(b.code ?? ''),
      blockName: String(b.name ?? `Block ${b.code ?? ''}`),
      sizeFt: Number(b.size_ft ?? 20),
      freeSlots: freeByBlock.get(String(b.code ?? '')) ?? [],
    })
  );

  const excelBuffer = await buildContinuityWorkbookBuffer({
    packId: params.packId,
    companyId,
    depotId: params.depotId,
    depotName,
    depotCode,
    supportPhone,
    madeAtIso: params.madeAtIso,
    ranges: params.ranges,
    lists,
    stock,
  });

  const formsPdfBuffer = await renderToBuffer(
    React.createElement(BackupFormsDocument, {
      data: {
        header,
        packId: params.packId,
        madeAtIso: params.madeAtIso,
        ranges: params.ranges,
        freeBlocks,
        maxFormsPerType: params.maxFormsPerType ?? 100,
      },
    }) as React.ReactElement<DocumentProps>
  );

  const dateStamp = formatIstDateTime(params.madeAtIso).slice(0, 10); // DD-MM-YYYY
  const safeCode = depotCode.replace(/[^A-Za-z0-9_-]/g, '_');
  const excelFilename = `EmptyYard-Backup-${safeCode}-${dateStamp}.xlsx`;
  const pdfFilename = `Backup-Paper-Forms-${safeCode}-${dateStamp}.pdf`;
  const rangeSummaryLines = (Object.entries(params.ranges) as Array<[keyof BackupRangesMap, { prefix: string; from: number; to: number }]>)
    .filter(([, r]) => r)
    .map(([k, r]) => `${k}: ${formatBackupNumber(k, r.from)} to ${formatBackupNumber(k, r.to)}`)
    .join('\n');
  const readmeTxt = Buffer.from(
    `MAPS Empty Yard Pro - Continuity Pack\nDepot: ${depotName} (${depotCode})\nPack ID: ${params.packId}\nMade at: ${formatIstDateTime(params.madeAtIso)} IST\n\nPaper number ranges:\n${rangeSummaryLines}\n`,
    'utf-8'
  );

  const zipBuffer = buildZipBuffer([
    { name: excelFilename, data: new Uint8Array(excelBuffer) },
    { name: pdfFilename, data: new Uint8Array(formsPdfBuffer) },
    { name: 'README.txt', data: new Uint8Array(readmeTxt) },
  ]);

  const sha256 = crypto.createHash('sha256').update(zipBuffer).digest('hex');
  return { zipBuffer, sha256, excelFilename, companyId, depotCode };
}

export async function runSubmitCommand(
  supabase: SupabaseClient,
  cmd: {
    id: string;
    type: string;
    depot_id: string;
    source?: 'app' | 'excel_backup';
    occurred_at?: string | null;
    depends_on?: string[];
    payload: Record<string, unknown>;
  }
): Promise<Record<string, unknown>> {
  const { data, error } = await supabase.rpc('submit_command', {
    cmd: {
      id: cmd.id,
      type: cmd.type,
      schema_version: 1,
      depot_id: cmd.depot_id,
      device_id: null,
      source: cmd.source ?? 'app',
      occurred_at: cmd.occurred_at ?? undefined,
      client_created_at: cmd.occurred_at ?? new Date().toISOString(),
      depends_on: cmd.depends_on ?? [],
      payload: cmd.payload,
    },
  });
  if (error) {
    return { status: 'rejected', code: 'RPC_ERROR', message: error.message };
  }
  return (data ?? { status: 'rejected', code: 'EMPTY', message: 'No response from server' }) as Record<string, unknown>;
}
