import React from 'react';
import { NextResponse, type NextRequest } from 'next/server';
import { renderToBuffer, type DocumentProps } from '@react-pdf/renderer';
import { loadGateDocPdfData } from '@/lib/pdf/data';
import { EirDocument } from '@/lib/pdf/eir';
import { GatePassDocument } from '@/lib/pdf/gate-pass';
import { FIXED_PHOTO_ANGLES, normalizePhotoAngle } from '@/lib/pdf/parts';
import { requirePdfUser } from '@/lib/pdf/response';
import { SurveyReportDocument } from '@/lib/pdf/survey';
import { buildZipBuffer, type ZipEntryInput } from '@/lib/server/zip';
import { getSupabaseServerClient } from '@/lib/supabase/server';
import { formatIstDateTime } from '@/lib/domain/dates';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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

function safeFileSegment(raw: string): string {
  return raw.replace(/[^A-Za-z0-9_-]/g, '_').replace(/_+/g, '_').replace(/^_|_$/g, '') || 'doc';
}

/**
 * Downloads a single ZIP containing a container visit's 3 reports
 * (Survey Report PDF, Gate Pass PDF, EIR PDF) and all submitted photos (up to 8+ angles).
 * Accepts either a visit UUID or a container number (resolves latest visit).
 * Uses user cookie session (RLS enforced) — ZERO service role key.
 */
export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requirePdfUser();
  if (auth instanceof NextResponse) return auth;

  const { id } = await context.params;
  const decoded = decodeURIComponent(id).trim();
  if (!decoded) {
    return NextResponse.json({ error: 'Container number or visit ID is required.' }, { status: 400 });
  }

  try {
    const supabase = await getSupabaseServerClient();

    // 1. Resolve visit & container (by visit UUID or container number)
    let visitRow: {
      id: string;
      depot_id: string;
      status: string;
      grade: string | null;
      in_at: string | null;
      out_at: string | null;
      container: { number: string; iso_code: string | null } | null;
    } | null = null;

    if (UUID_RE.test(decoded)) {
      const { data } = await supabase
        .from('container_visits')
        .select('id, depot_id, status, grade, in_at, out_at, container:containers(number, iso_code)')
        .eq('id', decoded)
        .maybeSingle();
      if (data) {
        const c = (Array.isArray(data.container) ? data.container[0] : data.container) as {
          number?: string;
          iso_code?: string | null;
        } | null;
        visitRow = {
          id: String(data.id),
          depot_id: String(data.depot_id),
          status: String(data.status ?? ''),
          grade: (data.grade as string | null) ?? null,
          in_at: (data.in_at as string | null) ?? null,
          out_at: (data.out_at as string | null) ?? null,
          container: c?.number ? { number: c.number, iso_code: c.iso_code ?? null } : null,
        };
      }
    } else {
      const cleanNo = decoded.toUpperCase().replace(/\s+/g, '');
      const { data: cRow } = await supabase
        .from('containers')
        .select('id, number, iso_code')
        .eq('number', cleanNo)
        .maybeSingle();

      if (cRow) {
        const { data: vRow } = await supabase
          .from('container_visits')
          .select('id, depot_id, status, grade, in_at, out_at')
          .eq('container_id', cRow.id as string)
          .order('in_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (vRow) {
          visitRow = {
            id: String(vRow.id),
            depot_id: String(vRow.depot_id),
            status: String(vRow.status ?? ''),
            grade: (vRow.grade as string | null) ?? null,
            in_at: (vRow.in_at as string | null) ?? null,
            out_at: (vRow.out_at as string | null) ?? null,
            container: { number: String(cRow.number), iso_code: (cRow.iso_code as string | null) ?? null },
          };
        }
      }
    }

    if (!visitRow) {
      return NextResponse.json(
        { error: 'Container visit not found or you do not have access to this depot.' },
        { status: 404 }
      );
    }

    const containerNo = visitRow.container?.number ?? decoded.toUpperCase();

    // 2. Fetch gate transactions (Gate Pass / EIR numbers), surveys, and photos in parallel
    const [txRes, svRes] = await Promise.all([
      supabase
        .from('gate_transactions')
        .select('direction, gate_pass_no, eir_no, occurred_at')
        .eq('visit_id', visitRow.id)
        .order('occurred_at', { ascending: true }),
      supabase
        .from('surveys')
        .select('id, number, kind, occurred_at')
        .eq('visit_id', visitRow.id)
        .order('occurred_at', { ascending: false }),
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

    // Collect distinct Gate Pass numbers, EIR numbers, and primary survey
    const gatePassNos = Array.from(
      new Set(gateTxs.map((t) => t.gate_pass_no).filter((v): v is string => Boolean(v)))
    );
    const eirNos = Array.from(
      new Set(gateTxs.map((t) => t.eir_no).filter((v): v is string => Boolean(v)))
    );
    const primarySurvey =
      surveys.find((s) => s.kind === 'gate_in') ?? surveys[0] ?? null;

    // Collect all current photos linked to this visit or its surveys
    const surveyIds = surveys.map((s) => s.id);
    const photosQuery = supabase
      .from('photos')
      .select('id, slot_code, storage_path, thumb_path, sha256, taken_at, is_sample')
      .eq('is_current', true);

    const photosRes =
      surveyIds.length > 0
        ? await photosQuery
            .or(`visit_id.eq.${visitRow.id},owner_id.in.(${surveyIds.join(',')})`)
            .order('created_at', { ascending: true })
        : await photosQuery
            .eq('visit_id', visitRow.id)
            .order('created_at', { ascending: true });

    const photoRows = (photosRes.data ?? []) as Array<{
      id: string;
      slot_code: string;
      storage_path: string | null;
      thumb_path: string | null;
      sha256: string | null;
      taken_at: string | null;
      is_sample: boolean | null;
    }>;

    const entries: ZipEntryInput[] = [];
    const includedReports: string[] = [];
    const missingReports: string[] = [];
    const includedPhotos: Array<{ file: string; slot_code: string; sha256: string | null }> = [];
    const now = new Date();

    // 3. Render the 3 reports (Survey Report, Gate Pass, EIR) in parallel
    const reportTasks: Array<Promise<void>> = [];

    if (primarySurvey) {
      reportTasks.push(
        (async () => {
          const data = await loadGateDocPdfData('survey', primarySurvey.id, auth.email, false);
          if (!data) {
            missingReports.push('Survey Report (data unavailable)');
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
            missingReports.push('Survey Report (render failed)');
            return;
          }
          const fileName = `reports/01_Survey_${safeFileSegment(data.surveyNumber ?? primarySurvey.id.slice(0, 8))}.pdf`;
          entries.push({ name: fileName, data: bytes, date: new Date(data.occurredAt || now) });
          includedReports.push(fileName);
        })()
      );
    } else {
      missingReports.push('Survey Report (not yet submitted)');
    }

    if (gatePassNos.length > 0) {
      for (const gpNo of gatePassNos) {
        reportTasks.push(
          (async () => {
            const data = await loadGateDocPdfData('gatepass', gpNo, auth.email, false);
            if (!data) {
              missingReports.push(`Gate Pass ${gpNo} (data unavailable)`);
              return;
            }
            const bytes = await renderPdfBytes(
              React.createElement(GatePassDocument, {
                data,
                copies: data.header.gatePassCopies,
              })
            );
            if (!bytes) {
              missingReports.push(`Gate Pass ${gpNo} (render failed)`);
              return;
            }
            const fileName = `reports/02_GatePass_${safeFileSegment(gpNo)}.pdf`;
            entries.push({ name: fileName, data: bytes, date: new Date(data.occurredAt || now) });
            includedReports.push(fileName);
          })()
        );
      }
    } else {
      missingReports.push('Gate Pass (not yet issued)');
    }

    if (eirNos.length > 0) {
      for (const eirNo of eirNos) {
        reportTasks.push(
          (async () => {
            const data = await loadGateDocPdfData('eir', eirNo, auth.email, false);
            if (!data) {
              missingReports.push(`EIR ${eirNo} (data unavailable)`);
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
              missingReports.push(`EIR ${eirNo} (render failed)`);
              return;
            }
            const fileName = `reports/03_EIR_${safeFileSegment(eirNo)}.pdf`;
            entries.push({ name: fileName, data: bytes, date: new Date(data.occurredAt || now) });
            includedReports.push(fileName);
          })()
        );
      }
    } else {
      missingReports.push('EIR (not yet issued)');
    }

    // 4. Download all submitted photos (full-res storage_path first, fallback to thumb_path)
    const angleOrder = new Map<string, number>(
      FIXED_PHOTO_ANGLES.map((angle, idx) => [angle.code, idx + 1])
    );

    const sortedPhotos = [...photoRows].sort((a, b) => {
      const aNorm = normalizePhotoAngle(a.slot_code);
      const bNorm = normalizePhotoAngle(b.slot_code);
      const aIdx = angleOrder.get(aNorm) ?? 99;
      const bIdx = angleOrder.get(bNorm) ?? 99;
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
          const prefix = String(pos).padStart(2, '0');
          const fileName = `photos/${prefix}_${safeFileSegment(angle)}.${ext}`;
          return {
            entry: {
              name: fileName,
              data: bytes,
              date: p.taken_at ? new Date(p.taken_at) : now,
            } satisfies ZipEntryInput,
            meta: {
              file: fileName,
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

    for (const item of photoResults) {
      if (!item) continue;
      entries.push(item.entry);
      includedPhotos.push(item.meta);
    }

    // Keep entries cleanly ordered: reports/, photos/, manifest.json
    entries.sort((a, b) => a.name.localeCompare(b.name));

    // 5. Add manifest.json summarizing included reports, missing items, and photo hashes
    const manifest = {
      container_no: containerNo,
      iso_code: visitRow.container?.iso_code ?? null,
      visit_id: visitRow.id,
      status: visitRow.status,
      grade: visitRow.grade,
      gate_in_ist: visitRow.in_at ? formatIstDateTime(visitRow.in_at) : null,
      gate_out_ist: visitRow.out_at ? formatIstDateTime(visitRow.out_at) : null,
      generated_at_ist: formatIstDateTime(now.toISOString()),
      generated_by: auth.email,
      reports_included: includedReports,
      reports_missing: missingReports,
      photos_count: includedPhotos.length,
      photos: includedPhotos,
    };
    entries.push({
      name: 'manifest.json',
      data: Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'),
      date: now,
    });

    const zipBuffer = buildZipBuffer(entries);
    const zipFilename = `${safeFileSegment(containerNo)}_reports_and_photos.zip`;

    return new NextResponse(new Uint8Array(zipBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${zipFilename}"`,
        'Content-Length': String(zipBuffer.byteLength),
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    console.error('[api/docs/container-bundle] Failed to build ZIP:', err);
    return NextResponse.json(
      {
        error: 'Could not build container ZIP bundle.',
        detail: err instanceof Error ? err.message : String(err),
      },
      { status: 500 }
    );
  }
}
