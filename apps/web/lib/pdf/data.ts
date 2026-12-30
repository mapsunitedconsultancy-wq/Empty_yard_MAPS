// Server-side RLS-scoped read-model loaders for PDF routes.
// Uses getSupabaseServerClient() (user cookie session — ZERO service role key).

import { getSupabaseServerClient } from '@/lib/supabase/server';
import { storageDaysIst } from '@/lib/domain/dates';
import { computeLineGstPaise, formatInrFromPaise } from '@/lib/domain/money';
import type {
  ChargesStatementPdfData,
  CleaningCertPdfData,
  DepotPrintHeader,
  EstimatePdfData,
  GateDocPdfData,
  PtiCertPdfData,
  ReleaseLetterPdfData,
  ReleaseOrderPdfData,
  TaxInvoicePdfData,
} from './types';
import {
  cleanOptionalText,
  mapContainerTypeToShortCode,
  normalizeReleaseLetterSettings,
} from '@/lib/domain/release-letter';

async function loadDepotHeader(depotId: string, userEmail: string): Promise<DepotPrintHeader> {
  const supabase = await getSupabaseServerClient();
  const { data: depot, error: dErr } = await supabase
    .from('depots')
    .select('id, code, name, address, gstin, state_code, published_app_url, settings, company_id')
    .eq('id', depotId)
    .single();
  if (dErr || !depot) {
    throw new Error(`Depot not found or unauthorized${dErr?.message ? `: ${dErr.message}` : ''}`);
  }

  const { data: company } = await supabase
    .from('companies')
    .select('legal_name, gstin, pan, state_code, is_demo')
    .eq('id', depot.company_id as string)
    .single();

  const settings = (depot.settings ?? {}) as Record<string, unknown>;
  const bankDetails = typeof settings.bank_details === 'string' ? settings.bank_details : null;

  return {
    companyName: (company?.legal_name as string | undefined) ?? 'MAPS Empty Yard Pro',
    depotName: depot.name as string,
    depotCode: depot.code as string,
    address: (depot.address as string | undefined) ?? '',
    phone: typeof settings.phone === 'string' ? settings.phone : null,
    email: typeof settings.email === 'string' ? settings.email : null,
    gstin: (depot.gstin as string | null) ?? (company?.gstin as string | null) ?? null,
    pan: (company?.pan as string | null) ?? null,
    stateCode: (depot.state_code as string | undefined) ?? (company?.state_code as string | undefined) ?? '24',
    isDemo: Boolean(company?.is_demo),
    publishedAppUrl: (depot.published_app_url as string | null) ?? null,
    gatePassCopies: settings.gate_pass_copies === 'two_per_a4' ? 'two_per_a4' : 'driver_only',
    bankDetails,
    generatedBy: userEmail || 'Operator',
    generatedAtIso: new Date().toISOString(),
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_PDF_IMAGE_BYTES = 4 * 1024 * 1024;

/**
 * Convert downloaded image bytes into a @react-pdf/image-safe data URI by checking
 * magic bytes only (never trusting blob.type, which may be application/octet-stream).
 */
export function bufferToSafePdfImageDataUrl(buf: Buffer): string | null {
  if (!buf || buf.length < 32 || buf.length > MAX_PDF_IMAGE_BYTES) return null;
  // JPEG magic: FF D8
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    return `data:image/jpeg;base64,${buf.toString('base64')}`;
  }
  // PNG magic: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return `data:image/png;base64,${buf.toString('base64')}`;
  }
  return null;
}

export async function loadGateDocPdfData(
  kind: 'gatepass' | 'eir' | 'survey',
  identifier: string,
  userEmail: string,
  reprint = false
): Promise<GateDocPdfData | null> {
  const supabase = await getSupabaseServerClient();
  let query = supabase.from('v_gate_doc').select('*');
  if (kind === 'gatepass') {
    query = query.eq('gate_pass_no', identifier);
  } else if (kind === 'eir') {
    query = query.eq('eir_no', identifier);
  } else if (UUID_RE.test(identifier)) {
    query = query.eq('survey_id', identifier);
  } else {
    query = query.eq('survey_number', identifier);
  }

  const { data: viewRow, error } = await query
    .order('occurred_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  let row: Record<string, unknown> | null = !error && viewRow ? (viewRow as Record<string, unknown>) : null;

  // Fallback for surveys without a matching v_gate_doc row (e.g., pending arrival, reinspection, or gate-out).
  if (!row && kind === 'survey') {
    const svQuery = supabase
      .from('surveys')
      .select(
        'id, depot_id, visit_id, pending_container_no, kind, mode, grade, condition, cleanliness, seal_no, remarks, number, occurred_at'
      );
    const { data: sv, error: svErr } = await (UUID_RE.test(identifier)
      ? svQuery.eq('id', identifier)
      : svQuery.eq('number', identifier)
    ).maybeSingle();

    if (svErr || !sv) return null;

    const visitId = (sv.visit_id as string | null) ?? null;
    let containerNo = (sv.pending_container_no as string | null) ?? '—';
    let isoCode: string | null = null;
    let sizeTypeLabel: string | null = null;
    let sizeFt: number | null = null;
    let tareKg: number | null = null;
    let maxGrossKg: number | null = null;
    let cscYear: number | null = null;
    let lineName: string | null = null;
    let slotCode: string | null = null;
    let tier: number | null = null;
    let gate = 'Gate 1';
    let lane = '1';
    let direction: 'in' | 'out' = sv.kind === 'gate_out' ? 'out' : 'in';
    let truckNo: string | null = null;
    let driverName: string | null = null;
    let driverMobile: string | null = null;
    let driverLicence: string | null = null;
    let transporterName: string | null = null;
    let gatePassNo: string | null = null;
    let eirNo: string | null = null;

    if (visitId) {
      const [visitRes, gtRes, plRes] = await Promise.all([
        supabase
          .from('container_visits')
          .select(
            'id, container:containers(number, iso_code, csc_year, tare_kg, max_gross_kg, owner:parties!containers_owner_party_id_fkey(name))'
          )
          .eq('id', visitId)
          .maybeSingle(),
        supabase
          .from('gate_transactions')
          .select(
            'direction, gate, lane, truck_no, driver_name, driver_mobile, driver_licence, gate_pass_no, eir_no, transporter:parties!gate_transactions_transporter_id_fkey(name)'
          )
          .eq('visit_id', visitId)
          .order('occurred_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabase
          .from('placements')
          .select('tier, slot:slots(code)')
          .eq('visit_id', visitId)
          .is('removed_at', null)
          .limit(1)
          .maybeSingle(),
      ]);

      const cObj = (visitRes.data?.container ?? null) as {
        number?: string;
        iso_code?: string | null;
        csc_year?: number | null;
        tare_kg?: number | null;
        max_gross_kg?: number | null;
        owner?: { name?: string } | null;
      } | null;
      if (cObj) {
        containerNo = cObj.number ?? containerNo;
        isoCode = cObj.iso_code ?? null;
        cscYear = cObj.csc_year ?? null;
        tareKg = cObj.tare_kg ?? null;
        maxGrossKg = cObj.max_gross_kg ?? null;
        lineName = cObj.owner?.name ?? null;
        if (isoCode) {
          const { data: ct } = await supabase
            .from('container_types')
            .select('label, size_ft')
            .eq('depot_id', sv.depot_id as string)
            .eq('iso_code', isoCode)
            .maybeSingle();
          if (ct) {
            sizeTypeLabel = (ct.label as string | null) ?? null;
            sizeFt = (ct.size_ft as number | null) ?? null;
          }
        }
      }

      if (gtRes.data) {
        const gt = gtRes.data as Record<string, unknown>;
        direction = gt.direction === 'out' ? 'out' : 'in';
        gate = String(gt.gate ?? 'Gate 1');
        lane = String(gt.lane ?? '1');
        truckNo = (gt.truck_no as string | null) ?? null;
        driverName = (gt.driver_name as string | null) ?? null;
        driverMobile = (gt.driver_mobile as string | null) ?? null;
        driverLicence = (gt.driver_licence as string | null) ?? null;
        gatePassNo = (gt.gate_pass_no as string | null) ?? null;
        eirNo = (gt.eir_no as string | null) ?? null;
        const tr = gt.transporter as { name?: string } | null;
        transporterName = tr?.name ?? null;
      }

      if (plRes.data) {
        const pl = plRes.data as { tier?: number | null; slot?: { code?: string } | null };
        slotCode = pl.slot?.code ?? null;
        tier = pl.tier ?? null;
      }
    }

    row = {
      depot_id: sv.depot_id,
      visit_id: visitId,
      direction,
      gate,
      lane,
      occurred_at: sv.occurred_at,
      gate_pass_no: gatePassNo,
      eir_no: eirNo,
      survey_id: sv.id,
      survey_number: sv.number,
      survey_mode: sv.mode,
      container_no: containerNo,
      iso_code: isoCode,
      size_type_label: sizeTypeLabel,
      size_ft: sizeFt,
      tare_kg: tareKg,
      max_gross_kg: maxGrossKg,
      csc_year: cscYear,
      line_name: lineName,
      grade: sv.grade,
      condition: sv.condition,
      cleanliness: sv.cleanliness,
      seal_no: sv.seal_no,
      slot_code: slotCode,
      tier,
      truck_no: truckNo,
      driver_name: driverName,
      driver_mobile: driverMobile,
      driver_licence: driverLicence,
      transporter_name: transporterName,
      survey_remarks: sv.remarks,
      lift_charge_code: null,
      lift_rate_paise: null,
      lift_gst_pct: null,
      lift_bill_to: null,
    };
  }

  if (!row) return null;

  const header = await loadDepotHeader(row.depot_id as string, userEmail);
  const surveyId = (row.survey_id as string | null) ?? null;
  const visitId = (row.visit_id as string | null) ?? null;

  const photosPromise = (() => {
    const base = supabase
      .from('photos')
      .select('slot_code, thumb_path, storage_path, is_sample')
      .eq('is_current', true);
    if (visitId && surveyId) {
      return base.or(`visit_id.eq.${visitId},owner_id.eq.${surveyId}`).order('created_at');
    }
    if (visitId) {
      return base.eq('visit_id', visitId).order('created_at');
    }
    if (surveyId) {
      return base.eq('owner_id', surveyId).order('created_at');
    }
    return Promise.resolve({ data: [] as Array<Record<string, unknown>>, error: null });
  })();

  const [damagesRes, photosRes, provenanceRes] = await Promise.all([
    surveyId
      ? supabase
          .from('survey_damages')
          .select('face, x, y, damage_code, size_cm, remark')
          .eq('survey_id', surveyId)
          .order('created_at')
      : Promise.resolve({ data: [] as Array<Record<string, unknown>>, error: null }),
    photosPromise,
    visitId
      ? supabase
          .from('gate_transactions')
          .select('source, backup_ref')
          .eq('visit_id', visitId)
          .eq('direction', (row.direction as string) === 'out' ? 'out' : 'in')
          .order('occurred_at', { ascending: false })
          .limit(1)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);

  const gtSource =
    !provenanceRes.error && provenanceRes.data
      ? ((provenanceRes.data as { source?: string | null }).source ?? null)
      : null;
  const gtBackupRef =
    !provenanceRes.error && provenanceRes.data
      ? ((provenanceRes.data as { backup_ref?: string | null }).backup_ref ?? null)
      : null;

  const photosWithUrls = await Promise.all(
    (photosRes.data ?? []).map(async (p) => {
      const storagePath = (p.thumb_path as string | null) ?? (p.storage_path as string | null);
      if (!storagePath) {
        return { slotCode: String(p.slot_code), label: String(p.slot_code), url: null };
      }
      let dataUrl: string | null = null;
      try {
        const { data: blob, error: dlErr } = await supabase.storage
          .from('photos')
          .download(storagePath);
        if (!dlErr && blob) {
          const buf = Buffer.from(await blob.arrayBuffer());
          dataUrl = bufferToSafePdfImageDataUrl(buf);
        }
      } catch {
        dataUrl = null;
      }
      return {
        slotCode: String(p.slot_code).toUpperCase(),
        label: String(p.slot_code),
        url: dataUrl,
        isSample: Boolean(p.is_sample),
      };
    })
  );

  return {
    header,
    direction: (row.direction as 'in' | 'out') === 'out' ? 'out' : 'in',
    gate: String(row.gate ?? 'Gate 1'),
    lane: String(row.lane ?? '1'),
    occurredAt: String(row.occurred_at),
    gatePassNo: (row.gate_pass_no as string | null) ?? null,
    eirNo: (row.eir_no as string | null) ?? null,
    surveyNumber: (row.survey_number as string | null) ?? null,
    surveyMode: (row.survey_mode as string | null) ?? null,
    containerNo: String(row.container_no),
    isoCode: (row.iso_code as string | null) ?? null,
    sizeTypeLabel: (row.size_type_label as string | null) ?? null,
    sizeFt: (row.size_ft as number | null) ?? null,
    tareKg: (row.tare_kg as number | null) ?? null,
    maxGrossKg: (row.max_gross_kg as number | null) ?? null,
    cscYear: (row.csc_year as number | null) ?? null,
    lineName: (row.line_name as string | null) ?? null,
    grade: (row.grade as string | null) ?? null,
    condition: (row.condition as string | null) ?? null,
    cleanliness: (row.cleanliness as string | null) ?? null,
    sealNo: (row.seal_no as string | null) ?? null,
    slotCode: (row.slot_code as string | null) ?? null,
    tier: (row.tier as number | null) ?? null,
    truckNo: (row.truck_no as string | null) ?? null,
    driverName: (row.driver_name as string | null) ?? null,
    driverMobile: (row.driver_mobile as string | null) ?? null,
    driverLicence: (row.driver_licence as string | null) ?? null,
    transporterName: (row.transporter_name as string | null) ?? null,
    returnPartyOrBooking: null,
    remarks: (row.survey_remarks as string | null) ?? null,
    liftChargeCode: (row.lift_charge_code as string | null) ?? null,
    liftRatePaise: row.lift_rate_paise !== null && row.lift_rate_paise !== undefined ? Number(row.lift_rate_paise) : null,
    liftGstPct: row.lift_gst_pct !== null && row.lift_gst_pct !== undefined ? Number(row.lift_gst_pct) : null,
    liftBillTo: (row.lift_bill_to as string | null) ?? null,
    reprint,
    source: gtSource,
    backupRef: gtBackupRef,
    damages: (damagesRes.data ?? []).map((d) => ({
      face: String(d.face ?? 'LEFT'),
      x: d.x !== null && d.x !== undefined ? Number(d.x) : null,
      y: d.y !== null && d.y !== undefined ? Number(d.y) : null,
      damageCode: String(d.damage_code ?? '—'),
      sizeCm: d.size_cm !== null && d.size_cm !== undefined ? Number(d.size_cm) : null,
      remark: String(d.remark ?? ''),
    })),
    photos: photosWithUrls,
  };
}

export async function loadChargesStatementPdfData(
  visitId: string,
  userEmail: string,
  reprint = false
): Promise<ChargesStatementPdfData | null> {
  const supabase = await getSupabaseServerClient();
  const { data: visit, error } = await supabase
    .from('container_visits')
    .select('id, depot_id, in_at, out_at, container:containers(number, iso_code, owner:parties(name))')
    .eq('id', visitId)
    .maybeSingle();
  if (error || !visit) return null;

  const header = await loadDepotHeader(visit.depot_id as string, userEmail);
  const [chargesRes, docRes, estRes] = await Promise.all([
    supabase.from('v_visit_charges').select('*').eq('visit_id', visitId),
    supabase
      .from('documents')
      .select('number')
      .eq('visit_id', visitId)
      .eq('doc_type', 'CHARGES_STATEMENT')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from('estimates')
      .select('id, number, status, price_step, quoted_paise, final_paise, approved_paise, total_paise, price_locked, party:parties(name, gstin)')
      .eq('visit_id', visitId)
      .in('status', ['approved', 'partially_approved'])
      .order('created_at', { ascending: true }),
  ]);

  const container = (visit.container ?? null) as {
    number?: string;
    iso_code?: string | null;
    owner?: { name?: string } | null;
  } | null;

  const baseLines: ChargesStatementPdfData['lines'] = (chargesRes.data ?? []).map((r) => ({
    chargeCode: String(r.charge_code ?? '—'),
    tariffName: (r.tariff_name as string | null) ?? null,
    qty: Number(r.qty ?? 1),
    unit: String(r.unit ?? 'per_box'),
    ratePaise: Number(r.rate_paise ?? 0),
    taxablePaise: Number(r.taxable_paise ?? 0),
    sac: String(r.sac ?? '996719'),
    gstPct: Number(r.gst_pct ?? 18),
    cgstPaise: Number(r.cgst_paise ?? 0),
    sgstPaise: Number(r.sgst_paise ?? 0),
    igstPaise: Number(r.igst_paise ?? 0),
    gstPaise: Number(r.gst_paise ?? 0),
    totalPaise: Number(r.total_paise ?? 0),
    billTo: String(r.bill_to ?? 'party'),
    billToName: (r.bill_to_name as string | null) ?? null,
    billToGstin: (r.bill_to_gstin as string | null) ?? null,
  }));

  // Include approved / invoiced M&R estimates (at locked final_paise) when not already present in v_visit_charges
  // so Gate-Out Charges Statement always reflects M&R work done on the container without double-billing.
  if (!estRes.error && Array.isArray(estRes.data)) {
    const existingMnrRefs = new Set(
      (chargesRes.data ?? [])
        .filter((r) => String(r.charge_code ?? '').toUpperCase().includes('MNR'))
        .map((r) => String(r.reason ?? '').toUpperCase())
        .filter(Boolean)
    );
    const hasAnyMnr = existingMnrRefs.size > 0;
    for (const rawEst of estRes.data) {
      const estNo = String(rawEst.number ?? '');
      if (existingMnrRefs.has(estNo.toUpperCase())) continue;
      // Avoid duplicating legacy unlocked repair.done MNR charges
      if (hasAnyMnr && !rawEst.price_locked) continue;
      const finalAmt = Number(rawEst.final_paise ?? rawEst.approved_paise ?? rawEst.total_paise ?? 0);
      if (finalAmt <= 0) continue;
      const quotedAmt = Number(rawEst.quoted_paise ?? rawEst.total_paise ?? finalAmt);
      const gst = computeLineGstPaise(BigInt(finalAmt), 18, true);
      const partyObj = (Array.isArray(rawEst.party) ? rawEst.party[0] : rawEst.party) as {
        name?: string;
        gstin?: string | null;
      } | null;
      baseLines.push({
        chargeCode: `M&R (${estNo})`,
        tariffName: `Agreed final price (quoted ${formatInrFromPaise(quotedAmt, { showDecimals: false })})`,
        qty: 1,
        unit: 'job',
        ratePaise: finalAmt,
        taxablePaise: finalAmt,
        sac: '998714',
        gstPct: 18,
        cgstPaise: Number(gst.cgstPaise),
        sgstPaise: Number(gst.sgstPaise),
        igstPaise: Number(gst.igstPaise),
        gstPaise: Number(gst.gstPaise),
        totalPaise: Number(gst.totalPaise),
        billTo: 'line',
        billToName: partyObj?.name ?? container?.owner?.name ?? 'Line',
        billToGstin: partyObj?.gstin ?? null,
      });
    }
  }

  return {
    header,
    statementNo: (docRes.data?.number as string | undefined) ?? `CS-DRAFT-${visitId.slice(0, 6).toUpperCase()}`,
    containerNo: container?.number ?? '—',
    isoCode: container?.iso_code ?? null,
    lineName: container?.owner?.name ?? null,
    inAt: (visit.in_at as string | null) ?? null,
    outAt: (visit.out_at as string | null) ?? null,
    dwellDays: visit.in_at ? storageDaysIst(visit.in_at as string, (visit.out_at as string | null) ?? new Date()) : null,
    reprint,
    lines: baseLines,
  };
}

export async function loadEstimatePdfData(
  estimateId: string,
  userEmail: string,
  reprint = false
): Promise<EstimatePdfData | null> {
  const supabase = await getSupabaseServerClient();
  const { data: est, error } = await supabase
    .from('estimates')
    .select(
      'id, depot_id, number, status, price_step, total_paise, quoted_paise, line_offer_paise, counter_paise, final_paise, price_locked, approved_paise, sent_at, decided_at, approval_ref, party:parties(name), visit:container_visits(container:containers(number, iso_code))'
    )
    .eq('id', estimateId)
    .maybeSingle();
  if (error || !est) return null;

  const header = await loadDepotHeader(est.depot_id as string, userEmail);
  const { data: lines } = await supabase
    .from('estimate_lines')
    .select('location_code, component, damage_code, method_code, qty, labour_hrs, labour_paise, material_paise, line_total_paise, payer, line_status')
    .eq('estimate_id', estimateId)
    .order('created_at');

  const visit = (est.visit ?? null) as { container?: { number?: string; iso_code?: string | null } | null } | null;
  const party = (est.party ?? null) as { name?: string } | null;

  return {
    header,
    estimateNo: est.number as string,
    status: est.status as string,
    priceStep: (est.price_step as string | null) ?? null,
    containerNo: visit?.container?.number ?? '—',
    isoCode: visit?.container?.iso_code ?? null,
    partyName: party?.name ?? null,
    totalPaise: Number(est.total_paise ?? 0),
    quotedPaise: est.quoted_paise !== null && est.quoted_paise !== undefined ? Number(est.quoted_paise) : null,
    lineOfferPaise: est.line_offer_paise !== null && est.line_offer_paise !== undefined ? Number(est.line_offer_paise) : null,
    counterPaise: est.counter_paise !== null && est.counter_paise !== undefined ? Number(est.counter_paise) : null,
    finalPaise: est.final_paise !== null && est.final_paise !== undefined ? Number(est.final_paise) : null,
    priceLocked: Boolean(est.price_locked),
    approvedPaise: Number(est.approved_paise ?? 0),
    sentAt: (est.sent_at as string | null) ?? null,
    decidedAt: (est.decided_at as string | null) ?? null,
    approvalRef: (est.approval_ref as string | null) ?? null,
    finalTypedBy:
      typeof est.approval_ref === 'string' && est.approval_ref.toLowerCase().startsWith('final price typed by ')
        ? est.approval_ref
        : null,
    reprint,
    lines: (lines ?? []).map((l) => ({
      locationCode: String(l.location_code ?? '—'),
      component: String(l.component ?? ''),
      damageCode: String(l.damage_code ?? ''),
      methodCode: String(l.method_code ?? ''),
      qty: Number(l.qty ?? 1),
      labourHrs: Number(l.labour_hrs ?? 0),
      labourPaise: Number(l.labour_paise ?? 0),
      materialPaise: Number(l.material_paise ?? 0),
      lineTotalPaise: Number(l.line_total_paise ?? 0),
      payer: String(l.payer ?? 'line'),
      lineStatus: String(l.line_status ?? 'pending'),
    })),
  };
}

export async function loadCleaningCertPdfData(
  washJobId: string,
  userEmail: string,
  reprint = false
): Promise<CleaningCertPdfData | null> {
  const supabase = await getSupabaseServerClient();
  const { data: job, error } = await supabase
    .from('wash_jobs')
    .select(
      'id, depot_id, wash_type_code, before_grade, after_grade, started_at, done_at, certificate_no, visit:container_visits(container:containers(number, iso_code, owner:parties(name)))'
    )
    .eq('id', washJobId)
    .maybeSingle();
  if (error || !job) return null;

  const header = await loadDepotHeader(job.depot_id as string, userEmail);
  const { data: wt } = await supabase
    .from('wash_types')
    .select('name')
    .eq('depot_id', job.depot_id as string)
    .eq('code', job.wash_type_code as string)
    .maybeSingle();

  const visit = (job.visit ?? null) as {
    container?: { number?: string; iso_code?: string | null; owner?: { name?: string } | null } | null;
  } | null;

  return {
    header,
    certificateNo: (job.certificate_no as string | null) ?? `CC-PENDING-${washJobId.slice(0, 6).toUpperCase()}`,
    containerNo: visit?.container?.number ?? '—',
    isoCode: visit?.container?.iso_code ?? null,
    lineName: visit?.container?.owner?.name ?? null,
    washTypeCode: String(job.wash_type_code),
    washTypeName: (wt?.name as string | null) ?? null,
    beforeGrade: (job.before_grade as string | null) ?? null,
    afterGrade: (job.after_grade as string | null) ?? null,
    startedAt: (job.started_at as string | null) ?? null,
    doneAt: (job.done_at as string | null) ?? null,
    reprint,
  };
}

export async function loadPtiCertPdfData(
  ptiId: string,
  userEmail: string,
  reprint = false
): Promise<PtiCertPdfData | null> {
  const supabase = await getSupabaseServerClient();
  const { data: pti, error } = await supabase
    .from('pti_checks')
    .select(
      'id, depot_id, unit_make, set_point_c, supply_air_c, return_air_c, alarms, result, certificate_no, checked_at, visit:container_visits(container:containers(number, iso_code, owner:parties(name)))'
    )
    .eq('id', ptiId)
    .maybeSingle();
  if (error || !pti) return null;

  const header = await loadDepotHeader(pti.depot_id as string, userEmail);
  const visit = (pti.visit ?? null) as {
    container?: { number?: string; iso_code?: string | null; owner?: { name?: string } | null } | null;
  } | null;

  return {
    header,
    certificateNo: (pti.certificate_no as string | null) ?? `PTI-PENDING-${ptiId.slice(0, 6).toUpperCase()}`,
    containerNo: visit?.container?.number ?? '—',
    isoCode: visit?.container?.iso_code ?? null,
    lineName: visit?.container?.owner?.name ?? null,
    unitMake: String(pti.unit_make ?? '—'),
    setPointC: pti.set_point_c !== null && pti.set_point_c !== undefined ? Number(pti.set_point_c) : null,
    supplyAirC: pti.supply_air_c !== null && pti.supply_air_c !== undefined ? Number(pti.supply_air_c) : null,
    returnAirC: pti.return_air_c !== null && pti.return_air_c !== undefined ? Number(pti.return_air_c) : null,
    alarms: String(pti.alarms ?? ''),
    result: String(pti.result ?? 'pass'),
    checkedAt: String(pti.checked_at),
    reprint,
  };
}

export async function loadInvoicePdfData(
  invoiceId: string,
  userEmail: string,
  reprint = false
): Promise<TaxInvoicePdfData | null> {
  const supabase = await getSupabaseServerClient();
  const { data: inv, error } = await supabase
    .from('invoices')
    .select(
      'id, depot_id, number, fy, kind, status, finalised_at, due_date, period_from, period_to, place_of_supply, taxable_paise, cgst_paise, sgst_paise, igst_paise, round_off_paise, total_paise, irn, ack_no, ack_at, signed_qr, party:parties(name, gstin, state_code, address)'
    )
    .eq('id', invoiceId)
    .maybeSingle();
  if (error || !inv) return null;

  const header = await loadDepotHeader(inv.depot_id as string, userEmail);
  const { data: lines } = await supabase
    .from('invoice_lines')
    .select('description, quoted_paise, sac, qty, rate_paise, taxable_paise, gst_pct, cgst_paise, sgst_paise, igst_paise, total_paise')
    .eq('invoice_id', invoiceId)
    .order('created_at');

  const party = (inv.party ?? null) as {
    name?: string;
    gstin?: string | null;
    state_code?: string;
    address?: string;
  } | null;

  return {
    header,
    kind: (inv.kind as 'tax' | 'cash' | 'credit_note') ?? 'tax',
    number: (inv.number as string | null) ?? `DRAFT-${invoiceId.slice(0, 6).toUpperCase()}`,
    fy: String(inv.fy),
    status: String(inv.status),
    finalisedAt: (inv.finalised_at as string | null) ?? null,
    dueDate: (inv.due_date as string | null) ?? null,
    periodFrom: (inv.period_from as string | null) ?? null,
    periodTo: (inv.period_to as string | null) ?? null,
    buyerName: party?.name ?? '—',
    buyerGstin: party?.gstin ?? null,
    buyerStateCode: party?.state_code ?? String(inv.place_of_supply),
    buyerAddress: party?.address ?? '',
    placeOfSupply: String(inv.place_of_supply),
    taxablePaise: Number(inv.taxable_paise ?? 0),
    cgstPaise: Number(inv.cgst_paise ?? 0),
    sgstPaise: Number(inv.sgst_paise ?? 0),
    igstPaise: Number(inv.igst_paise ?? 0),
    roundOffPaise: Number(inv.round_off_paise ?? 0),
    totalPaise: Number(inv.total_paise ?? 0),
    irn: (inv.irn as string | null) ?? null,
    ackNo: (inv.ack_no as string | null) ?? null,
    ackAt: (inv.ack_at as string | null) ?? null,
    signedQr: (inv.signed_qr as string | null) ?? null,
    reprint,
    lines: (lines ?? []).map((l) => ({
      description: String(l.description ?? '—'),
      quotedPaise: l.quoted_paise !== null && l.quoted_paise !== undefined ? Number(l.quoted_paise) : null,
      sac: String(l.sac ?? '996719'),
      qty: Number(l.qty ?? 1),
      ratePaise: Number(l.rate_paise ?? 0),
      taxablePaise: Number(l.taxable_paise ?? 0),
      gstPct: Number(l.gst_pct ?? 18),
      cgstPaise: Number(l.cgst_paise ?? 0),
      sgstPaise: Number(l.sgst_paise ?? 0),
      igstPaise: Number(l.igst_paise ?? 0),
      totalPaise: Number(l.total_paise ?? 0),
    })),
  };
}

export async function loadReleaseOrderPdfData(
  roId: string,
  userEmail: string,
  reprint = false
): Promise<ReleaseOrderPdfData | null> {
  const supabase = await getSupabaseServerClient();
  const { data: ro, error } = await supabase
    .from('release_orders')
    .select(
      'id, depot_id, number, booking_no, vessel, voyage, pod, valid_till, status, line:parties!release_orders_line_id_fkey(name), exporter:parties!release_orders_exporter_id_fkey(name), lines:release_order_lines(size_type, grade, qty, issued)'
    )
    .eq('id', roId)
    .maybeSingle();
  if (error || !ro) return null;

  const header = await loadDepotHeader(ro.depot_id as string, userEmail);
  const line = (ro.line ?? null) as { name?: string } | null;
  const exporter = (ro.exporter ?? null) as { name?: string } | null;
  const roLines = (ro.lines ?? []) as Array<{ size_type: string; grade: string; qty: number; issued: number }>;

  return {
    header,
    number: String(ro.number),
    bookingNo: String(ro.booking_no ?? ''),
    lineName: line?.name ?? '—',
    exporterName: exporter?.name ?? null,
    vessel: (ro.vessel as string | null) ?? null,
    voyage: (ro.voyage as string | null) ?? null,
    pod: (ro.pod as string | null) ?? null,
    validTill: String(ro.valid_till),
    status: String(ro.status),
    reprint,
    lines: roLines.map((l) => ({
      sizeType: l.size_type,
      grade: l.grade,
      qty: l.qty,
      issued: l.issued,
    })),
    allocatedBoxes: [],
  };
}

export async function loadReleaseLetterPdfData(
  identifier: string,
  userEmail: string
): Promise<{ data: ReleaseLetterPdfData; depotId: string; pdfPath: string | null } | null> {
  const supabase = await getSupabaseServerClient();
  const baseQuery = supabase
    .from('release_letters')
    .select(
      'id, depot_id, number, status, letterhead_kind, line_id, to_name, to_address, release_to_name, charges_by_name, letter_date, valid_till, subject, body, closing, signatory_name, signatory_designation, show_location, pdf_path, line:parties!release_letters_line_id_fkey(name, short_name, address, gstin, contacts), release_to:parties!release_letters_release_to_party_id_fkey(name), charges_by:parties!release_letters_charges_by_party_id_fkey(name), lines:release_letter_lines(id, sort_no, type_code_printed, depot_name_printed, slot_code_printed, container:containers(number, iso_code))'
    );

  const { data: rl, error } = await (UUID_RE.test(identifier)
    ? baseQuery.eq('id', identifier)
    : baseQuery.eq('number', identifier)
  ).maybeSingle();

  if (error || !rl) return null;

  const depotId = String(rl.depot_id);
  const [header, depotRes] = await Promise.all([
    loadDepotHeader(depotId, userEmail),
    supabase.from('depots').select('settings').eq('id', depotId).maybeSingle(),
  ]);

  const rawSettings = ((depotRes.data?.settings ?? {}) as Record<string, unknown>).release_letter;
  const rlSettings = normalizeReleaseLetterSettings(rawSettings);

  const lineRel = (Array.isArray(rl.line) ? rl.line[0] : rl.line) as {
    name?: string;
    short_name?: string | null;
    address?: string | null;
    gstin?: string | null;
    contacts?: Array<{ phone?: string; email?: string }> | null;
  } | null;

  const firstContact = Array.isArray(lineRel?.contacts) ? lineRel.contacts[0] : null;
  const releaseToRel = (Array.isArray(rl.release_to) ? rl.release_to[0] : rl.release_to) as { name?: string } | null;
  const chargesByRel = (Array.isArray(rl.charges_by) ? rl.charges_by[0] : rl.charges_by) as { name?: string } | null;

  const rawLines = (rl.lines ?? []) as Array<{
    sort_no: number;
    type_code_printed: string;
    depot_name_printed: string;
    slot_code_printed: string | null;
    container: { number?: string; iso_code?: string | null } | Array<{ number?: string; iso_code?: string | null }> | null;
  }>;

  const lines = rawLines
    .slice()
    .sort((a, b) => a.sort_no - b.sort_no)
    .map((l, idx) => {
      const cObj = (Array.isArray(l.container) ? l.container[0] : l.container) as {
        number?: string;
        iso_code?: string | null;
      } | null;
      return {
        sortNo: idx + 1,
        containerNo: cleanOptionalText(cObj?.number),
        typeCode:
          cleanOptionalText(l.type_code_printed) ||
          mapContainerTypeToShortCode(cObj?.iso_code, rlSettings.typeCodeMap),
        status: 'MTY' as const,
        slotCode: cleanOptionalText(l.slot_code_printed) || null,
        depotName: cleanOptionalText(l.depot_name_printed) || header.depotName.toUpperCase(),
      };
    });

  const data: ReleaseLetterPdfData = {
    header,
    id: String(rl.id),
    number: cleanOptionalText(rl.number) || null,
    status: (rl.status as ReleaseLetterPdfData['status']) ?? 'draft',
    letterheadKind: rl.letterhead_kind === 'line' ? 'line' : 'company',
    lineHeader:
      rl.letterhead_kind === 'line' && lineRel?.name
        ? {
            name: cleanOptionalText(lineRel.name),
            shortName: cleanOptionalText(lineRel.short_name) || null,
            address: cleanOptionalText(lineRel.address),
            phone: cleanOptionalText(firstContact?.phone) || null,
            email: cleanOptionalText(firstContact?.email) || null,
            gstin: cleanOptionalText(lineRel.gstin) || null,
          }
        : null,
    printRefLine: rlSettings.printRefLine,
    toName: cleanOptionalText(rl.to_name),
    toAddress: cleanOptionalText(rl.to_address),
    releaseToName: cleanOptionalText(rl.release_to_name) || cleanOptionalText(releaseToRel?.name),
    chargesByName: cleanOptionalText(rl.charges_by_name) || cleanOptionalText(chargesByRel?.name),
    letterDate: cleanOptionalText(rl.letter_date),
    validTill: cleanOptionalText(rl.valid_till) || null,
    subject: cleanOptionalText(rl.subject),
    body: cleanOptionalText(rl.body),
    closing: cleanOptionalText(rl.closing),
    signatoryName: cleanOptionalText(rl.signatory_name) || rlSettings.signatoryName,
    signatoryDesignation:
      cleanOptionalText(rl.signatory_designation) || rlSettings.signatoryDesignation,
    stampDataUrl: rl.letterhead_kind === 'company' ? rlSettings.stampDataUrl : null,
    signatureDataUrl: rl.letterhead_kind === 'company' ? rlSettings.signatureDataUrl : null,
    showLocation: Boolean(rl.show_location),
    lines,
  };

  return {
    data,
    depotId,
    pdfPath: cleanOptionalText(rl.pdf_path) || null,
  };
}
