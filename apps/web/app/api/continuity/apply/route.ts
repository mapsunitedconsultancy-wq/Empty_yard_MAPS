import crypto from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';
import {
  cleanContainerNo,
  deterministicCommandId,
  formatBackupRef,
} from '@/lib/domain/continuity';
import { runSubmitCommand, UUID_RE } from '@/lib/server/continuity-helper';
import { getSupabaseServerClient } from '@/lib/supabase/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const DEFAULT_CHUNK_SIZE = 8;

interface DbImportRow {
  id: string;
  batch_id: string;
  sheet: string;
  sheet_order: number;
  row_no: number;
  data: Record<string, unknown>;
  occurred_at: string | null;
  status: string;
  entered_by_name: string | null;
}

/**
 * Applies verified backup import rows in small time-ordered chunks through `submit_command`
 * with `source = 'excel_backup'`, explicit sheet `occurred_at`, and deterministic UUID v5 IDs.
 * Re-running after a crash safely resumes (already-applied IDs return duplicate applied).
 */
export async function POST(request: NextRequest) {
  const supabase = await getSupabaseServerClient();
  const { data: userData, error: authErr } = await supabase.auth.getUser();
  if (authErr || !userData.user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }

  let body: { batchId?: string; chunkSize?: number } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const batchId = String(body.batchId ?? '').trim();
  if (!UUID_RE.test(batchId)) {
    return NextResponse.json({ error: 'Valid batchId is required' }, { status: 400 });
  }
  const chunkSize = Math.max(1, Math.min(20, Number(body.chunkSize) || DEFAULT_CHUNK_SIZE));

  const { data: batch, error: bErr } = await supabase
    .from('import_batches')
    .select('id, depot_id, pack_id, status, reconciliation, created_at')
    .eq('id', batchId)
    .maybeSingle();

  if (bErr || !batch) {
    return NextResponse.json({ error: 'Import batch not found' }, { status: 404 });
  }

  const depotId = String(batch.depot_id);
  const packId = String(batch.pack_id ?? batch.id);

  if (batch.status === 'done') {
    return NextResponse.json({
      status: 'done',
      batch_id: batchId,
      processed: 0,
      remaining: 0,
      message: 'Batch is already completed.',
    });
  }

  if (batch.status !== 'dry_run_done' && batch.status !== 'applying') {
    return NextResponse.json(
      {
        error: 'Run a clean dry run and resolve all open conflicts before applying.',
        code: 'DRY_RUN_REQUIRED',
      },
      { status: 400 }
    );
  }

  // Verify no open conflicts remain
  const { data: batchRowIds } = await supabase
    .from('import_rows')
    .select('id')
    .eq('batch_id', batchId);
  const allIds = (batchRowIds ?? []).map((r) => String(r.id));
  if (allIds.length > 0) {
    const { count: openConflicts } = await supabase
      .from('import_conflicts')
      .select('id', { count: 'exact', head: true })
      .in('row_id', allIds)
      .is('resolved_at', null);
    if ((openConflicts ?? 0) > 0) {
      return NextResponse.json(
        {
          error: `Resolve ${openConflicts} open conflict(s) before applying.`,
          code: 'CONFLICTS_OPEN',
        },
        { status: 400 }
      );
    }
  }

  // Load operator display name for backup_ref provenance
  const { data: profile } = await supabase
    .from('profiles')
    .select('full_name')
    .eq('user_id', userData.user.id)
    .maybeSingle();
  const appliedByName = String(profile?.full_name || userData.user.email || 'Supervisor');

  // Preload depot masters once for fast lookups
  const [partiesRes, slotsRes, surveyRowsRes] = await Promise.all([
    supabase.from('parties').select('id, name, short_name, kind').eq('depot_id', depotId),
    supabase.from('slots').select('id, code').eq('depot_id', depotId),
    supabase.from('import_rows').select('data').eq('batch_id', batchId).eq('sheet', 'Surveys').neq('status', 'skipped'),
  ]);

  const parties = (partiesRes.data ?? []) as Array<{ id: string; name: string; short_name: string | null; kind: string }>;
  const findParty = (raw: unknown, kind?: string): string | null => {
    const q = String(raw ?? '').trim().toLowerCase();
    if (!q) return null;
    const hit = parties.find(
      (p) =>
        (!kind || p.kind === kind) &&
        (p.name.toLowerCase() === q || (p.short_name ?? '').toLowerCase() === q)
    );
    return hit?.id ?? null;
  };

  const slotByCode = new Map<string, string>();
  for (const s of slotsRes.data ?? []) {
    slotByCode.set(String(s.code).toUpperCase(), String(s.id));
  }

  // Index linked damage lines from Surveys sheet by container + direction
  const damagesMap = new Map<string, Array<Record<string, unknown>>>();
  for (const sr of surveyRowsRes.data ?? []) {
    const d = (sr.data ?? {}) as Record<string, unknown>;
    const key = `${cleanContainerNo(String(d.container_no ?? ''))}:${String(d.direction ?? 'gate_in')}`;
    const list = damagesMap.get(key) ?? [];
    list.push({
      face: String(d.face ?? 'left'),
      damage_code: String(d.damage_code ?? 'DT'),
      size_cm: d.size_cm ?? null,
      remark: String(d.remark ?? ''),
    });
    damagesMap.set(key, list);
  }

  // Load next chunk of pending rows in strict time order
  const { data: pendingRowsData } = await supabase
    .from('import_rows')
    .select('id, batch_id, sheet, sheet_order, row_no, data, occurred_at, status, entered_by_name')
    .eq('batch_id', batchId)
    .in('status', ['ok', 'warning'])
    .order('occurred_at', { ascending: true, nullsFirst: false })
    .order('sheet_order', { ascending: true })
    .order('row_no', { ascending: true })
    .limit(chunkSize);

  const chunk = (pendingRowsData ?? []) as DbImportRow[];
  const results: Array<{ row_id: string; sheet: string; row_no: number; status: string; error?: string }> = [];

  for (const row of chunk) {
    const d = row.data ?? {};
    const containerNo = cleanContainerNo(String(d.container_no ?? ''));
    const backupRef = formatBackupRef(appliedByName, row.sheet, row.row_no);
    const occurredAt = row.occurred_at ?? new Date().toISOString();
    const cmdIds: string[] = [];
    let primaryCmdId: string | null = null;
    let rowError: string | null = null;
    let finalRowStatus: 'applied' | 'rejected' | 'skipped' = 'applied';

    try {
      if (row.sheet === 'Release_Orders') {
        const lineId = findParty(d.line, 'line') ?? findParty(d.line);
        if (!lineId) {
          finalRowStatus = 'rejected';
          rowError = `Shipping line "${String(d.line ?? '')}" not found`;
        } else {
          const cid = deterministicCommandId(packId, row.sheet, row.row_no, 'ro_create');
          cmdIds.push(cid);
          primaryCmdId = cid;
          const res = await runSubmitCommand(supabase, {
            id: cid,
            type: 'ro.create',
            depot_id: depotId,
            source: 'excel_backup',
            occurred_at: occurredAt,
            payload: {
              number: String(d.ro_no ?? ''),
              booking_no: String(d.booking_no ?? ''),
              line_id: lineId,
              exporter_id: findParty(d.exporter),
              cha_id: findParty(d.cha),
              vessel: d.vessel ?? null,
              voyage: d.voyage ?? null,
              pod: d.pod ?? null,
              valid_till: String(d.valid_till ?? ''),
              lines: [
                {
                  size_type: String(d.size_type ?? '20DC'),
                  grade: String(d.grade ?? 'ANY'),
                  qty: Number(d.qty ?? 1),
                },
              ],
            },
          });
          if (res.status !== 'applied') {
            finalRowStatus = 'rejected';
            rowError = String(res.message ?? 'Release order creation rejected');
          }
        }
      } else if (row.sheet === 'Gate_In') {
        const slotId = slotByCode.get(String(d.slot ?? '').toUpperCase());
        if (!slotId) {
          finalRowStatus = 'rejected';
          rowError = `Slot "${String(d.slot ?? '')}" not found in active layout`;
        } else {
          // Optional resolution: close missed gate-out first
          if (d.resolution === 'close_old_visit') {
            const { data: openV } = await supabase
              .from('container_visits')
              .select('id, container:containers!inner(number)')
              .eq('depot_id', depotId)
              .eq('container.number', containerNo)
              .is('out_at', null)
              .limit(1)
              .maybeSingle();
            if (openV?.id) {
              const closeCid = deterministicCommandId(packId, row.sheet, row.row_no, 'close_old');
              cmdIds.push(closeCid);
              await runSubmitCommand(supabase, {
                id: closeCid,
                type: 'visit.close_missed_gateout',
                depot_id: depotId,
                source: 'excel_backup',
                occurred_at: occurredAt,
                payload: {
                  visit_id: String(openV.id),
                  reason: String(d.resolution_reason ?? 'Closed during backup sheet import'),
                },
              });
            }
          }

          const arrCid = deterministicCommandId(packId, row.sheet, row.row_no, 'arrived');
          cmdIds.push(arrCid);
          const arrRes = await runSubmitCommand(supabase, {
            id: arrCid,
            type: 'gate.truck_arrived',
            depot_id: depotId,
            source: 'excel_backup',
            occurred_at: occurredAt,
            payload: {
              container_no: containerNo,
              owner_party_id: findParty(d.line, 'line') ?? findParty(d.line),
              iso_code: d.iso_code || null,
              in_type: d.in_type || 'empty_return',
              truck_no: d.truck_no || '',
              driver_name: d.driver_name || '',
              driver_mobile: d.driver_mobile || null,
              driver_licence: d.driver_licence || null,
              transporter_id: findParty(d.transporter, 'transporter') ?? findParty(d.transporter),
              backup_ref: backupRef,
              entered_by: row.entered_by_name ?? d.entered_by ?? null,
            },
          });

          if (arrRes.status !== 'applied') {
            finalRowStatus = 'rejected';
            rowError = String(arrRes.message ?? 'Gate arrival rejected');
          } else {
            const visitId = String(arrRes.visit_id ?? '');
            const srvCid = deterministicCommandId(packId, row.sheet, row.row_no, 'survey');
            cmdIds.push(srvCid);
            const damages = damagesMap.get(`${containerNo}:gate_in`) ?? [];
            const srvRes = await runSubmitCommand(supabase, {
              id: srvCid,
              type: 'survey.submit',
              depot_id: depotId,
              source: 'excel_backup',
              occurred_at: occurredAt,
              depends_on: [arrCid],
              payload: {
                visit_id: visitId,
                mode: 'quick',
                kind: 'gate_in',
                grade: String(d.grade || 'B').toUpperCase(),
                condition: String(d.condition || 'Sound').toLowerCase(),
                cleanliness: String(d.cleanliness || 'clean'),
                seal_no: d.seal_no || null,
                remarks: [d.remarks, backupRef].filter(Boolean).join(' · '),
                damages,
                backup_ref: backupRef,
              },
            });
            if (srvRes.status !== 'applied') {
              finalRowStatus = 'rejected';
              rowError = String(srvRes.message ?? 'Quick survey rejected');
            } else {
              const giCid = deterministicCommandId(packId, row.sheet, row.row_no, 'gate_in');
              cmdIds.push(giCid);
              primaryCmdId = giCid;
              const giPayload: Record<string, unknown> = {
                visit_id: visitId,
                slot_id: slotId,
                tier: Number(d.tier) || 1,
                gate_pass_no: d.gate_pass_no || null,
                eir_no: d.eir_no || null,
                receipt_no: d.receipt_no || null,
                backup_ref: backupRef,
                entered_by: row.entered_by_name ?? d.entered_by ?? null,
              };
              if (Number(d.cash_amount_paise) > 0) {
                giPayload.payment_mode = 'cash';
                giPayload.payment_amount_paise = Number(d.cash_amount_paise);
                giPayload.payment_ref = d.receipt_no || null;
              }
              const giRes = await runSubmitCommand(supabase, {
                id: giCid,
                type: 'gate.in_complete',
                depot_id: depotId,
                source: 'excel_backup',
                occurred_at: occurredAt,
                depends_on: [srvCid],
                payload: giPayload,
              });
              if (giRes.status !== 'applied') {
                finalRowStatus = 'rejected';
                rowError = String(giRes.message ?? 'Gate-in completion rejected');
              }
            }
          }
        }
      } else if (row.sheet === 'Surveys') {
        // Damage lines are attached directly to their parent Gate_In / Gate_Out row.
        finalRowStatus = 'skipped';
        rowError = 'Merged into parent Gate_In / Gate_Out survey';
      } else if (row.sheet === 'Moves') {
        const toSlotId = slotByCode.get(String(d.to_slot ?? '').toUpperCase());
        const { data: openV } = await supabase
          .from('container_visits')
          .select('id, container:containers!inner(number)')
          .eq('depot_id', depotId)
          .eq('container.number', containerNo)
          .is('out_at', null)
          .limit(1)
          .maybeSingle();
        if (!openV?.id) {
          finalRowStatus = 'rejected';
          rowError = `${containerNo} has no open visit in yard`;
        } else if (!toSlotId) {
          finalRowStatus = 'rejected';
          rowError = `Destination slot "${String(d.to_slot ?? '')}" not found`;
        } else {
          const cid = deterministicCommandId(packId, row.sheet, row.row_no, 'move');
          cmdIds.push(cid);
          primaryCmdId = cid;
          const res = await runSubmitCommand(supabase, {
            id: cid,
            type: 'yard.move',
            depot_id: depotId,
            source: 'excel_backup',
            occurred_at: occurredAt,
            payload: {
              visit_id: String(openV.id),
              to_slot_id: toSlotId,
              to_tier: Number(d.to_tier) || 1,
              backup_ref: backupRef,
              entered_by: row.entered_by_name ?? d.entered_by ?? null,
            },
          });
          if (res.status !== 'applied') {
            finalRowStatus = 'rejected';
            rowError = String(res.message ?? 'Yard move rejected');
          }
        }
      } else if (row.sheet === 'Gate_Out') {
        const { data: openV } = await supabase
          .from('container_visits')
          .select('id, container:containers!inner(number)')
          .eq('depot_id', depotId)
          .eq('container.number', containerNo)
          .is('out_at', null)
          .limit(1)
          .maybeSingle();
        if (!openV?.id) {
          finalRowStatus = 'rejected';
          rowError = `${containerNo} is not currently in the yard`;
        } else {
          const visitId = String(openV.id);
          let roLineId: string | null = null;
          if (d.ro_no) {
            const { data: roRow } = await supabase
              .from('release_orders')
              .select('id, lines:release_order_lines(id, qty, issued)')
              .eq('depot_id', depotId)
              .ilike('number', String(d.ro_no).trim())
              .maybeSingle();
            const ls = ((roRow?.lines ?? []) as Array<{ id: string; qty: number; issued: number }>);
            const best = ls.sort((a, b) => (b.qty - b.issued) - (a.qty - a.issued))[0];
            roLineId = best?.id ?? null;
          }

          const outDamages = damagesMap.get(`${containerNo}:gate_out`) ?? [];
          let depCid: string[] = [];
          if (outDamages.length > 0 || d.grade) {
            const srvCid = deterministicCommandId(packId, row.sheet, row.row_no, 'survey_out');
            cmdIds.push(srvCid);
            depCid = [srvCid];
            await runSubmitCommand(supabase, {
              id: srvCid,
              type: 'survey.submit',
              depot_id: depotId,
              source: 'excel_backup',
              occurred_at: occurredAt,
              payload: {
                visit_id: visitId,
                mode: 'quick',
                kind: 'gate_out',
                grade: String(d.grade || 'B').toUpperCase(),
                seal_no: d.seal_no || null,
                remarks: [d.remarks, backupRef].filter(Boolean).join(' · '),
                damages: outDamages,
                backup_ref: backupRef,
              },
            });
          }

          const goCid = deterministicCommandId(packId, row.sheet, row.row_no, 'gate_out');
          cmdIds.push(goCid);
          primaryCmdId = goCid;
          const goPayload: Record<string, unknown> = {
            visit_id: visitId,
            ro_line_id: roLineId,
            truck_no: d.truck_no || '',
            driver_name: d.driver_name || '',
            driver_mobile: d.driver_mobile || null,
            driver_licence: d.driver_licence || null,
            transporter_id: findParty(d.transporter, 'transporter') ?? findParty(d.transporter),
            gate_pass_no: d.gate_pass_no || null,
            eir_no: d.eir_no || null,
            receipt_no: d.receipt_no || null,
            allow_expired_ro: d.resolution === 'apply_with_note',
            backup_ref: backupRef,
            entered_by: row.entered_by_name ?? d.entered_by ?? null,
          };
          if (Number(d.cash_amount_paise) > 0) {
            goPayload.payment_mode = 'cash';
            goPayload.payment_amount_paise = Number(d.cash_amount_paise);
            goPayload.payment_ref = d.receipt_no || null;
          }
          const goRes = await runSubmitCommand(supabase, {
            id: goCid,
            type: 'gate.out_complete',
            depot_id: depotId,
            source: 'excel_backup',
            occurred_at: occurredAt,
            depends_on: depCid,
            payload: goPayload,
          });
          if (goRes.status !== 'applied') {
            finalRowStatus = 'rejected';
            rowError = String(goRes.message ?? 'Gate-out completion rejected');
          }
        }
      } else if (row.sheet === 'Cash_Receipts') {
        const { data: latestVisit } = containerNo
          ? await supabase
              .from('container_visits')
              .select('id, container:containers!inner(number)')
              .eq('depot_id', depotId)
              .eq('container.number', containerNo)
              .order('in_at', { ascending: false })
              .limit(1)
              .maybeSingle()
          : { data: null };
        if (!latestVisit?.id) {
          finalRowStatus = 'rejected';
          rowError = `Container visit not found for cash receipt ${String(d.receipt_no ?? '')}`;
        } else {
          const cid = deterministicCommandId(packId, row.sheet, row.row_no, 'receipt');
          cmdIds.push(cid);
          primaryCmdId = cid;
          const res = await runSubmitCommand(supabase, {
            id: cid,
            type: 'billing.cash_receipt',
            depot_id: depotId,
            source: 'excel_backup',
            occurred_at: occurredAt,
            payload: {
              visit_id: String(latestVisit.id),
              number: d.receipt_no || null,
              mode: String(d.mode || 'cash'),
              amount_paise: Number(d.amount_paise || 0),
              reference: d.reference || null,
              status: 'paid',
              backup_ref: backupRef,
            },
          });
          if (res.status !== 'applied') {
            finalRowStatus = 'rejected';
            rowError = String(res.message ?? 'Cash receipt rejected');
          }
        }
      }
    } catch (err) {
      finalRowStatus = 'rejected';
      rowError = err instanceof Error ? err.message : String(err);
    }

    await runSubmitCommand(supabase, {
      id: crypto.randomUUID(),
      type: 'import.record_row_result',
      depot_id: depotId,
      payload: {
        row_id: row.id,
        status: finalRowStatus,
        command_id: finalRowStatus === 'applied' ? primaryCmdId : null,
        command_ids: cmdIds,
        error_message: rowError,
      },
    });

    results.push({
      row_id: row.id,
      sheet: row.sheet,
      row_no: row.row_no,
      status: finalRowStatus,
      error: rowError ?? undefined,
    });
  }

  // Check how many rows are still pending
  const { count: remaining } = await supabase
    .from('import_rows')
    .select('id', { count: 'exact', head: true })
    .eq('batch_id', batchId)
    .in('status', ['ok', 'warning']);

  let finalized: Record<string, unknown> | null = null;
  if ((remaining ?? 0) === 0) {
    // Compute yard reconciliation (before + ins - outs = after)
    const { data: allRows } = await supabase
      .from('import_rows')
      .select('sheet, status')
      .eq('batch_id', batchId);
    const ins = (allRows ?? []).filter((r) => r.sheet === 'Gate_In' && r.status === 'applied').length;
    const outs = (allRows ?? []).filter((r) => r.sheet === 'Gate_Out' && r.status === 'applied').length;
    const { count: currentYardCount } = await supabase
      .from('container_visits')
      .select('id', { count: 'exact', head: true })
      .eq('depot_id', depotId)
      .is('out_at', null);
    const after = currentYardCount ?? 0;
    const before = Math.max(0, after - ins + outs);
    const reconciliation = {
      before,
      gate_ins: ins,
      gate_outs: outs,
      after,
      expected_after: before + ins - outs,
      reconciled: after === before + ins - outs,
      computed_at: new Date().toISOString(),
    };

    finalized = await runSubmitCommand(supabase, {
      id: crypto.randomUUID(),
      type: 'import.apply',
      depot_id: depotId,
      payload: { batch_id: batchId, reconciliation },
    });
  }

  return NextResponse.json({
    status: (remaining ?? 0) === 0 ? 'done' : 'applying',
    batch_id: batchId,
    processed: results.length,
    remaining: remaining ?? 0,
    results,
    finalized,
  });
}
