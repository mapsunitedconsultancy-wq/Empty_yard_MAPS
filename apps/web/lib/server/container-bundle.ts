import React from 'react';
import { renderToBuffer, type DocumentProps } from '@react-pdf/renderer';
import { formatIstDateTime } from '@/lib/domain/dates';
import { ChargesStatementDocument } from '@/lib/pdf/charges-statement';
import { CleaningCertDocument } from '@/lib/pdf/cleaning-cert';
import {
  loadChargesStatementPdfData,
  loadCleaningCertPdfData,
  loadEstimatePdfData,
  loadGateDocPdfData,
  loadInvoicePdfData,
  loadPtiCertPdfData,
} from '@/lib/pdf/data';
import { EirDocument } from '@/lib/pdf/eir';
import { EstimateDocument } from '@/lib/pdf/estimate';
import { GatePassDocument } from '@/lib/pdf/gate-pass';
import { TaxInvoiceDocument } from '@/lib/pdf/invoice';
import { FIXED_PHOTO_ANGLES, normalizePhotoAngle } from '@/lib/pdf/parts';
import { PtiCertDocument } from '@/lib/pdf/pti';
import { SurveyReportDocument } from '@/lib/pdf/survey';
import type { ZipEntryInput } from '@/lib/server/zip';
import { getSupabaseServerClient } from '@/lib/supabase/server';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function safeFileSegment(raw: string): string {
  return raw.replace(/[^A-Za-z0-9_-]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '') || 'doc';
}

function isGateOutStage(stage?: string | null): boolean {
  const s = String(stage ?? '').trim().toUpperCase();
  return s === 'GATE_OUT' || s === 'OUT';
}

function detectImageExtension(buf: Uint8Array, storagePath: string): string {
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xd8) return 'jpg';
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47
  ) {
    return 'png';
  }
  if (
    buf.length >= 12 &&
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return 'webp';
  }
  const dot = storagePath.lastIndexOf('.');
  if (dot > -1) {
    const ext = storagePath.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, '');
    if (ext && ext.length <= 5) return ext;
  }
  return 'jpg';
}

async function renderPdfBytes(
  doc: React.ReactElement<unknown>,
  fallbackDoc?: () => React.ReactElement<unknown>
): Promise<Buffer | null> {
  try {
    return await renderToBuffer(doc as React.ReactElement<DocumentProps>);
  } catch (err) {
    console.error('[container-bundle] Primary PDF render failed:', err);
    if (!fallbackDoc) return null;
    try {
      return await renderToBuffer(fallbackDoc() as React.ReactElement<DocumentProps>);
    } catch (fallbackErr) {
      console.error('[container-bundle] Fallback PDF render failed:', fallbackErr);
      return null;
    }
  }
}

export interface VisitBundleManifest {
  container_no: string;
  iso_code: string | null;
  visit_id: string;
  status: string;
  grade: string | null;
  is_gated_out: boolean;
  gate_in_ist: string | null;
  gate_out_ist: string | null;
  generated_at_ist: string;
  generated_by: string;
  reports_included: string[];
  reports_missing: string[];
  photos_count: number;
  gate_in_photos_count: number;
  gate_out_photos_count: number;
  photos: Array<{ file: string; stage: string; slot_code: string; sha256: string | null }>;
}

export interface ResolvedVisitSummary {
  id: string;
  depot_id: string;
  status: string;
  grade: string | null;
  in_at: string | null;
  out_at: string | null;
  containerNo: string;
  isoCode: string | null;
}

export async function resolveVisitByIdOrContainer(
  identifier: string
): Promise<ResolvedVisitSummary | null> {
  const supabase = await getSupabaseServerClient();
  const decoded = identifier.trim();
  if (!decoded) return null;

  if (UUID_RE.test(decoded)) {
    const { data } = await supabase
      .from('container_visits')
      .select('id, depot_id, status, grade, in_at, out_at, container:containers(number, iso_code)')
      .eq('id', decoded)
      .maybeSingle();
    if (!data) return null;
    const c = (Array.isArray(data.container) ? data.container[0] : data.container) as {
      number?: string;
      iso_code?: string | null;
    } | null;
    return {
      id: String(data.id),
      depot_id: String(data.depot_id),
      status: String(data.status ?? ''),
      grade: (data.grade as string | null) ?? null,
      in_at: (data.in_at as string | null) ?? null,
      out_at: (data.out_at as string | null) ?? null,
      containerNo: c?.number ?? decoded.toUpperCase(),
      isoCode: c?.iso_code ?? null,
    };
  }

  const cleanNo = decoded.toUpperCase().replace(/\s+/g, '');
  const { data: cRow } = await supabase
    .from('containers')
    .select('id, number, iso_code')
    .eq('number', cleanNo)
    .maybeSingle();
  if (!cRow) return null;

  const { data: vRow } = await supabase
    .from('container_visits')
    .select('id, depot_id, status, grade, in_at, out_at')
    .eq('container_id', cRow.id as string)
    .order('in_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!vRow) return null;

  return {
    id: String(vRow.id),
    depot_id: String(vRow.depot_id),
    status: String(vRow.status ?? ''),
    grade: (vRow.grade as string | null) ?? null,
    in_at: (vRow.in_at as string | null) ?? null,
    out_at: (vRow.out_at as string | null) ?? null,
    containerNo: String(cRow.number),
    isoCode: (cRow.iso_code as string | null) ?? null,
  };
}

/**
 * Collects a complete visit ZIP package using user cookie session (RLS enforced):
 * - Gate-In stage: Survey Report PDF, Gate Pass PDF, EIR PDF + photos/gate-in/*
 * - Gate-Out stage (once gated out or Gate-Out photos/work exist): adds Gate-Out
 *   Gate Pass & EIR, Charges Statement / Invoice PDF (with M&R, Wash, PTI, LOLO,
 *   Storage), any linked Tax Invoice PDF, M&R Estimate PDFs, Cleaning Certificates,
 *   PTI Certificates, Release Letter PDF (if stored), and photos/gate-out/*.
 */
export async function buildVisitBundleEntries(
  visit: ResolvedVisitSummary,
  userEmail: string,
  prefix = ''
): Promise<{ entries: ZipEntryInput[]; manifest: VisitBundleManifest }> {
  const supabase = await getSupabaseServerClient();
  const folder = prefix ? `${safeFileSegment(prefix)}/` : '';
  const now = new Date();
  const isGatedOut = Boolean(visit.out_at);

  const [txRes, svRes, estRes, washRes, ptiRes, rlRes] = await Promise.all([
    supabase
      .from('gate_transactions')
      .select('direction, gate_pass_no, eir_no, occurred_at')
      .eq('visit_id', visit.id)
      .order('occurred_at', { ascending: true }),
    supabase
      .from('surveys')
      .select('id, number, kind, occurred_at')
      .eq('visit_id', visit.id)
      .order('occurred_at', { ascending: false }),
    supabase
      .from('estimates')
      .select('id, number, invoice_id')
      .eq('visit_id', visit.id)
      .order('created_at', { ascending: true }),
    supabase
      .from('wash_jobs')
      .select('id, certificate_no, status')
      .eq('visit_id', visit.id)
      .order('created_at', { ascending: true }),
    supabase
      .from('pti_checks')
      .select('id, certificate_no')
      .eq('visit_id', visit.id)
      .order('checked_at', { ascending: true }),
    supabase
      .from('release_letter_lines')
      .select('letter:release_letters(id, number, pdf_path)')
      .eq('visit_id', visit.id),
  ]);

  const gateTxs = (txRes.data ?? []) as Array<{
    direction: string;
    gate_pass_no: string | null;
    eir_no: string | null;
    occurred_at: string;
  }>;
  const surveys = (svRes.data ?? []) as Array<{
    id: string;
    number: string | null;
    kind: string;
    occurred_at: string;
  }>;

  const gpEntries: Array<{ number: string; dir: string }> = [];
  const gpSeen = new Set<string>();
  const eirEntries: Array<{ number: string; dir: string }> = [];
  const eirSeen = new Set<string>();
  for (const tx of gateTxs) {
    const dir = String(tx.direction ?? '').toUpperCase() === 'OUT' ? 'OUT' : 'IN';
    if (tx.gate_pass_no && !gpSeen.has(tx.gate_pass_no)) {
      gpSeen.add(tx.gate_pass_no);
      gpEntries.push({ number: tx.gate_pass_no, dir });
    }
    if (tx.eir_no && !eirSeen.has(tx.eir_no)) {
      eirSeen.add(tx.eir_no);
      eirEntries.push({ number: tx.eir_no, dir });
    }
  }

  const gateInSurvey = surveys.find((s) => s.kind === 'gate_in') ?? surveys.find((s) => s.kind !== 'gate_out') ?? null;
  const gateOutSurvey = surveys.find((s) => s.kind === 'gate_out') ?? null;
  const surveyExports: Array<{ survey: { id: string; number: string | null; kind: string }; dirTag: string; label: string }> = [];
  if (gateInSurvey) {
    surveyExports.push({
      survey: gateInSurvey,
      dirTag: gateOutSurvey ? '_IN' : '',
      label: 'Gate-In Survey Report',
    });
  }
  if (gateOutSurvey) {
    surveyExports.push({
      survey: gateOutSurvey,
      dirTag: '_OUT',
      label: 'Gate-Out Survey Report',
    });
  }

  const surveyIds = surveys.map((s) => s.id);
  const photosQuery = supabase
    .from('photos')
    .select('id, slot_code, stage, storage_path, thumb_path, sha256, taken_at, is_sample')
    .eq('is_current', true);

  const photosRes =
    surveyIds.length > 0
      ? await photosQuery
          .or(`visit_id.eq.${visit.id},owner_id.in.(${surveyIds.join(',')})`)
          .order('created_at', { ascending: true })
      : await photosQuery
          .eq('visit_id', visit.id)
          .order('created_at', { ascending: true });

  const photoRows = (photosRes.data ?? []) as Array<{
    id: string;
    slot_code: string;
    stage: string | null;
    storage_path: string | null;
    thumb_path: string | null;
    sha256: string | null;
    taken_at: string | null;
    is_sample: boolean | null;
  }>;

  const hasGateOutPhotos = photoRows.some((p) => isGateOutStage(p.stage));
  const includeGateOutPackage = isGatedOut || hasGateOutPhotos;

  const entries: ZipEntryInput[] = [];
  const includedReports: string[] = [];
  const missingReports: string[] = [];
  const includedPhotos: Array<{ file: string; stage: string; slot_code: string; sha256: string | null }> = [];
  const reportTasks: Array<Promise<void>> = [];

  // 01. Survey Report PDFs (Gate-In and, when recorded, Gate-Out)
  if (surveyExports.length > 0) {
    for (const item of surveyExports) {
      reportTasks.push(
        (async () => {
          const data = await loadGateDocPdfData('survey', item.survey.id, userEmail, false);
          if (!data) {
            missingReports.push(`${item.label} (data unavailable)`);
            return;
          }
          const bytes = await renderPdfBytes(
            React.createElement(SurveyReportDocument, { data }),
            () =>
              React.createElement(SurveyReportDocument, {
                data: { ...data, photos: data.photos.map((p) => ({ ...p, url: null })) },
              })
          );
          if (!bytes) {
            missingReports.push(`${item.label} (render failed)`);
            return;
          }
          const fileName = `${folder}reports/01_Survey${item.dirTag}_${safeFileSegment(data.surveyNumber ?? item.survey.id.slice(0, 8))}.pdf`;
          entries.push({ name: fileName, data: bytes, date: new Date(data.occurredAt || now) });
          includedReports.push(fileName);
        })()
      );
    }
  } else {
    missingReports.push('Survey Report (not yet submitted)');
  }

  // 02. Gate Pass PDFs (IN and OUT)
  if (gpEntries.length > 0) {
    for (const gp of gpEntries) {
      reportTasks.push(
        (async () => {
          const data = await loadGateDocPdfData('gatepass', gp.number, userEmail, false);
          if (!data) {
            missingReports.push(`Gate Pass ${gp.number} (data unavailable)`);
            return;
          }
          const bytes = await renderPdfBytes(
            React.createElement(GatePassDocument, {
              data,
              copies: data.header.gatePassCopies,
            })
          );
          if (!bytes) {
            missingReports.push(`Gate Pass ${gp.number} (render failed)`);
            return;
          }
          const dirTag = gpEntries.length > 1 ? `_${gp.dir}` : '';
          const fileName = `${folder}reports/02_GatePass${dirTag}_${safeFileSegment(gp.number)}.pdf`;
          entries.push({ name: fileName, data: bytes, date: new Date(data.occurredAt || now) });
          includedReports.push(fileName);
        })()
      );
    }
  } else {
    missingReports.push('Gate Pass (not yet issued)');
  }

  // 03. EIR PDFs (IN and OUT)
  if (eirEntries.length > 0) {
    for (const eir of eirEntries) {
      reportTasks.push(
        (async () => {
          const data = await loadGateDocPdfData('eir', eir.number, userEmail, false);
          if (!data) {
            missingReports.push(`EIR ${eir.number} (data unavailable)`);
            return;
          }
          const bytes = await renderPdfBytes(
            React.createElement(EirDocument, { data }),
            () =>
              React.createElement(EirDocument, {
                data: { ...data, photos: data.photos.map((p) => ({ ...p, url: null })) },
              })
          );
          if (!bytes) {
            missingReports.push(`EIR ${eir.number} (render failed)`);
            return;
          }
          const dirTag = eirEntries.length > 1 ? `_${eir.dir}` : '';
          const fileName = `${folder}reports/03_EIR${dirTag}_${safeFileSegment(eir.number)}.pdf`;
          entries.push({ name: fileName, data: bytes, date: new Date(data.occurredAt || now) });
          includedReports.push(fileName);
        })()
      );
    }
  } else {
    missingReports.push('EIR (not yet issued)');
  }

  // 04. Gate-Out Charges Statement / Consolidated Invoice (M&R, Wash, PTI, LOLO, Storage)
  if (includeGateOutPackage) {
    reportTasks.push(
      (async () => {
        const data = await loadChargesStatementPdfData(visit.id, userEmail, false);
        if (!data) {
          missingReports.push('Charges Statement (data unavailable)');
          return;
        }
        const bytes = await renderPdfBytes(
          React.createElement(ChargesStatementDocument, { data })
        );
        if (!bytes) {
          missingReports.push('Charges Statement (render failed)');
          return;
        }
        const fileName = `${folder}reports/04_Charges_Statement_${safeFileSegment(data.statementNo)}.pdf`;
        entries.push({ name: fileName, data: bytes, date: now });
        includedReports.push(fileName);
      })()
    );
  }

  let estRows: Array<{ id: string; number: string; invoice_id?: string | null }> = [];
  if (!estRes.error && Array.isArray(estRes.data)) {
    estRows = estRes.data as Array<{ id: string; number: string; invoice_id?: string | null }>;
  } else if (estRes.error) {
    const legacyEst = await supabase
      .from('estimates')
      .select('id, number')
      .eq('visit_id', visit.id)
      .order('created_at', { ascending: true });
    if (!legacyEst.error && Array.isArray(legacyEst.data)) {
      estRows = legacyEst.data as Array<{ id: string; number: string }>;
    }
  }
  const invIdsSeen = new Set<string>();
  for (const est of estRows) {
    if (includeGateOutPackage) {
      reportTasks.push(
        (async () => {
          const data = await loadEstimatePdfData(est.id, userEmail, false);
          if (!data) return;
          const bytes = await renderPdfBytes(React.createElement(EstimateDocument, { data }));
          if (!bytes) return;
          const fileName = `${folder}reports/05_MR_Estimate_${safeFileSegment(est.number)}.pdf`;
          entries.push({ name: fileName, data: bytes, date: now });
          includedReports.push(fileName);
        })()
      );
      if (est.invoice_id && !invIdsSeen.has(est.invoice_id)) {
        invIdsSeen.add(est.invoice_id);
        const invId = est.invoice_id;
        reportTasks.push(
          (async () => {
            const data = await loadInvoicePdfData(invId, userEmail, false);
            if (!data) return;
            const bytes = await renderPdfBytes(React.createElement(TaxInvoiceDocument, { data }));
            if (!bytes) return;
            const fileName = `${folder}reports/08_Tax_Invoice_${safeFileSegment(data.number)}.pdf`;
            entries.push({ name: fileName, data: bytes, date: now });
            includedReports.push(fileName);
          })()
        );
      }
    }
  }

  // 06. Cleaning / Washing Certificate PDFs
  if (includeGateOutPackage) {
    const washRows = (!washRes.error && Array.isArray(washRes.data) ? washRes.data : []) as Array<{
      id: string;
      certificate_no: string | null;
      status: string;
    }>;
    for (const w of washRows) {
      if (w.status !== 'done' && !w.certificate_no) continue;
      reportTasks.push(
        (async () => {
          const data = await loadCleaningCertPdfData(w.id, userEmail, false);
          if (!data) return;
          const bytes = await renderPdfBytes(React.createElement(CleaningCertDocument, { data }));
          if (!bytes) return;
          const fileName = `${folder}reports/06_Cleaning_Cert_${safeFileSegment(data.certificateNo)}.pdf`;
          entries.push({ name: fileName, data: bytes, date: now });
          includedReports.push(fileName);
        })()
      );
    }

    // 07. Reefer PTI Certificate PDFs
    const ptiRows = (!ptiRes.error && Array.isArray(ptiRes.data) ? ptiRes.data : []) as Array<{
      id: string;
      certificate_no: string | null;
    }>;
    for (const pti of ptiRows) {
      reportTasks.push(
        (async () => {
          const data = await loadPtiCertPdfData(pti.id, userEmail, false);
          if (!data) return;
          const bytes = await renderPdfBytes(React.createElement(PtiCertDocument, { data }));
          if (!bytes) return;
          const fileName = `${folder}reports/07_PTI_Cert_${safeFileSegment(data.certificateNo)}.pdf`;
          entries.push({ name: fileName, data: bytes, date: now });
          includedReports.push(fileName);
        })()
      );
    }

    // 09. Stored Release Letter PDF (if any)
    if (!rlRes.error && Array.isArray(rlRes.data)) {
      const rlSeen = new Set<string>();
      for (const row of rlRes.data) {
        const l = (Array.isArray(row.letter) ? row.letter[0] : row.letter) as {
          id?: string;
          number?: string | null;
          pdf_path?: string | null;
        } | null;
        if (!l?.pdf_path || rlSeen.has(l.pdf_path)) continue;
        rlSeen.add(l.pdf_path);
        const pdfPath = l.pdf_path;
        const rlNo = l.number ?? l.id?.slice(0, 8) ?? 'RL';
        reportTasks.push(
          (async () => {
            const { data: blob, error: dlErr } = await supabase.storage
              .from('documents')
              .download(pdfPath);
            if (dlErr || !blob) return;
            const bytes = new Uint8Array(await blob.arrayBuffer());
            if (bytes.byteLength === 0) return;
            const fileName = `${folder}reports/09_Release_Letter_${safeFileSegment(rlNo)}.pdf`;
            entries.push({ name: fileName, data: bytes, date: now });
            includedReports.push(fileName);
          })()
        );
      }
    }
  }

  // Photos split cleanly into photos/gate-in/* and photos/gate-out/* (zero overwrites)
  const angleOrder = new Map<string, number>(
    FIXED_PHOTO_ANGLES.map((angle, idx) => [angle.code, idx + 1])
  );
  const sortedPhotos = [...photoRows].sort((a, b) => {
    const aOut = isGateOutStage(a.stage) ? 1 : 0;
    const bOut = isGateOutStage(b.stage) ? 1 : 0;
    if (aOut !== bOut) return aOut - bOut;
    const aIdx = angleOrder.get(normalizePhotoAngle(a.slot_code)) ?? 99;
    const bIdx = angleOrder.get(normalizePhotoAngle(b.slot_code)) ?? 99;
    if (aIdx !== bIdx) return aIdx - bIdx;
    return a.slot_code.localeCompare(b.slot_code);
  });

  const photoResults = await Promise.all(
    sortedPhotos.map(async (p, idx) => {
      const storagePath = p.storage_path ?? p.thumb_path;
      if (!storagePath) return null;
      try {
        const { data: blob, error: dlErr } = await supabase.storage
          .from('photos')
          .download(storagePath);
        if (dlErr || !blob) return null;
        const bytes = new Uint8Array(await blob.arrayBuffer());
        if (bytes.byteLength === 0) return null;
        const angle = normalizePhotoAngle(p.slot_code);
        const pos = angleOrder.get(angle) ?? idx + 1;
        const ext = detectImageExtension(bytes, storagePath);
        const stageDir = isGateOutStage(p.stage) ? 'gate-out' : 'gate-in';
        const fileName = `${folder}photos/${stageDir}/${String(pos).padStart(2, '0')}_${safeFileSegment(angle)}.${ext}`;
        return {
          entry: {
            name: fileName,
            data: bytes,
            date: p.taken_at ? new Date(p.taken_at) : now,
          } satisfies ZipEntryInput,
          meta: {
            file: fileName,
            stage: isGateOutStage(p.stage) ? 'GATE_OUT' : 'GATE_IN',
            slot_code: p.slot_code,
            sha256: p.sha256,
          },
        };
      } catch {
        return null;
      }
    })
  );

  await Promise.all(reportTasks);

  let gateInCount = 0;
  let gateOutCount = 0;
  for (const item of photoResults) {
    if (!item) continue;
    entries.push(item.entry);
    includedPhotos.push(item.meta);
    if (item.meta.stage === 'GATE_OUT') gateOutCount += 1;
    else gateInCount += 1;
  }

  entries.sort((a, b) => a.name.localeCompare(b.name));

  const manifest: VisitBundleManifest = {
    container_no: visit.containerNo,
    iso_code: visit.isoCode,
    visit_id: visit.id,
    status: visit.status,
    grade: visit.grade,
    is_gated_out: isGatedOut,
    gate_in_ist: visit.in_at ? formatIstDateTime(visit.in_at) : null,
    gate_out_ist: visit.out_at ? formatIstDateTime(visit.out_at) : null,
    generated_at_ist: formatIstDateTime(now.toISOString()),
    generated_by: userEmail,
    reports_included: includedReports,
    reports_missing: missingReports,
    photos_count: includedPhotos.length,
    gate_in_photos_count: gateInCount,
    gate_out_photos_count: gateOutCount,
    photos: includedPhotos,
  };

  entries.push({
    name: `${folder}manifest.json`,
    data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'),
    date: now,
  });

  return { entries, manifest };
}
