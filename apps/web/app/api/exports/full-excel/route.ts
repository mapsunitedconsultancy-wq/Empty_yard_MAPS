import { NextResponse, type NextRequest } from 'next/server';
import { isSurveyorOnlyRole } from '@/lib/domain/roles';
import {
  buildFullDepotExcelBuffer,
  type ExcelSheetDataset,
} from '@/lib/server/full-excel';
import { getSupabaseServerClient } from '@/lib/supabase/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_ROWS_PER_SHEET = 5_000;

interface TableSpec {
  name: string;
  label: string;
  table: string;
  orderBy?: string;
}

const EXPORT_TABLES: readonly TableSpec[] = [
  { name: 'Empty Stock', label: 'Daily Empty Stock (v_report_daily_stock)', table: 'v_report_daily_stock', orderBy: 'in_at' },
  { name: 'Containers', label: 'Containers Master', table: 'containers', orderBy: 'created_at' },
  { name: 'Visits', label: 'Container Visits', table: 'container_visits', orderBy: 'in_at' },
  { name: 'Gate Transactions', label: 'Gate In / Out Transactions', table: 'gate_transactions', orderBy: 'occurred_at' },
  { name: 'Pre-Advice', label: 'Pre-Advices & Appointments', table: 'pre_advices', orderBy: 'created_at' },
  { name: 'Surveys', label: 'Surveys (Gate-In / Gate-Out / Re-insp)', table: 'surveys', orderBy: 'occurred_at' },
  { name: 'Survey Damages', label: 'Survey Damage Marks', table: 'survey_damages', orderBy: 'created_at' },
  { name: 'Washing Jobs', label: 'Washing & Cleaning Jobs', table: 'wash_jobs', orderBy: 'created_at' },
  { name: 'M&R Estimates', label: 'M&R Estimates', table: 'estimates', orderBy: 'created_at' },
  { name: 'Estimate Lines', label: 'M&R Estimate Line Items', table: 'estimate_lines', orderBy: 'created_at' },
  { name: 'Repair Jobs', label: 'Repair Jobs', table: 'repair_jobs', orderBy: 'created_at' },
  { name: 'Reefer PTI', label: 'Reefer PTI Checks', table: 'pti_checks', orderBy: 'checked_at' },
  { name: 'Release Orders', label: 'Release Orders', table: 'release_orders', orderBy: 'created_at' },
  { name: 'Release Letters', label: 'Release Letters', table: 'release_letters', orderBy: 'created_at' },
  { name: 'Charges', label: 'Charges Ledger', table: 'charges', orderBy: 'created_at' },
  { name: 'Invoices', label: 'Tax Invoices & Credit Notes', table: 'invoices', orderBy: 'created_at' },
  { name: 'Payments', label: 'Collections & Payments', table: 'payments', orderBy: 'created_at' },
  { name: 'LOLO Register', label: 'LOLO Register (v_report_lolo_register)', table: 'v_report_lolo_register', orderBy: 'charge_date_ist' },
  { name: 'Parties', label: 'Parties (Lines, Exporters, Transporters)', table: 'parties', orderBy: 'name' },
  { name: 'Tariffs', label: 'Tariff Master Headers', table: 'tariffs', orderBy: 'name' },
  { name: 'Tariff Rates', label: 'Tariff Charge Rates', table: 'tariff_rates', orderBy: 'charge_code' },
  { name: 'Contracts', label: 'Line Contracts', table: 'contracts', orderBy: 'created_at' },
  { name: 'Wash Types', label: 'Wash Types Master', table: 'wash_types', orderBy: 'code' },
  { name: 'Damage Codes', label: 'Damage Codes Master', table: 'damage_codes', orderBy: 'code' },
  { name: 'Repair Methods', label: 'Repair Methods Master', table: 'repair_methods', orderBy: 'code' },
  { name: 'Equipment', label: 'Yard Equipment', table: 'equipment', orderBy: 'code' },
  { name: 'Work Orders', label: 'Equipment Work Orders', table: 'work_orders', orderBy: 'created_at' },
  { name: 'Documents', label: 'Documents Register', table: 'documents', orderBy: 'created_at' },
  { name: 'EDI Messages', label: 'EDI Messages (CODECO / COPARN)', table: 'edi_messages', orderBy: 'created_at' },
];

/**
 * Full depot software data export as a styled multi-sheet Excel (.xlsx) workbook.
 * Strictly authenticated via cookie session + RLS (ZERO service role key).
 */
export async function GET(request: NextRequest) {
  const supabase = await getSupabaseServerClient();
  const { data: userData, error: userErr } = await supabase.auth.getUser();
  if (userErr || !userData.user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  const depotId = request.nextUrl.searchParams.get('depotId')?.trim() ?? '';
  if (!UUID_RE.test(depotId)) {
    return NextResponse.json({ error: 'Valid depotId query parameter is required.' }, { status: 400 });
  }

  const { data: membership } = await supabase
    .from('memberships')
    .select('role, depot:depots(id, name, code)')
    .eq('user_id', userData.user.id)
    .eq('depot_id', depotId)
    .eq('active', true)
    .maybeSingle();

  if (!membership) {
    return NextResponse.json({ error: 'You do not have access to this depot.' }, { status: 403 });
  }

  if (isSurveyorOnlyRole(String(membership.role ?? ''))) {
    return NextResponse.json(
      { error: 'Full depot Excel export is restricted to desk/admin roles.' },
      { status: 403 }
    );
  }

  const depotObj = (Array.isArray(membership.depot) ? membership.depot[0] : membership.depot) as {
    name?: string;
    code?: string;
  } | null;
  const depotName = depotObj?.name ?? 'Empty Yard Depot';
  const depotCode = depotObj?.code ?? depotId.slice(0, 8).toUpperCase();

  // Fetch sheets in bounded concurrent batches so Postgres & serverless stay responsive.
  const datasets: ExcelSheetDataset[] = [];
  const BATCH_SIZE = 6;
  for (let i = 0; i < EXPORT_TABLES.length; i += BATCH_SIZE) {
    const batch = EXPORT_TABLES.slice(i, i + BATCH_SIZE);
    const settled = await Promise.all(
      batch.map(async (spec): Promise<ExcelSheetDataset> => {
        let q = supabase
          .from(spec.table)
          .select('*')
          .eq('depot_id', depotId)
          .limit(MAX_ROWS_PER_SHEET);
        if (spec.orderBy) {
          q = q.order(spec.orderBy, { ascending: false });
        }
        const { data, error } = await q;
        if (error) {
          // Retry once without ordering if a view/table lacks the optional sort column.
          const retry = await supabase
            .from(spec.table)
            .select('*')
            .eq('depot_id', depotId)
            .limit(MAX_ROWS_PER_SHEET);
          if (retry.error) {
            return {
              name: spec.name,
              label: spec.label,
              rows: [],
              error: retry.error.message,
            };
          }
          return {
            name: spec.name,
            label: spec.label,
            rows: (retry.data ?? []) as Array<Record<string, unknown>>,
          };
        }
        return {
          name: spec.name,
          label: spec.label,
          rows: (data ?? []) as Array<Record<string, unknown>>,
        };
      })
    );
    datasets.push(...settled);
  }

  const exportedAtIso = new Date().toISOString();
  const buffer = await buildFullDepotExcelBuffer(
    {
      depotName,
      depotCode,
      exportedBy: userData.user.email ?? userData.user.id.slice(0, 8),
      exportedAtIso,
    },
    datasets
  );

  const safeCode = depotCode.replace(/[^A-Za-z0-9_-]/g, '_');
  const datePart = exportedAtIso.slice(0, 10);
  const filename = `${safeCode}_full_data_${datePart}.xlsx`;

  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      'Content-Type':
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
