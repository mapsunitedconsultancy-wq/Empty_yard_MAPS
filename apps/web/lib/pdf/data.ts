// Server-side RLS-scoped read-model loaders for PDF routes.
// Uses getSupabaseServerClient() (user cookie session — ZERO service role key).

import { getSupabaseServerClient } from '@/lib/supabase/server';
import { storageDaysIst } from '@/lib/domain/dates';
import type {
  ChargesStatementPdfData,
  CleaningCertPdfData,
  DepotPrintHeader,
  EstimatePdfData,
  GateDocPdfData,
  PtiCertPdfData,
  ReleaseOrderPdfData,
  TaxInvoicePdfData,
} from './types';

async function loadDepotHeader(depotId: string, userEmail: string): Promise<DepotPrintHeader> {
  const supabase = await getSupabaseServerClient();
  const { data: depot, error: dErr } = await supabase
    .from('depots')
    .select('id, code, name, address, gstin, state_code, published_app_url, settings, company_id')
    .eq('id', depotId)
    .single();
  if (dErr || !depot) throw new Error('Depot not found or unauthorized');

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
  } else {
    query = query.or(`survey_id.eq.${identifier},survey_number.eq.${identifier}`);
  }

  const { data: row, error } = await query.order('occurred_at', { ascending: false }).limit(1).maybeSingle();
  if (error || !row) return null;

  const header = await loadDepotHeader(row.depot_id as string, userEmail);
  const surveyId = (row.survey_id as string | null) ?? null;

  const [damagesRes, photosRes] = await Promise.all([
    surveyId
      ? supabase
          .from('survey_damages')
          .select('face, x, y, damage_code, size_cm, remark')
          .eq('survey_id', surveyId)
          .order('created_at')
      : Promise.resolve({ data: [] as Array<Record<string, unknown>>, error: null }),
    supabase
      .from('photos')
      .select('slot_code, thumb_path, storage_path')
      .eq('visit_id', row.visit_id as string)
      .order('created_at'),
  ]);

  const photosWithUrls = await Promise.all(
    (photosRes.data ?? []).map(async (p) => {
      const storagePath = (p.thumb_path as string | null) ?? (p.storage_path as string | null);
      if (!storagePath) return { slotCode: String(p.slot_code), label: String(p.slot_code), url: null };
      const { data: signed } = await supabase.storage.from('photos').createSignedUrl(storagePath, 300);
      return {
        slotCode: String(p.slot_code).toUpperCase(),
        label: String(p.slot_code),
        url: signed?.signedUrl ?? null,
        isSample: header.isDemo,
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
  const [chargesRes, docRes] = await Promise.all([
    supabase.from('v_visit_charges').select('*').eq('visit_id', visitId),
    supabase
      .from('documents')
      .select('number')
      .eq('visit_id', visitId)
      .eq('doc_type', 'CHARGES_STATEMENT')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  const container = (visit.container ?? null) as {
    number?: string;
    iso_code?: string | null;
    owner?: { name?: string } | null;
  } | null;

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
    lines: (chargesRes.data ?? []).map((r) => ({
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
    })),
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
      'id, depot_id, number, status, total_paise, approved_paise, sent_at, decided_at, approval_ref, party:parties(name), visit:container_visits(container:containers(number, iso_code))'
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
    containerNo: visit?.container?.number ?? '—',
    isoCode: visit?.container?.iso_code ?? null,
    partyName: party?.name ?? null,
    totalPaise: Number(est.total_paise ?? 0),
    approvedPaise: Number(est.approved_paise ?? 0),
    sentAt: (est.sent_at as string | null) ?? null,
    decidedAt: (est.decided_at as string | null) ?? null,
    approvalRef: (est.approval_ref as string | null) ?? null,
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
    .select('description, sac, qty, rate_paise, taxable_paise, gst_pct, cgst_paise, sgst_paise, igst_paise, total_paise')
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
