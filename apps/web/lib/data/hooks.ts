'use client';

// Single data access layer for MAPS Empty Yard Pro screens (TanStack Query).
// Screens NEVER call supabase directly — they read via these hooks and write via syncSend().

import { useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getSupabaseBrowserClient, isSupabaseConfigured } from '../supabase/client';
import {
  deriveActivityCategory,
  formatEventSentence,
  type ActivityLogCategory,
} from '../domain/attention';
import { istDateKey } from '../domain/dates';
import {
  parseGateOutSurveyDetails,
  type GateOutSurveyMeta,
} from '../domain/gate-out-survey';
export type { GateOutSurveyMeta };
export { useSessionMemberships, type MembershipRow } from './session';
import type {
  DailyStockRow,
  GateQueueRow,
  LocatorSearchRow,
  PendingPhotoRow,
  SlotStackRow,
  YardAreaRow,
  YardBlockRow,
  YardFeatureRow,
  YardLayoutRow,
} from './types';

export function useActiveYardLayout(depotId: string | null) {
  return useQuery({
    queryKey: ['yard-layout', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const { data, error } = await supabase
        .from('yard_layouts')
        .select('id, name, version, status, plot_w_m, plot_l_m, default_max_tiers, source_json, activated_at')
        .eq('depot_id', depotId!)
        .eq('status', 'active')
        .maybeSingle();
      if (error) throw error;
      return (data as YardLayoutRow | null) ?? null;
    },
  });
}

async function fetchSlotStack(depotId: string): Promise<SlotStackRow[]> {
  const supabase = getSupabaseBrowserClient();
  const { data, error } = await supabase
    .from('slot_stack')
    .select('*')
    .eq('depot_id', depotId)
    .order('code');
  if (error) throw error;
  return (data ?? []) as SlotStackRow[];
}

export function useSlotStack(depotId: string | null) {
  return useQuery({
    queryKey: ['slot-stack', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 30_000,
    queryFn: () => fetchSlotStack(depotId!),
  });
}

/** Static/rarely-changing yard geometry cached for 10 min, parallelized across 2 round-trips. */
export function useYardLayoutGeometry(depotId: string | null) {
  return useQuery({
    queryKey: ['yard-layout-geometry', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 10 * 60_000,
    gcTime: 30 * 60_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const [layoutRes, areasRes] = await Promise.all([
        supabase
          .from('yard_layouts')
          .select('id, name, version, status, plot_w_m, plot_l_m, default_max_tiers, source_json, activated_at')
          .eq('depot_id', depotId!)
          .eq('status', 'active')
          .maybeSingle(),
        supabase
          .from('areas')
          .select('id, layout_id, code, name, kind, size_ft, x0, y0, x1, y1, active')
          .eq('depot_id', depotId!)
          .eq('active', true)
          .order('code'),
      ]);
      if (layoutRes.error) throw layoutRes.error;
      if (areasRes.error) throw areasRes.error;

      const layout = (layoutRes.data as YardLayoutRow | null) ?? null;
      const areas = (areasRes.data ?? []) as YardAreaRow[];
      if (!layout) {
        return {
          layout: null as YardLayoutRow | null,
          blocks: [] as YardBlockRow[],
          features: [] as YardFeatureRow[],
          areas,
        };
      }

      const [blocksRes, featuresRes] = await Promise.all([
        supabase
          .from('blocks')
          .select('id, layout_id, code, name, size_ft, size_type_group, purpose, lie, aisle_side, served_from, both_ends, bays_count, rows_count, max_tiers, x0, y0, x1, y1, use_note')
          .eq('layout_id', layout.id)
          .order('code'),
        supabase
          .from('yard_features')
          .select('id, layout_id, kind, name, geom, props')
          .eq('layout_id', layout.id),
      ]);

      if (blocksRes.error) throw blocksRes.error;
      if (featuresRes.error) throw featuresRes.error;

      return {
        layout,
        blocks: (blocksRes.data ?? []) as YardBlockRow[],
        features: (featuresRes.data ?? []) as YardFeatureRow[],
        areas,
      };
    },
  });
}

/** Complete data-driven yard map bundle composing cached geometry + live slot stacks in parallel. */
export function useYardMapData(depotId: string | null) {
  const geomQuery = useYardLayoutGeometry(depotId);
  const slotQuery = useSlotStack(depotId);

  const data = useMemo(() => {
    if (!geomQuery.data || !slotQuery.data) return undefined;
    return {
      layout: geomQuery.data.layout,
      blocks: geomQuery.data.blocks,
      features: geomQuery.data.features,
      areas: geomQuery.data.areas,
      slots: slotQuery.data,
    };
  }, [geomQuery.data, slotQuery.data]);

  const refetch = async () => {
    await Promise.all([geomQuery.refetch(), slotQuery.refetch()]);
  };

  return {
    data,
    isLoading: geomQuery.isLoading || slotQuery.isLoading,
    isFetching: geomQuery.isFetching || slotQuery.isFetching,
    error: geomQuery.error ?? slotQuery.error ?? null,
    refetch,
  };
}

export function useGateQueue(depotId: string | null) {
  return useQuery({
    queryKey: ['gate-queue', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 45_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const { data, error } = await supabase
        .from('v_gate_queue')
        .select('*')
        .eq('depot_id', depotId!);
      if (error) throw error;
      return (data ?? []) as GateQueueRow[];
    },
  });
}

export function usePendingPhotos(depotId: string | null) {
  return useQuery({
    queryKey: ['pending-photos', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 45_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const { data, error } = await supabase
        .from('v_pending_photos')
        .select('*')
        .eq('depot_id', depotId!);
      if (error) throw error;
      return ((data ?? []) as PendingPhotoRow[]).filter((r) => Boolean(r.slot_code));
    },
  });
}

export function useGateOutPhotoCounts(depotId: string | null) {
  return useQuery({
    queryKey: ['gate-out-photo-counts', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 10_000,
    refetchInterval: 5_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const { data, error } = await supabase
        .from('photos')
        .select('visit_id, slot_code')
        .eq('depot_id', depotId!)
        .in('stage', ['GATE_OUT', 'OUT'])
        .eq('is_current', true)
        .not('visit_id', 'is', null)
        .limit(2000);
      if (error) return {} as Record<string, number>;
      const map = new Map<string, Set<string>>();
      for (const row of data ?? []) {
        const vid = row.visit_id ? String(row.visit_id) : '';
        if (!vid) continue;
        const set = map.get(vid) ?? new Set<string>();
        set.add(String(row.slot_code ?? '').toUpperCase());
        map.set(vid, set);
      }
      const counts: Record<string, number> = {};
      for (const [vid, set] of map.entries()) {
        counts[vid] = set.size;
      }
      return counts;
    },
  });
}

export function useDailyStock(depotId: string | null) {
  return useQuery({
    queryKey: ['daily-stock', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 45_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const { data, error } = await supabase
        .from('v_report_daily_stock')
        .select('*')
        .eq('depot_id', depotId!)
        .order('in_at', { ascending: false });
      if (error) throw error;
      return ((data ?? []) as DailyStockRow[]).filter((r) => Boolean(r.slot_code));
    },
  });
}

export function useLocatorSearch(depotId: string | null, rawQuery: string) {
  const q = rawQuery.trim();
  return useQuery({
    queryKey: ['locator-search', depotId, q],
    enabled: Boolean(depotId) && q.length >= 2 && isSupabaseConfigured(),
    staleTime: 5_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const safe = q.replace(/[%_,]/g, '');
      const { data, error } = await supabase
        .from('v_locator_search')
        .select('*')
        .eq('depot_id', depotId!)
        .or(`primary_key.ilike.%${safe}%,secondary_label.ilike.%${safe}%`)
        .limit(20);
      if (error) throw error;
      return (data ?? []) as LocatorSearchRow[];
    },
  });
}

export function useDepotSummary(depotId: string | null) {
  return useQuery({
    queryKey: ['dashboard', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 45_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const [visitsRes, gateQueueRes, pendingRes, roRes, lastSeqRes] = await Promise.all([
        supabase
          .from('container_visits')
          .select('id', { count: 'exact', head: true })
          .eq('depot_id', depotId!)
          .is('out_at', null),
        supabase
          .from('v_gate_queue')
          .select('*', { count: 'exact', head: true })
          .eq('depot_id', depotId!),
        supabase
          .from('v_pending_photos')
          .select('*', { count: 'exact', head: true })
          .eq('depot_id', depotId!)
          .not('slot_code', 'is', null),
        supabase
          .from('release_orders')
          .select('id', { count: 'exact', head: true })
          .eq('depot_id', depotId!)
          .in('status', ['open', 'partial']),
        supabase
          .from('depot_event_counters')
          .select('last_seq')
          .eq('depot_id', depotId!)
          .maybeSingle(),
      ]);

      return {
        openVisits: visitsRes.count ?? 0,
        gateQueue: gateQueueRes.count ?? 0,
        pendingPhotos: pendingRes.count ?? 0,
        openReleaseOrders: roRes.count ?? 0,
        lastEventSeq: (lastSeqRes.data?.last_seq as number | undefined) ?? 0,
      };
    },
  });
}

export function useDashboardData(depotId: string | null) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: ['dashboard-details', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 45_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();

      // Fast path: 1-round-trip Postgres snapshot RPC (falls back gracefully if not yet deployed).
      const rpcRes = await supabase.rpc('get_dashboard_snapshot', { p_depot_id: depotId! });
      if (!rpcRes.error && rpcRes.data && typeof rpcRes.data === 'object') {
        const snap = rpcRes.data as Record<string, unknown>;
        const stock = (Array.isArray(snap.stock) ? (snap.stock as DailyStockRow[]) : []).filter((r) =>
          Boolean(r.slot_code)
        );
        const stockVisitIds = new Set(stock.map((r) => r.visit_id));
        const gateQueue = Array.isArray(snap.gateQueue) ? (snap.gateQueue as GateQueueRow[]) : [];
        const gateToday = Array.isArray(snap.gateToday)
          ? (snap.gateToday as Array<{ direction: string; tx_date_ist: string; occurred_at: string }>)
          : [];
        const pendingPhotos = (
          Array.isArray(snap.pendingPhotos) ? (snap.pendingPhotos as PendingPhotoRow[]) : []
        ).filter((p) => Boolean(p.slot_code) && stockVisitIds.has(p.visit_id));

        queryClient.setQueryData(['daily-stock', depotId], stock);
        queryClient.setQueryData(['gate-queue', depotId], gateQueue);
        queryClient.setQueryData(['pending-photos', depotId], pendingPhotos);

        return {
          stock,
          gateToday,
          gateQueue,
          pendingPhotos,
          slotCapacity: Number(snap.slotCapacity ?? 0),
          releaseOrders: (Array.isArray(snap.releaseOrders) ? snap.releaseOrders : []) as Array<{
            id: string;
            number: string;
            booking_no: string;
            valid_till: string;
            status: string;
            lines: Array<{ qty: number; issued: number; size_type: string }>;
          }>,
          estimatesAwaiting: (Array.isArray(snap.estimatesAwaiting) ? snap.estimatesAwaiting : []) as Array<{
            id: string;
            number: string;
            status: string;
            total_paise: number;
            sent_at: string | null;
            visit_id: string;
          }>,
          failedPti: (Array.isArray(snap.failedPti) ? snap.failedPti : []) as Array<{
            id: string;
            visit_id: string;
            result: string;
            alarms: string;
            checked_at: string;
          }>,
          todayLoloCount: Number(snap.todayLoloCount ?? 0),
          todayLoloPaise: BigInt(String(snap.todayLoloPaise ?? 0)),
          monthRevenuePaise: BigInt(String(snap.monthRevenuePaise ?? 0)),
          events: (Array.isArray(snap.events) ? snap.events : []) as Array<{
            seq: number;
            type: string;
            visit_id: string | null;
            container_no: string | null;
            data: Record<string, unknown>;
            occurred_at: string;
          }>,
          equipment: (Array.isArray(snap.equipment) ? snap.equipment : []) as Array<{
            id: string;
            code: string;
            kind: string;
            active: boolean;
          }>,
        };
      }

      const todayKey = istDateKey(new Date());
      const monthPrefix = todayKey.slice(0, 7);

      const [
        stockRes,
        gateTodayRes,
        pendingPhotosRes,
        roRes,
        estRes,
        ptiRes,
        loloRes,
        eventsRes,
        eqRes,
        invRes,
        gateQueueRes,
        slots,
      ] = await Promise.all([
        supabase
          .from('v_report_daily_stock')
          .select('*')
          .eq('depot_id', depotId!)
          .order('in_at', { ascending: false }),
        supabase
          .from('v_report_daily_gate')
          .select('direction, tx_date_ist, occurred_at')
          .eq('depot_id', depotId!)
          .eq('tx_date_ist', todayKey),
        supabase.from('v_pending_photos').select('*').eq('depot_id', depotId!),
        supabase
          .from('release_orders')
          .select('id, number, booking_no, valid_till, status, lines:release_order_lines(qty, issued, size_type)')
          .eq('depot_id', depotId!)
          .in('status', ['open', 'partial'])
          .order('valid_till', { ascending: true })
          .limit(8),
        supabase
          .from('estimates')
          .select('id, number, status, total_paise, sent_at, visit_id')
          .eq('depot_id', depotId!)
          .eq('status', 'sent')
          .limit(10),
        supabase
          .from('pti_checks')
          .select('id, visit_id, result, alarms, checked_at')
          .eq('depot_id', depotId!)
          .eq('result', 'fail')
          .order('checked_at', { ascending: false })
          .limit(5),
        supabase
          .from('v_report_lolo_register')
          .select('rate_paise, charge_date_ist')
          .eq('depot_id', depotId!)
          .eq('charge_date_ist', todayKey),
        supabase
          .from('events')
          .select('seq, type, visit_id, container_no, data, occurred_at')
          .eq('depot_id', depotId!)
          .order('seq', { ascending: false })
          .limit(12),
        supabase
          .from('equipment')
          .select('id, code, kind, active')
          .eq('depot_id', depotId!)
          .order('code')
          .limit(10),
        supabase
          .from('invoices')
          .select('total_paise, finalised_at, kind, status')
          .eq('depot_id', depotId!)
          .in('status', ['final', 'credited'])
          .gte('finalised_at', `${monthPrefix}-01T00:00:00+05:30`),
        supabase.from('v_gate_queue').select('*').eq('depot_id', depotId!),
        queryClient.fetchQuery({
          queryKey: ['slot-stack', depotId],
          queryFn: () => fetchSlotStack(depotId!),
          staleTime: 30_000,
        }),
      ]);

      const stock = ((stockRes.data ?? []) as DailyStockRow[]).filter((r) => Boolean(r.slot_code));
      const stockVisitIds = new Set(stock.map((r) => r.visit_id));
      const gateQueue = (gateQueueRes.data ?? []) as GateQueueRow[];
      const gateToday = (gateTodayRes.data ?? []) as Array<{
        direction: string;
        tx_date_ist: string;
        occurred_at: string;
      }>;
      const pendingPhotos = ((pendingPhotosRes.data ?? []) as PendingPhotoRow[]).filter(
        (p) => Boolean(p.slot_code) && stockVisitIds.has(p.visit_id)
      );
      const slotCapacity = slots.reduce((sum, s) => sum + (Number(s.max_tiers) || 0), 0);

      // Warm sibling screen caches so navigating from Dashboard to Stock/Gate/Photos is instant.
      if (!stockRes.error) queryClient.setQueryData(['daily-stock', depotId], stock);
      if (!gateQueueRes.error) queryClient.setQueryData(['gate-queue', depotId], gateQueue);
      if (!pendingPhotosRes.error) {
        queryClient.setQueryData(['pending-photos', depotId], pendingPhotos);
      }

      const loloRows = (loloRes.data ?? []) as Array<{ rate_paise: number }>;
      const invoices = (invRes.data ?? []) as Array<{ total_paise: number; kind: string }>;
      const monthRevenuePaise = invoices.reduce((sum, inv) => {
        const val = BigInt(inv.total_paise ?? 0);
        return inv.kind === 'credit_note' ? sum - val : sum + val;
      }, 0n);

      return {
        stock,
        gateToday,
        gateQueue,
        pendingPhotos,
        slotCapacity,
        releaseOrders: (roRes.data ?? []) as Array<{
          id: string;
          number: string;
          booking_no: string;
          valid_till: string;
          status: string;
          lines: Array<{ qty: number; issued: number; size_type: string }>;
        }>,
        estimatesAwaiting: (estRes.data ?? []) as Array<{
          id: string;
          number: string;
          status: string;
          total_paise: number;
          sent_at: string | null;
          visit_id: string;
        }>,
        failedPti: (ptiRes.data ?? []) as Array<{
          id: string;
          visit_id: string;
          result: string;
          alarms: string;
          checked_at: string;
        }>,
        todayLoloCount: loloRows.length,
        todayLoloPaise: loloRows.reduce((sum, r) => sum + BigInt(r.rate_paise ?? 0), 0n),
        monthRevenuePaise,
        events: (eventsRes.data ?? []) as Array<{
          seq: number;
          type: string;
          visit_id: string | null;
          container_no: string | null;
          data: Record<string, unknown>;
          occurred_at: string;
        }>,
        equipment: (eqRes.data ?? []) as Array<{
          id: string;
          code: string;
          kind: string;
          active: boolean;
        }>,
      };
    },
  });
}

export function useContainerDetail(depotId: string | null, rawContainerNo: string) {
  const containerNo = rawContainerNo.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  return useQuery({
    queryKey: ['container-detail', depotId, containerNo],
    enabled: Boolean(depotId) && containerNo.length >= 4 && isSupabaseConfigured(),
    staleTime: 10_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const { data: container, error: cErr } = await supabase
        .from('containers')
        .select('id, number, iso_code, tare_kg, max_gross_kg, csc_year, first_seen_at, visit_count, owner_party_id, owner:parties!containers_owner_party_id_fkey(id, name, short_name)')
        .eq('depot_id', depotId!)
        .eq('number', containerNo)
        .maybeSingle();
      if (cErr) throw cErr;
      if (!container) return null;

      const [visitsRes, flagsRes] = await Promise.all([
        supabase
          .from('container_visits')
          .select('id, status, previous_status, grade, cleanliness, in_at, out_at, in_type, in_truck, in_driver, hold_reason, photo_status, photos_due_at, version')
          .eq('container_id', container.id)
          .order('in_at', { ascending: false }),
        supabase
          .from('container_flags')
          .select('id, kind, note, raised_at, cleared_at')
          .eq('container_id', container.id)
          .order('raised_at', { ascending: false }),
      ]);

      const visits = visitsRes.data ?? [];
      const currentVisit = visits[0] ?? null;

      if (!currentVisit) {
        return {
          container,
          visits,
          currentVisit: null,
          flags: flagsRes.data ?? [],
          placement: null,
          gateTxs: [],
          surveys: [],
          photos: [],
          washJobs: [],
          estimates: [],
          ptiChecks: [],
          charges: [],
          activeReleaseLetter: null,
        };
      }

      const [plRes, gateRes, svRes, phRes, washRes, estRes, ptiRes, chRes, rlRes] = await Promise.all([
        supabase
          .from('placements')
          .select('id, tier, placed_at, removed_at, verified, slot:slots(code)')
          .eq('visit_id', currentVisit.id)
          .order('placed_at', { ascending: false }),
        (async () => {
          const withRef = await supabase
            .from('gate_transactions')
            .select('id, direction, gate, lane, truck_no, driver_name, gate_pass_no, eir_no, occurred_at, completed_at, backup_ref')
            .eq('visit_id', currentVisit.id)
            .order('occurred_at', { ascending: false });
          if (withRef.error?.message?.includes('backup_ref')) {
            return supabase
              .from('gate_transactions')
              .select('id, direction, gate, lane, truck_no, driver_name, gate_pass_no, eir_no, occurred_at, completed_at')
              .eq('visit_id', currentVisit.id)
              .order('occurred_at', { ascending: false });
          }
          return withRef;
        })(),
        (async () => {
          const withRef = await supabase
            .from('surveys')
            .select('id, kind, mode, grade, condition, cleanliness, remarks, send_to, number, occurred_at, is_late_flagged, backup_ref')
            .eq('visit_id', currentVisit.id)
            .order('occurred_at', { ascending: false });
          if (withRef.error?.message?.includes('backup_ref')) {
            return supabase
              .from('surveys')
              .select('id, kind, mode, grade, condition, cleanliness, remarks, send_to, number, occurred_at, is_late_flagged')
              .eq('visit_id', currentVisit.id)
              .order('occurred_at', { ascending: false });
          }
          return withRef;
        })(),
        supabase
          .from('photos')
          .select('id, slot_code, stage, storage_path, taken_at, source, is_current, verified_at, bytes')
          .eq('visit_id', currentVisit.id)
          .eq('is_current', true)
          .order('taken_at', { ascending: true }),
        supabase
          .from('wash_jobs')
          .select('id, wash_type_code, status, before_grade, after_grade, certificate_no, started_at, done_at')
          .eq('visit_id', currentVisit.id)
          .order('created_at', { ascending: false }),
        supabase
          .from('estimates')
          .select('id, number, status, total_paise, approved_paise, sent_at, decided_at')
          .eq('visit_id', currentVisit.id)
          .order('created_at', { ascending: false }),
        supabase
          .from('pti_checks')
          .select('id, result, set_point_c, supply_air_c, return_air_c, alarms, certificate_no, checked_at')
          .eq('visit_id', currentVisit.id)
          .order('checked_at', { ascending: false }),
        supabase
          .from('v_visit_charges')
          .select('*')
          .eq('visit_id', currentVisit.id),
        supabase
          .from('release_letter_lines')
          .select('letter_id, letter:release_letters(id, number, status, release_to_name)')
          .eq('visit_id', currentVisit.id),
      ]);

      // Merge any current photos linked by survey owner_id (even before visit_id backfill).
      const surveyIds = (svRes.data ?? []).map((s) => String(s.id)).filter(Boolean);
      type DetailPhotoRow = NonNullable<typeof phRes.data>[number];
      const photoMap = new Map<string, DetailPhotoRow>();
      for (const ph of phRes.data ?? []) {
        photoMap.set(String(ph.id), ph);
      }
      if (surveyIds.length > 0) {
        const { data: extraPhotos } = await supabase
          .from('photos')
          .select('id, slot_code, stage, storage_path, taken_at, source, is_current, verified_at, bytes')
          .in('owner_id', surveyIds)
          .eq('is_current', true)
          .order('taken_at', { ascending: true });
        for (const ph of extraPhotos ?? []) {
          const key = String(ph.id);
          if (!photoMap.has(key)) {
            photoMap.set(key, ph);
          }
        }
      }

      // Sign private bucket photo URLs (1h TTL) — never public URLs.
      const photoRows = Array.from(photoMap.values());
      const signedPhotos = await Promise.all(
        photoRows.map(async (ph) => {
          const { data } = await supabase.storage
            .from('photos')
            .createSignedUrl(ph.storage_path as string, 3600);
          return { ...ph, signed_url: data?.signedUrl ?? null };
        })
      );

      const placements = plRes.data ?? [];
      const activePlacement = placements.find((p) => p.removed_at === null) ?? null;
      const activeReleaseLetter =
        !rlRes.error && Array.isArray(rlRes.data)
          ? rlRes.data
              .map((row) => {
                const l = (Array.isArray(row.letter) ? row.letter[0] : row.letter) as {
                  id?: string;
                  number?: string | null;
                  status?: string;
                  release_to_name?: string;
                } | null;
                return l;
              })
              .find((l) => l && (l.status === 'issued' || l.status === 'partly_out')) ?? null
          : null;

      return {
        container,
        visits,
        currentVisit,
        flags: flagsRes.data ?? [],
        placement: activePlacement,
        placements,
        gateTxs: gateRes.data ?? [],
        surveys: svRes.data ?? [],
        photos: signedPhotos,
        washJobs: washRes.data ?? [],
        estimates: estRes.data ?? [],
        ptiChecks: ptiRes.data ?? [],
        charges: chRes.data ?? [],
        activeReleaseLetter,
      };
    },
  });
}

export function useMastersVersion(depotId: string | null) {
  return useQuery({
    queryKey: ['masters-version', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 60_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const { data, error } = await supabase
        .from('masters_version')
        .select('*')
        .eq('depot_id', depotId!);
      if (error) throw error;
      return data ?? [];
    },
  });
}

export function useDeviceHeartbeats(depotId: string | null) {
  return useQuery({
    queryKey: ['device-heartbeats', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 30_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const { data, error } = await supabase
        .from('device_heartbeats_latest')
        .select('*')
        .eq('depot_id', depotId!);
      if (error) throw error;
      return data ?? [];
    },
  });
}

// ============================================================================
// Batch 2 Hooks: Gate In, Pre-Advice, Surveys, Surveyor PWA & Photo Archive
// ============================================================================

export function useGateMasters(depotId: string | null) {
  return useQuery({
    queryKey: ['gate-masters', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const [partiesRes, ownerCodesRes, typesRes, photoSlotsRes, loloRatesRes, liftOnRatesRes] = await Promise.all([
        supabase
          .from('parties')
          .select('id, kind, name, short_name, active')
          .eq('depot_id', depotId!)
          .eq('active', true)
          .order('name'),
        supabase
          .from('line_owner_codes')
          .select('owner_code, party_id')
          .eq('depot_id', depotId!)
          .eq('active', true),
        supabase
          .from('container_types')
          .select('id, iso_code, label, size_ft, type_group, tare_kg')
          .eq('depot_id', depotId!)
          .eq('active', true)
          .order('iso_code'),
        supabase
          .from('photo_slots')
          .select('code, label, hint, sort, required_look')
          .eq('depot_id', depotId!)
          .eq('survey_kind', 'gate_in')
          .eq('active', true)
          .order('sort'),
        supabase
          .from('tariff_rates')
          .select('id, charge_code, size_type, rate_paise, sac, gst_pct, bill_to, unit, tariff:tariffs(name, scope, party_id)')
          .eq('depot_id', depotId!)
          .eq('charge_code', 'LIFT_OFF')
          .eq('active', true)
          .order('valid_from', { ascending: false })
          .order('created_at', { ascending: false }),
        supabase
          .from('tariff_rates')
          .select('id, charge_code, size_type, rate_paise, sac, gst_pct, bill_to, unit, tariff:tariffs(name, scope, party_id)')
          .eq('depot_id', depotId!)
          .eq('charge_code', 'LIFT_ON')
          .eq('active', true)
          .order('valid_from', { ascending: false })
          .order('created_at', { ascending: false }),
      ]);

      if (partiesRes.error) throw partiesRes.error;
      if (ownerCodesRes.error) throw ownerCodesRes.error;
      if (typesRes.error) throw typesRes.error;
      if (photoSlotsRes.error) throw photoSlotsRes.error;

      return {
        parties: (partiesRes.data ?? []) as Array<{
          id: string;
          kind: string;
          name: string;
          short_name: string | null;
          active: boolean;
        }>,
        ownerCodes: (ownerCodesRes.data ?? []) as Array<{
          owner_code: string;
          party_id: string;
        }>,
        containerTypes: (typesRes.data ?? []) as Array<{
          id: string;
          iso_code: string;
          label: string;
          size_ft: number;
          type_group: string;
          tare_kg: number | null;
        }>,
        photoSlots: (photoSlotsRes.data ?? []) as Array<{
          code: string;
          label: string;
          hint: string;
          sort: number;
          required_look: boolean;
        }>,
        loloRates: (loloRatesRes.error ? [] : (loloRatesRes.data ?? [])).map((r) => {
          const tObj = (Array.isArray(r.tariff) ? r.tariff[0] : r.tariff) as {
            name?: string;
            scope?: string;
            party_id?: string | null;
          } | null;
          return {
            id: String(r.id),
            charge_code: String(r.charge_code),
            size_type: String(r.size_type),
            rate_paise: Number(r.rate_paise ?? 0),
            sac: String(r.sac ?? '996719'),
            gst_pct: Number(r.gst_pct ?? 18),
            bill_to: String(r.bill_to ?? 'line'),
            unit: String(r.unit ?? 'per_box'),
            tariff_name: tObj?.name ?? 'Depot Standard Tariff',
            tariff_scope: tObj?.scope ?? 'standard',
            tariff_party_id: tObj?.party_id ?? null,
          };
        }),
        liftOnRates: (liftOnRatesRes.error ? [] : (liftOnRatesRes.data ?? [])).map((r) => {
          const tObj = (Array.isArray(r.tariff) ? r.tariff[0] : r.tariff) as {
            name?: string;
            scope?: string;
            party_id?: string | null;
          } | null;
          return {
            id: String(r.id),
            charge_code: String(r.charge_code),
            size_type: String(r.size_type),
            rate_paise: Number(r.rate_paise ?? 0),
            sac: String(r.sac ?? '996719'),
            gst_pct: Number(r.gst_pct ?? 18),
            bill_to: String(r.bill_to ?? 'line'),
            unit: String(r.unit ?? 'per_box'),
            tariff_name: tObj?.name ?? 'Depot Standard Tariff',
            tariff_scope: tObj?.scope ?? 'standard',
            tariff_party_id: tObj?.party_id ?? null,
          };
        }),
      };
    },
  });
}

export interface PreAdviceRow {
  id: string;
  kind: 'return' | 'pickup' | string;
  container_no: string | null;
  truck_no: string | null;
  driver_name: string | null;
  driver_mobile: string | null;
  eta: string | null;
  party_id: string | null;
  line_id: string | null;
  release_order_id: string | null;
  slot_window: string | null;
  iso_code: string | null;
  return_ref: string | null;
  ro_number: string | null;
  status: string;
  used_visit_id: string | null;
  created_at: string;
  line: { name?: string; short_name?: string | null } | null;
  party: { name?: string; short_name?: string | null } | null;
}

export function usePreAdvices(depotId: string | null) {
  return useQuery({
    queryKey: ['pre-advices', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 10_000,
    queryFn: async (): Promise<PreAdviceRow[]> => {
      const supabase = getSupabaseBrowserClient();
      const [paRes, roRes] = await Promise.all([
        supabase
          .from('pre_advices')
          .select(
            'id, kind, container_no, truck_no, driver_name, driver_mobile, eta, party_id, line_id, release_order_id, slot_window, iso_code, return_ref, status, used_visit_id, created_at, line:parties!pre_advices_line_id_fkey(name, short_name), party:parties!pre_advices_party_id_fkey(name, short_name)'
          )
          .eq('depot_id', depotId!)
          .order('created_at', { ascending: false })
          .limit(150),
        supabase
          .from('release_orders')
          .select('id, number')
          .eq('depot_id', depotId!)
          .limit(200),
      ]);

      const roMap = new Map<string, string>();
      if (!roRes.error) {
        for (const r of roRes.data ?? []) {
          roMap.set(String(r.id), String(r.number));
        }
      }

      // Graceful fallback if the additive pre_advices columns migration hasn't been pasted yet
      if (paRes.error && paRes.error.code === '42703') {
        const legacy = await supabase
          .from('pre_advices')
          .select(
            'id, kind, container_no, truck_no, driver_name, driver_mobile, eta, party_id, line_id, release_order_id, status, used_visit_id, created_at, line:parties!pre_advices_line_id_fkey(name, short_name), party:parties!pre_advices_party_id_fkey(name, short_name)'
          )
          .eq('depot_id', depotId!)
          .order('created_at', { ascending: false })
          .limit(150);
        if (legacy.error) throw legacy.error;
        return (legacy.data ?? []).map((r) => {
          const lineRel = Array.isArray(r.line) ? r.line[0] : r.line;
          const partyRel = Array.isArray(r.party) ? r.party[0] : r.party;
          const roId = (r.release_order_id as string | null) ?? null;
          return {
            id: String(r.id),
            kind: String(r.kind),
            container_no: (r.container_no as string | null) ?? null,
            truck_no: (r.truck_no as string | null) ?? null,
            driver_name: (r.driver_name as string | null) ?? null,
            driver_mobile: (r.driver_mobile as string | null) ?? null,
            eta: (r.eta as string | null) ?? null,
            party_id: (r.party_id as string | null) ?? null,
            line_id: (r.line_id as string | null) ?? null,
            release_order_id: roId,
            slot_window: null,
            iso_code: null,
            return_ref: null,
            ro_number: roId ? (roMap.get(roId) ?? null) : null,
            status: String(r.status),
            used_visit_id: (r.used_visit_id as string | null) ?? null,
            created_at: String(r.created_at),
            line: lineRel ?? null,
            party: partyRel ?? null,
          };
        });
      }

      if (paRes.error) throw paRes.error;
      return (paRes.data ?? []).map((r) => {
        const lineRel = Array.isArray(r.line) ? r.line[0] : r.line;
        const partyRel = Array.isArray(r.party) ? r.party[0] : r.party;
        const roId = (r.release_order_id as string | null) ?? null;
        return {
          id: String(r.id),
          kind: String(r.kind),
          container_no: (r.container_no as string | null) ?? null,
          truck_no: (r.truck_no as string | null) ?? null,
          driver_name: (r.driver_name as string | null) ?? null,
          driver_mobile: (r.driver_mobile as string | null) ?? null,
          eta: (r.eta as string | null) ?? null,
          party_id: (r.party_id as string | null) ?? null,
          line_id: (r.line_id as string | null) ?? null,
          release_order_id: roId,
          slot_window: (r.slot_window as string | null) ?? null,
          iso_code: (r.iso_code as string | null) ?? null,
          return_ref: (r.return_ref as string | null) ?? null,
          ro_number: roId ? (roMap.get(roId) ?? null) : null,
          status: String(r.status),
          used_visit_id: (r.used_visit_id as string | null) ?? null,
          created_at: String(r.created_at),
          line: lineRel ?? null,
          party: partyRel ?? null,
        };
      });
    },
  });
}

export interface PendingSurveyorVisitRow {
  visit_id: string;
  container_no: string;
  iso_code: string | null;
  line_name: string | null;
  truck_no: string | null;
  driver_name: string | null;
  grade: string | null;
  cleanliness: string | null;
  survey_number: string | null;
  survey_mode: 'full' | 'quick';
  photo_count: number;
  in_at: string;
}

/** Open visits submitted from the surveyor app ("Place later") awaiting desk verification & Gate Pass. */
export function usePendingSurveyorVisits(depotId: string | null) {
  return useQuery({
    queryKey: ['pending-surveyor-visits', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 10_000,
    refetchInterval: 5_000,
    queryFn: async (): Promise<PendingSurveyorVisitRow[]> => {
      const supabase = getSupabaseBrowserClient();
      const { data, error } = await supabase
        .from('container_visits')
        .select(
          'id, in_at, in_truck, in_driver, grade, cleanliness, container:containers(number, iso_code, owner:parties!containers_owner_party_id_fkey(name)), gate_transactions(direction, gate_pass_no, completed_at, occurred_at), surveys(id, number, kind, mode, superseded_by, occurred_at)'
        )
        .eq('depot_id', depotId!)
        .is('out_at', null)
        .order('in_at', { ascending: false })
        .limit(40);
      if (error) throw error;

      const candidates = (data ?? []).filter((row) => {
        const gts = (row.gate_transactions ?? []) as Array<{
          direction: string;
          gate_pass_no: string | null;
          completed_at: string | null;
        }>;
        const inTx = gts.find((t) => t.direction === 'in');
        const hasPendingGatePass = !inTx || (!inTx.gate_pass_no && !inTx.completed_at);
        const svs = (row.surveys ?? []) as Array<{ kind: string; superseded_by: string | null }>;
        const hasCurrentSurvey = svs.some((s) => s.kind === 'gate_in' && !s.superseded_by);
        return hasPendingGatePass && hasCurrentSurvey;
      });

      const visitIds = candidates.map((r) => String(r.id));
      const surveyToVisit = new Map<string, string>();
      for (const r of candidates) {
        for (const sv of (r.surveys ?? []) as Array<{ id: string }>) {
          surveyToVisit.set(sv.id, String(r.id));
        }
      }
      const photoSets = new Map<string, Set<string>>();
      const addPhoto = (vId: string, pId: string) => {
        let s = photoSets.get(vId);
        if (!s) {
          s = new Set<string>();
          photoSets.set(vId, s);
        }
        s.add(pId);
      };
      if (visitIds.length > 0) {
        const reqs = [
          supabase
            .from('photos')
            .select('id, visit_id, owner_id')
            .eq('depot_id', depotId!)
            .eq('is_current', true)
            .in('visit_id', visitIds),
        ];
        const svIds = Array.from(surveyToVisit.keys());
        if (svIds.length > 0) {
          reqs.push(
            supabase
              .from('photos')
              .select('id, visit_id, owner_id')
              .eq('depot_id', depotId!)
              .eq('is_current', true)
              .in('owner_id', svIds)
          );
        }
        const phResults = await Promise.all(reqs);
        for (const res of phResults) {
          for (const ph of res.data ?? []) {
            if (ph.visit_id) addPhoto(String(ph.visit_id), String(ph.id));
            if (ph.owner_id) {
              const mv = surveyToVisit.get(String(ph.owner_id));
              if (mv) addPhoto(mv, String(ph.id));
            }
          }
        }
      }

      return candidates.map((row) => {
        const c = (Array.isArray(row.container) ? row.container[0] : row.container) as {
          number?: string;
          iso_code?: string | null;
          owner?: { name?: string } | Array<{ name?: string }> | null;
        } | null;
        const ownerRel = c?.owner;
        const ownerObj = Array.isArray(ownerRel) ? ownerRel[0] : ownerRel;
        const svs = (row.surveys ?? []) as Array<{
          number: string | null;
          kind: string;
          mode: string | null;
          superseded_by: string | null;
        }>;
        const sv = svs.find((s) => s.kind === 'gate_in' && !s.superseded_by) ?? svs[0];
        return {
          visit_id: String(row.id),
          container_no: c?.number ?? '—',
          iso_code: c?.iso_code ?? null,
          line_name: ownerObj?.name ?? null,
          truck_no: (row.in_truck as string | null) ?? null,
          driver_name: (row.in_driver as string | null) ?? null,
          grade: (row.grade as string | null) ?? null,
          cleanliness: (row.cleanliness as string | null) ?? null,
          survey_number: sv?.number ?? null,
          survey_mode: sv?.mode === 'quick' ? 'quick' : 'full',
          photo_count: photoSets.get(String(row.id))?.size ?? 0,
          in_at: String(row.in_at),
        };
      });
    },
  });
}

export interface PendingSurveyorGateOutRow {
  visit_id: string;
  survey_id: string;
  survey_number: string | null;
  survey_mode: 'full' | 'quick';
  container_no: string;
  iso_code: string | null;
  line_name: string | null;
  slot_code: string | null;
  tier: number | null;
  grade: string | null;
  seal_no: string | null;
  remarks: string;
  gate_out_meta: GateOutSurveyMeta | null;
  photo_count: number;
  occurred_at: string;
}

/** Open visits with a Gate-Out survey submitted from the surveyor mobile app awaiting Desk release. */
export function usePendingSurveyorGateOuts(depotId: string | null) {
  return useQuery({
    queryKey: ['pending-surveyor-gateout', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 10_000,
    refetchInterval: 5_000,
    queryFn: async (): Promise<PendingSurveyorGateOutRow[]> => {
      const supabase = getSupabaseBrowserClient();
      const baseSelect =
        'id, visit_id, number, mode, grade, seal_no, remarks, occurred_at, visit:container_visits!inner(id, out_at, status, container:containers(number, iso_code, owner:parties!containers_owner_party_id_fkey(name)), placements(tier, removed_at, slot:slots(code)))';

      let res = await supabase
        .from('surveys')
        .select(`${baseSelect}, gate_out_meta`)
        .eq('depot_id', depotId!)
        .eq('kind', 'gate_out')
        .is('superseded_by', null)
        .is('visit.out_at', null)
        .order('occurred_at', { ascending: false })
        .limit(30);

      // Graceful fallback before 20261229120000_surveyor_gate_out_desk_sync.sql is run
      if (res.error && String(res.error.message ?? '').includes('gate_out_meta')) {
        res = (await supabase
          .from('surveys')
          .select(baseSelect)
          .eq('depot_id', depotId!)
          .eq('kind', 'gate_out')
          .is('superseded_by', null)
          .is('visit.out_at', null)
          .order('occurred_at', { ascending: false })
          .limit(30)) as typeof res;
      }

      if (res.error) throw res.error;

      const rawRows = (res.data ?? []) as Array<Record<string, unknown>>;
      const visitIds = rawRows
        .map((r) => (r.visit_id ? String(r.visit_id) : ''))
        .filter(Boolean);
      const surveyIds = rawRows.map((r) => String(r.id)).filter(Boolean);

      const photoSlotsByVisit = new Map<string, Set<string>>();
      const surveyToVisit = new Map<string, string>();
      for (const r of rawRows) {
        if (r.id && r.visit_id) surveyToVisit.set(String(r.id), String(r.visit_id));
      }
      const addSlot = (vId: string, slot: string) => {
        let s = photoSlotsByVisit.get(vId);
        if (!s) {
          s = new Set<string>();
          photoSlotsByVisit.set(vId, s);
        }
        s.add(slot.toUpperCase());
      };

      if (visitIds.length > 0) {
        const reqs = [
          supabase
            .from('photos')
            .select('visit_id, owner_id, slot_code')
            .eq('depot_id', depotId!)
            .in('stage', ['GATE_OUT', 'OUT'])
            .eq('is_current', true)
            .in('visit_id', visitIds),
        ];
        if (surveyIds.length > 0) {
          reqs.push(
            supabase
              .from('photos')
              .select('visit_id, owner_id, slot_code')
              .eq('depot_id', depotId!)
              .in('stage', ['GATE_OUT', 'OUT'])
              .eq('is_current', true)
              .in('owner_id', surveyIds)
          );
        }
        const phResults = await Promise.all(reqs);
        for (const pr of phResults) {
          for (const ph of pr.data ?? []) {
            const slot = String(ph.slot_code ?? '');
            if (!slot) continue;
            if (ph.visit_id) addSlot(String(ph.visit_id), slot);
            if (ph.owner_id) {
              const mv = surveyToVisit.get(String(ph.owner_id));
              if (mv) addSlot(mv, slot);
            }
          }
        }
      }

      return rawRows.map((r) => {
        const vRel = r.visit;
        const vObj = (Array.isArray(vRel) ? vRel[0] : vRel) as {
          id?: string;
          container?: {
            number?: string;
            iso_code?: string | null;
            owner?: { name?: string } | Array<{ name?: string }> | null;
          } | Array<unknown> | null;
          placements?: Array<{
            tier?: number | null;
            removed_at?: string | null;
            slot?: { code?: string } | Array<{ code?: string }> | null;
          }>;
        } | null;
        const cRel = vObj?.container;
        const cObj = (Array.isArray(cRel) ? cRel[0] : cRel) as {
          number?: string;
          iso_code?: string | null;
          owner?: { name?: string } | Array<{ name?: string }> | null;
        } | null;
        const oRel = cObj?.owner;
        const oObj = (Array.isArray(oRel) ? oRel[0] : oRel) as { name?: string } | null;
        const activePl = (vObj?.placements ?? []).find((p) => !p.removed_at);
        const sRel = activePl?.slot;
        const sObj = (Array.isArray(sRel) ? sRel[0] : sRel) as { code?: string } | null;
        const vId = String(r.visit_id ?? '');
        const parsed = parseGateOutSurveyDetails(
          r.gate_out_meta,
          (r.remarks as string | null) ?? '',
          (r.seal_no as string | null) ?? null
        );

        return {
          visit_id: vId,
          survey_id: String(r.id),
          survey_number: (r.number as string | null) ?? null,
          survey_mode: r.mode === 'quick' ? 'quick' : 'full',
          container_no: cObj?.number ?? '—',
          iso_code: cObj?.iso_code ?? null,
          line_name: oObj?.name ?? null,
          slot_code: sObj?.code ?? null,
          tier: typeof activePl?.tier === 'number' ? activePl.tier : null,
          grade: (r.grade as string | null) ?? null,
          seal_no: parsed.meta.seal_no ?? ((r.seal_no as string | null) ?? null),
          remarks: parsed.notes,
          gate_out_meta: parsed.meta,
          photo_count: photoSlotsByVisit.get(vId)?.size ?? 0,
          occurred_at: String(r.occurred_at ?? ''),
        };
      });
    },
  });
}

export interface VisitGateInPrefillData {
  visit_id: string;
  container_no: string;
  iso_code: string | null;
  owner_party_id: string | null;
  in_type: string | null;
  from_party_id: string | null;
  truck_no: string | null;
  transporter_id: string | null;
  driver_name: string | null;
  driver_mobile: string | null;
  driver_licence: string | null;
  gate: string | null;
  lane: string | null;
  survey: {
    id: string;
    number: string | null;
    mode: 'full' | 'quick';
    grade: 'A' | 'B' | 'C' | 'D';
    cleanliness: string;
    send_to: 'stack' | 'wash' | 'estimate' | 'pti';
    seal_no: string | null;
    remarks: string;
  } | null;
  damages: Array<{
    id: string;
    face: string;
    x: number | null;
    y: number | null;
    damage_code: string;
    size_cm: number | null;
    remark: string;
  }>;
  photo_count: number;
  photos: Array<{
    photoId: string;
    slotCode: string;
    signedUrl: string;
    sha256: string;
    bytes: number;
    source: 'phone' | 'desk_webcam' | 'file';
    takenAt: string;
  }>;
  gate_pass_no: string | null;
  eir_no: string | null;
}

/** Loads every detail saved by the surveyor for a visit so desk /gate-in prefills 100% from Supabase. */
export function useVisitGateInPrefill(visitId: string | null) {
  return useQuery({
    queryKey: ['visit-gatein-prefill', visitId],
    enabled: Boolean(visitId) && isSupabaseConfigured(),
    staleTime: 0,
    refetchInterval: (query) => {
      const d = query.state.data;
      return d && d.photo_count < 8 ? 3_000 : false;
    },
    queryFn: async (): Promise<VisitGateInPrefillData | null> => {
      const supabase = getSupabaseBrowserClient();
      const { data: v, error } = await supabase
        .from('container_visits')
        .select(
          'id, in_type, from_party_id, in_truck, in_driver, grade, cleanliness, container:containers(number, iso_code, owner_party_id)'
        )
        .eq('id', visitId!)
        .maybeSingle();
      if (error || !v) return null;

      const [gtRes, svRes] = await Promise.all([
        supabase
          .from('gate_transactions')
          .select('truck_no, transporter_id, driver_name, driver_mobile, driver_licence, gate, lane, gate_pass_no, eir_no')
          .eq('visit_id', visitId!)
          .eq('direction', 'in')
          .order('occurred_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabase
          .from('surveys')
          .select('id, number, mode, grade, cleanliness, send_to, seal_no, remarks')
          .eq('visit_id', visitId!)
          .eq('kind', 'gate_in')
          .is('superseded_by', null)
          .order('occurred_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);

      const sv = svRes.data as {
        id: string;
        number: string | null;
        mode: string | null;
        grade: string | null;
        cleanliness: string | null;
        send_to: string | null;
        seal_no: string | null;
        remarks: string | null;
      } | null;

      const [dmgRes, phRes] = await Promise.all([
        sv
          ? supabase
              .from('survey_damages')
              .select('id, face, x, y, damage_code, size_cm, remark')
              .eq('survey_id', sv.id)
              .order('created_at')
          : Promise.resolve({ data: [] as Array<Record<string, unknown>> }),
        sv
          ? supabase
              .from('photos')
              .select('id, slot_code, storage_path, sha256, bytes, source, taken_at')
              .eq('is_current', true)
              .or(`visit_id.eq.${visitId!},owner_id.eq.${sv.id}`)
              .order('taken_at', { ascending: true })
          : supabase
              .from('photos')
              .select('id, slot_code, storage_path, sha256, bytes, source, taken_at')
              .eq('is_current', true)
              .eq('visit_id', visitId!)
              .order('taken_at', { ascending: true }),
      ]);

      const rawPhotos = (phRes.data ?? []) as Array<{
        id: string;
        slot_code: string | null;
        storage_path: string | null;
        sha256: string | null;
        bytes: number | null;
        source: string | null;
        taken_at: string | null;
      }>;
      const signedPhotos = (
        await Promise.all(
          rawPhotos.map(async (ph) => {
            if (!ph.storage_path) return null;
            const { data: signed } = await supabase.storage
              .from('photos')
              .createSignedUrl(ph.storage_path, 3600);
            if (!signed?.signedUrl) return null;
            const src =
              ph.source === 'desk_webcam' || ph.source === 'file' ? ph.source : 'phone';
            return {
              photoId: String(ph.id),
              slotCode: String(ph.slot_code ?? 'FRONT'),
              signedUrl: signed.signedUrl,
              sha256: String(ph.sha256 ?? ''),
              bytes: Number(ph.bytes ?? 0),
              source: src as 'phone' | 'desk_webcam' | 'file',
              takenAt: String(ph.taken_at ?? new Date().toISOString()),
            };
          })
        )
      ).filter((x): x is NonNullable<typeof x> => Boolean(x));

      const c = (Array.isArray(v.container) ? v.container[0] : v.container) as {
        number?: string;
        iso_code?: string | null;
        owner_party_id?: string | null;
      } | null;
      const gt = gtRes.data as Record<string, unknown> | null;
      const gradeVal = (sv?.grade ?? v.grade ?? 'B').toUpperCase();
      const sendToVal = sv?.send_to ?? 'stack';

      return {
        visit_id: String(v.id),
        container_no: c?.number ?? '',
        iso_code: c?.iso_code ?? null,
        owner_party_id: c?.owner_party_id ?? null,
        in_type: (v.in_type as string | null) ?? null,
        from_party_id: (v.from_party_id as string | null) ?? null,
        truck_no: (gt?.truck_no as string | null) ?? (v.in_truck as string | null) ?? null,
        transporter_id: (gt?.transporter_id as string | null) ?? null,
        driver_name: (gt?.driver_name as string | null) ?? (v.in_driver as string | null) ?? null,
        driver_mobile: (gt?.driver_mobile as string | null) ?? null,
        driver_licence: (gt?.driver_licence as string | null) ?? null,
        gate: (gt?.gate as string | null) ?? null,
        lane: (gt?.lane as string | null) ?? null,
        survey: sv
          ? {
              id: sv.id,
              number: sv.number,
              mode: sv.mode === 'quick' ? 'quick' : 'full',
              grade: (['A', 'B', 'C', 'D'].includes(gradeVal) ? gradeVal : 'B') as 'A' | 'B' | 'C' | 'D',
              cleanliness: sv.cleanliness ?? 'clean',
              send_to: (['stack', 'wash', 'estimate', 'pti'].includes(sendToVal)
                ? sendToVal
                : 'stack') as 'stack' | 'wash' | 'estimate' | 'pti',
              seal_no: sv.seal_no,
              remarks: sv.remarks ?? '',
            }
          : null,
        damages: (dmgRes.data ?? []).map((d) => ({
          id: String(d.id),
          face: String(d.face ?? 'left'),
          x: d.x !== null && d.x !== undefined ? Number(d.x) : null,
          y: d.y !== null && d.y !== undefined ? Number(d.y) : null,
          damage_code: String(d.damage_code ?? 'DT'),
          size_cm: d.size_cm !== null && d.size_cm !== undefined ? Number(d.size_cm) : null,
          remark: String(d.remark ?? ''),
        })),
        photo_count: rawPhotos.length,
        photos: signedPhotos,
        gate_pass_no: (gt?.gate_pass_no as string | null) ?? null,
        eir_no: (gt?.eir_no as string | null) ?? null,
      };
    },
  });
}

export function useSurveysList(depotId: string | null) {
  return useQuery({
    queryKey: ['surveys-list', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 15_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const [svRes, gtOutRes, profRes] = await Promise.all([
        (async () => {
          const withCancel = await supabase
            .from('surveys')
            .select(
              'id, visit_id, pending_container_no, kind, mode, grade, condition, cleanliness, remarks, send_to, number, surveyor_id, occurred_at, is_late_flagged, cancelled_at, superseded_by, visit:container_visits(id, photo_status, photos_due_at, status, out_at, grade, container:containers(number, iso_code, owner:parties!containers_owner_party_id_fkey(name, short_name)), placements(removed_at, slot:slots(code)), gate_transactions(direction, gate_pass_no, eir_no))'
            )
            .eq('depot_id', depotId!)
            .is('cancelled_at', null)
            .is('superseded_by', null)
            .order('occurred_at', { ascending: false })
            .limit(150);
          if (withCancel.error?.message?.includes('cancelled_at')) {
            return supabase
              .from('surveys')
              .select(
                'id, visit_id, pending_container_no, kind, mode, grade, condition, cleanliness, remarks, send_to, number, surveyor_id, occurred_at, is_late_flagged, visit:container_visits(id, photo_status, photos_due_at, status, out_at, grade, container:containers(number, iso_code, owner:parties!containers_owner_party_id_fkey(name, short_name)), placements(removed_at, slot:slots(code)), gate_transactions(direction, gate_pass_no, eir_no))'
              )
              .eq('depot_id', depotId!)
              .is('superseded_by', null)
              .order('occurred_at', { ascending: false })
              .limit(150);
          }
          return withCancel;
        })(),
        (async () => {
          const withStrictCols = await supabase
            .from('gate_transactions')
            .select(
              'id, visit_id, direction, gate_pass_no, eir_no, occurred_at, completed_at, clerk_id, surveyor_id, cancelled_at, visit:container_visits(id, photo_status, photos_due_at, status, out_at, grade, container:containers(number, iso_code, owner:parties!containers_owner_party_id_fkey(name, short_name)), placements(removed_at, slot:slots(code)), gate_transactions(direction, gate_pass_no, eir_no))'
            )
            .eq('depot_id', depotId!)
            .eq('direction', 'out')
            .is('cancelled_at', null)
            .order('occurred_at', { ascending: false })
            .limit(150);
          if (withStrictCols.error?.message?.includes('surveyor_id')) {
            const withCancel = await supabase
              .from('gate_transactions')
              .select(
                'id, visit_id, direction, gate_pass_no, eir_no, occurred_at, completed_at, clerk_id, cancelled_at, visit:container_visits(id, photo_status, photos_due_at, status, out_at, grade, container:containers(number, iso_code, owner:parties!containers_owner_party_id_fkey(name, short_name)), placements(removed_at, slot:slots(code)), gate_transactions(direction, gate_pass_no, eir_no))'
              )
              .eq('depot_id', depotId!)
              .eq('direction', 'out')
              .is('cancelled_at', null)
              .order('occurred_at', { ascending: false })
              .limit(150);
            if (!withCancel.error?.message?.includes('cancelled_at')) return withCancel;
            return supabase
              .from('gate_transactions')
              .select(
                'id, visit_id, direction, gate_pass_no, eir_no, occurred_at, completed_at, clerk_id, visit:container_visits(id, photo_status, photos_due_at, status, out_at, grade, container:containers(number, iso_code, owner:parties!containers_owner_party_id_fkey(name, short_name)), placements(removed_at, slot:slots(code)), gate_transactions(direction, gate_pass_no, eir_no))'
              )
              .eq('depot_id', depotId!)
              .eq('direction', 'out')
              .order('occurred_at', { ascending: false })
              .limit(150);
          }
          if (withStrictCols.error?.message?.includes('cancelled_at')) {
            return supabase
              .from('gate_transactions')
              .select(
                'id, visit_id, direction, gate_pass_no, eir_no, occurred_at, completed_at, clerk_id, visit:container_visits(id, photo_status, photos_due_at, status, out_at, grade, container:containers(number, iso_code, owner:parties!containers_owner_party_id_fkey(name, short_name)), placements(removed_at, slot:slots(code)), gate_transactions(direction, gate_pass_no, eir_no))'
              )
              .eq('depot_id', depotId!)
              .eq('direction', 'out')
              .order('occurred_at', { ascending: false })
              .limit(150);
          }
          return withStrictCols;
        })(),
        supabase.from('profiles').select('user_id, full_name').eq('active', true),
      ]);
      if (svRes.error) throw svRes.error;

      const rawRows = svRes.data ?? [];
      const rawGtOuts = gtOutRes.error ? [] : (gtOutRes.data ?? []);
      const profMap = new Map<string, string>();
      if (!profRes.error) {
        for (const p of profRes.data ?? []) {
          profMap.set(String(p.user_id), String(p.full_name));
        }
      }

      // Compute accurate photo counts across both visit_id and owner_id = survey.id, segmented by stage.
      const surveyIds = rawRows.map((r) => String(r.id));
      const visitIds = Array.from(
        new Set([
          ...rawRows.map((r) => (r.visit_id ? String(r.visit_id) : '')),
          ...rawGtOuts.map((g) => (g.visit_id ? String(g.visit_id) : '')),
        ].filter(Boolean))
      );
      const visitInPhotoSets = new Map<string, Set<string>>();
      const visitOutPhotoSets = new Map<string, Set<string>>();
      const visitAllPhotoSets = new Map<string, Set<string>>();
      const surveyPhotoSets = new Map<string, Set<string>>();
      const addTo = (m: Map<string, Set<string>>, k: string, v: string) => {
        let s = m.get(k);
        if (!s) {
          s = new Set<string>();
          m.set(k, s);
        }
        s.add(v);
      };
      const isOutStage = (stage: unknown) => {
        const s = String(stage ?? '').trim().toUpperCase();
        return s === 'GATE_OUT' || s === 'OUT';
      };

      const photoReqs = [];
      if (visitIds.length > 0) {
        photoReqs.push(
          supabase
            .from('photos')
            .select('id, visit_id, owner_id, stage')
            .eq('depot_id', depotId!)
            .eq('is_current', true)
            .in('visit_id', visitIds)
        );
      }
      if (surveyIds.length > 0) {
        photoReqs.push(
          supabase
            .from('photos')
            .select('id, visit_id, owner_id, stage')
            .eq('depot_id', depotId!)
            .eq('is_current', true)
            .in('owner_id', surveyIds)
        );
      }
      if (photoReqs.length > 0) {
        const results = await Promise.all(photoReqs);
        for (const res of results) {
          for (const ph of res.data ?? []) {
            const pId = String(ph.id);
            if (ph.visit_id) {
              const vId = String(ph.visit_id);
              addTo(visitAllPhotoSets, vId, pId);
              if (isOutStage(ph.stage)) addTo(visitOutPhotoSets, vId, pId);
              else addTo(visitInPhotoSets, vId, pId);
            }
            if (ph.owner_id) addTo(surveyPhotoSets, String(ph.owner_id), pId);
          }
        }
      }

      type VisitRel = {
        id?: string;
        photo_status?: string;
        photos_due_at?: string | null;
        status?: string;
        out_at?: string | null;
        grade?: string | null;
        container?: {
          number?: string;
          iso_code?: string | null;
          owner?: { name?: string; short_name?: string | null } | Array<{ name?: string; short_name?: string | null }> | null;
        } | Array<{
          number?: string;
          iso_code?: string | null;
          owner?: { name?: string; short_name?: string | null } | Array<{ name?: string; short_name?: string | null }> | null;
        }> | null;
        placements?: Array<{
          removed_at?: string | null;
          slot?: { code?: string } | Array<{ code?: string }> | null;
        }>;
        gate_transactions?: Array<{
          direction: string;
          gate_pass_no: string | null;
          eir_no: string | null;
        }>;
      } | null;

      const gateOutSurveyVisits = new Set<string>();
      const gateInSurveyIdByVisit = new Map<string, string>();
      for (const r of rawRows) {
        if (!r.visit_id) continue;
        const vId = String(r.visit_id);
        if (r.kind === 'gate_out') gateOutSurveyVisits.add(vId);
        if (r.kind === 'gate_in' && !gateInSurveyIdByVisit.has(vId)) {
          gateInSurveyIdByVisit.set(vId, String(r.id));
        }
      }

      const surveyRows = rawRows.map((r) => {
        const visitObj = (Array.isArray(r.visit) ? r.visit[0] : r.visit) as VisitRel;

        const cRel = visitObj?.container;
        const cObj = Array.isArray(cRel) ? cRel[0] : cRel;
        const oRel = cObj?.owner;
        const oObj = Array.isArray(oRel) ? oRel[0] : oRel;
        const activePl =
          (visitObj?.placements ?? []).find((p) => !p.removed_at) ??
          (visitObj?.placements ?? [])[0] ??
          null;
        const slotRel = activePl?.slot;
        const slotObj = Array.isArray(slotRel) ? slotRel[0] : slotRel;

        const targetDir = r.kind === 'gate_out' ? 'out' : 'in';
        const gts = visitObj?.gate_transactions ?? [];
        const matchTx = gts.find((t) => t.direction === targetDir) ?? (targetDir === 'in' ? gts[0] : null) ?? null;

        const combined = new Set<string>();
        if (r.visit_id) {
          const vId = String(r.visit_id);
          const stageSet =
            r.kind === 'gate_out'
              ? (visitOutPhotoSets.get(vId) ?? new Set<string>())
              : (visitInPhotoSets.get(vId) ?? visitAllPhotoSets.get(vId) ?? new Set<string>());
          for (const pid of stageSet) combined.add(pid);
        }
        for (const pid of surveyPhotoSets.get(String(r.id)) ?? []) combined.add(pid);

        return {
          id: String(r.id),
          survey_id: String(r.id) as string | null,
          visit_id: (r.visit_id as string | null) ?? null,
          pending_container_no: (r.pending_container_no as string | null) ?? null,
          kind: String(r.kind),
          mode: String(r.mode),
          grade: String(r.grade),
          condition: String(r.condition),
          cleanliness: String(r.cleanliness),
          remarks: String(r.remarks ?? ''),
          send_to: (r.send_to as string | null) ?? null,
          number: (r.number as string | null) ?? null,
          occurred_at: String(r.occurred_at),
          is_late_flagged: Boolean(r.is_late_flagged),
          surveyor_id: r.surveyor_id ? String(r.surveyor_id) : null,
          surveyor_name: r.surveyor_id ? (profMap.get(String(r.surveyor_id)) ?? 'Surveyor') : 'Surveyor',
          line_name: oObj?.short_name ?? oObj?.name ?? null,
          slot_code: slotObj?.code ?? null,
          gate_pass_no: matchTx?.gate_pass_no ?? null,
          eir_no: matchTx?.eir_no ?? null,
          photo_count: combined.size,
          photos_due_at: visitObj?.photos_due_at ?? null,
          out_at: visitObj?.out_at ?? null,
          visit: visitObj
            ? {
                id: visitObj.id,
                photo_status: visitObj.photo_status,
                status: visitObj.status,
                container: cObj ? { number: cObj.number, iso_code: cObj.iso_code } : null,
              }
            : null,
        };
      });

      // Ensure every completed Gate-Out also shows as its own explicit "Gate-Out" row
      // in EIR & Surveys even when Gate-Out was completed at the desk without a separate
      // gate_out survey row.
      const syntheticGateOutRows = rawGtOuts
        .filter((gt) => gt.visit_id && !gateOutSurveyVisits.has(String(gt.visit_id)))
        .map((gt) => {
          const visitObj = (Array.isArray(gt.visit) ? gt.visit[0] : gt.visit) as VisitRel;
          const vId = String(gt.visit_id);
          const cRel = visitObj?.container;
          const cObj = Array.isArray(cRel) ? cRel[0] : cRel;
          const oRel = cObj?.owner;
          const oObj = Array.isArray(oRel) ? oRel[0] : oRel;
          const activePl =
            (visitObj?.placements ?? []).find((p) => !p.removed_at) ??
            (visitObj?.placements ?? [])[0] ??
            null;
          const slotRel = activePl?.slot;
          const slotObj = Array.isArray(slotRel) ? slotRel[0] : slotRel;
          const outPhotos = visitOutPhotoSets.get(vId)?.size ?? 0;
          const allPhotos = visitAllPhotoSets.get(vId)?.size ?? 0;

          const gtSurveyorId = (gt as { surveyor_id?: string | null }).surveyor_id ?? null;
          return {
            id: `gt-out-${String(gt.id)}`,
            survey_id: gateInSurveyIdByVisit.get(vId) ?? null,
            visit_id: vId,
            pending_container_no: null as string | null,
            kind: 'gate_out',
            mode: 'desk',
            grade: String(visitObj?.grade ?? 'A'),
            condition: 'Sound',
            cleanliness: 'clean',
            remarks: '',
            send_to: null as string | null,
            number: null as string | null,
            occurred_at: String(gt.completed_at ?? gt.occurred_at),
            is_late_flagged: false,
            surveyor_id: gtSurveyorId ? String(gtSurveyorId) : null,
            surveyor_name: gtSurveyorId
              ? (profMap.get(String(gtSurveyorId)) ?? 'Surveyor')
              : gt.clerk_id
                ? (profMap.get(String(gt.clerk_id)) ?? 'Gate Desk')
                : 'Gate Desk',
            line_name: oObj?.short_name ?? oObj?.name ?? null,
            slot_code: slotObj?.code ?? null,
            gate_pass_no: (gt.gate_pass_no as string | null) ?? null,
            eir_no: (gt.eir_no as string | null) ?? null,
            photo_count: outPhotos > 0 ? outPhotos : allPhotos,
            photos_due_at: visitObj?.photos_due_at ?? null,
            out_at: visitObj?.out_at ?? String(gt.completed_at ?? gt.occurred_at),
            visit: visitObj
              ? {
                  id: visitObj.id,
                  photo_status: visitObj.photo_status,
                  status: visitObj.status,
                  container: cObj ? { number: cObj.number, iso_code: cObj.iso_code } : null,
                }
              : null,
          };
        });

      return [...surveyRows, ...syntheticGateOutRows]
        .filter((r) => !(r.kind !== 'gate_out' && r.slot_code === null && r.visit?.status === 'Closed'))
        .sort((a, b) => new Date(b.occurred_at).getTime() - new Date(a.occurred_at).getTime());
    },
  });
}

export interface MySurveyorHistoryRow {
  row_id: string;
  survey_id: string | null;
  gate_transaction_id: string | null;
  visit_id: string | null;
  direction: 'in' | 'out';
  kind: 'gate_in' | 'gate_out';
  mode: string;
  container_no: string;
  iso_code: string | null;
  grade: string;
  condition: string;
  survey_number: string | null;
  truck_no: string;
  slot_code: string | null;
  gate_pass_no: string | null;
  eir_no: string | null;
  gate_completed: boolean;
  photo_count: number;
  status: string;
  occurred_at: string;
  completed_at: string | null;
  surveyor_id: string;
  surveyor_name: string;
  surveyor_email: string | null;
}

/**
 * Strictly database-backed history for the CURRENT signed-in surveyor ONLY.
 * Calls public.get_my_surveyor_history (enforces auth.uid() inside Postgres),
 * with a strict surveyor_id = userId fallback if the migration has not been run yet.
 * Never returns another surveyor's records.
 */
export function useMySurveyorHistory(depotId: string | null, userId: string | null) {
  return useQuery({
    queryKey: ['my-surveyor-history', depotId, userId],
    enabled: Boolean(depotId) && Boolean(userId) && isSupabaseConfigured(),
    staleTime: 10_000,
    queryFn: async (): Promise<MySurveyorHistoryRow[]> => {
      if (!depotId || !userId) return [];
      const supabase = getSupabaseBrowserClient();

      const rpcRes = await supabase.rpc('get_my_surveyor_history', {
        p_depot_id: depotId,
        p_direction: null,
        p_limit: 150,
      });

      if (!rpcRes.error && Array.isArray(rpcRes.data)) {
        return (rpcRes.data as Array<Record<string, unknown>>).map((r) => ({
          row_id: String(r.row_id),
          survey_id: r.survey_id ? String(r.survey_id) : null,
          gate_transaction_id: r.gate_transaction_id ? String(r.gate_transaction_id) : null,
          visit_id: r.visit_id ? String(r.visit_id) : null,
          direction: String(r.direction) === 'out' ? 'out' : 'in',
          kind: String(r.kind) === 'gate_out' ? 'gate_out' : 'gate_in',
          mode: String(r.mode ?? 'full'),
          container_no: String(r.container_no ?? ''),
          iso_code: r.iso_code ? String(r.iso_code) : null,
          grade: String(r.grade ?? 'A'),
          condition: String(r.condition ?? 'sound'),
          survey_number: r.survey_number ? String(r.survey_number) : null,
          truck_no: String(r.truck_no ?? ''),
          slot_code: r.slot_code ? String(r.slot_code) : null,
          gate_pass_no: r.gate_pass_no ? String(r.gate_pass_no) : null,
          eir_no: r.eir_no ? String(r.eir_no) : null,
          gate_completed: Boolean(r.gate_completed),
          photo_count: Number(r.photo_count ?? 0),
          status: String(r.status ?? 'Pending Desk'),
          occurred_at: String(r.occurred_at),
          completed_at: r.completed_at ? String(r.completed_at) : null,
          surveyor_id: String(r.surveyor_id ?? userId),
          surveyor_name: String(r.surveyor_name ?? 'Surveyor'),
          surveyor_email: r.surveyor_email ? String(r.surveyor_email) : null,
        }));
      }

      // Strict fallback before migration 20261231170000 is run: query ONLY rows where surveyor_id = userId
      const fbRes = await supabase
        .from('surveys')
        .select(
          'id, visit_id, pending_container_no, kind, mode, grade, condition, number, surveyor_id, occurred_at, visit:container_visits(status, container:containers(number, iso_code), placements(removed_at, slot:slots(code)), gate_transactions(direction, truck_no, gate_pass_no, eir_no, completed_at))'
        )
        .eq('depot_id', depotId)
        .eq('surveyor_id', userId)
        .is('superseded_by', null)
        .in('kind', ['gate_in', 'gate_out'])
        .order('occurred_at', { ascending: false })
        .limit(150);

      if (fbRes.error || !fbRes.data) return [];

      return fbRes.data.map((r) => {
        const visitObj = (Array.isArray(r.visit) ? r.visit[0] : r.visit) as {
          status?: string;
          container?: { number?: string; iso_code?: string | null } | Array<{ number?: string; iso_code?: string | null }> | null;
          placements?: Array<{ removed_at?: string | null; slot?: { code?: string } | Array<{ code?: string }> | null }>;
          gate_transactions?: Array<{ direction: string; truck_no: string | null; gate_pass_no: string | null; eir_no: string | null; completed_at: string | null }>;
        } | null;
        const cObj = Array.isArray(visitObj?.container) ? visitObj?.container[0] : visitObj?.container;
        const activePl =
          (visitObj?.placements ?? []).find((p) => !p.removed_at) ?? (visitObj?.placements ?? [])[0] ?? null;
        const slotObj = Array.isArray(activePl?.slot) ? activePl?.slot[0] : activePl?.slot;
        const dir: 'in' | 'out' = r.kind === 'gate_out' ? 'out' : 'in';
        const matchGt = (visitObj?.gate_transactions ?? []).find((g) => g.direction === dir) ?? null;

        return {
          row_id: `srv-${String(r.id)}`,
          survey_id: String(r.id),
          gate_transaction_id: null,
          visit_id: r.visit_id ? String(r.visit_id) : null,
          direction: dir,
          kind: dir === 'out' ? 'gate_out' : 'gate_in',
          mode: String(r.mode ?? 'full'),
          container_no: String(cObj?.number ?? r.pending_container_no ?? ''),
          iso_code: cObj?.iso_code ?? null,
          grade: String(r.grade ?? 'A'),
          condition: String(r.condition ?? 'sound'),
          survey_number: r.number ? String(r.number) : null,
          truck_no: String(matchGt?.truck_no ?? ''),
          slot_code: slotObj?.code ?? null,
          gate_pass_no: matchGt?.gate_pass_no ?? null,
          eir_no: matchGt?.eir_no ?? null,
          gate_completed: Boolean(matchGt?.gate_pass_no && matchGt?.completed_at),
          photo_count: 0,
          status: String(visitObj?.status ?? 'Pending Desk'),
          occurred_at: String(r.occurred_at),
          completed_at: matchGt?.completed_at ?? null,
          surveyor_id: userId,
          surveyor_name: 'Surveyor',
          surveyor_email: null,
        };
      });
    },
  });
}

export interface PhotoArchiveVisitRow {
  visit_id: string;
  container_no: string;
  iso_code: string | null;
  owner_name: string | null;
  status: string;
  grade: string | null;
  photo_status: string;
  slot_code: string | null;
  tier: number | null;
  in_at: string | null;
  out_at: string | null;
  photo_count: number;
  has_survey: boolean;
  has_gate_pass: boolean;
  has_eir: boolean;
  survey_number: string | null;
  gate_pass_no: string | null;
  eir_no: string | null;
}

export function usePhotoArchiveData(depotId: string | null) {
  return useQuery({
    queryKey: ['photo-archive', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 15_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const [archivesRes, exportsRes, pendingRes, visitsRes] = await Promise.all([
        supabase
          .from('photo_archives')
          .select('id, visit_id, container_no, storage_path, photo_count, bytes, sha256, made_at, version')
          .eq('depot_id', depotId!)
          .order('made_at', { ascending: false })
          .limit(100),
        supabase
          .from('photo_exports')
          .select('id, filters, status, parts, visit_count, photo_count, bytes, error, expires_at, created_at')
          .eq('depot_id', depotId!)
          .order('created_at', { ascending: false })
          .limit(50),
        supabase
          .from('v_pending_photos')
          .select('*')
          .eq('depot_id', depotId!),
        supabase
          .from('container_visits')
          .select(
            'id, status, grade, photo_status, in_at, out_at, container:containers(number, iso_code, owner:parties!containers_owner_party_id_fkey(name)), placements(tier, removed_at, slot:slots(code)), surveys(id, number, kind), gate_transactions(direction, gate_pass_no, eir_no)'
          )
          .eq('depot_id', depotId!)
          .order('in_at', { ascending: false })
          .limit(100),
      ]);

      // Gracefully tolerate individual read errors on optional worker tables so the main
      // live container ZIP bundle list ALWAYS works.
      const rawArchives = archivesRes.error ? [] : (archivesRes.data ?? []);
      const rawExports = exportsRes.error ? [] : (exportsRes.data ?? []);
      const rawPending = pendingRes.error
        ? []
        : (pendingRes.data ?? []).filter((p) =>
            Boolean((p as { slot_code?: string | null }).slot_code)
          );
      if (visitsRes.error) throw visitsRes.error;
      const rawVisits = visitsRes.data ?? [];

      // Collect photo counts across ALL visits (including pre-link owner_id = survey_id photos)
      const visitIds = rawVisits.map((v) => String(v.id));
      const surveyToVisit = new Map<string, string>();
      for (const v of rawVisits) {
        const svs = (v.surveys ?? []) as Array<{ id: string }>;
        for (const sv of svs) {
          surveyToVisit.set(sv.id, String(v.id));
        }
      }
      const allSurveyIds = Array.from(surveyToVisit.keys());

      const photoSets = new Map<string, Set<string>>();
      const addPhoto = (visitId: string, photoId: string) => {
        let s = photoSets.get(visitId);
        if (!s) {
          s = new Set<string>();
          photoSets.set(visitId, s);
        }
        s.add(photoId);
      };

      if (visitIds.length > 0) {
        const photoPromises = [
          supabase
            .from('photos')
            .select('id, visit_id, owner_id')
            .eq('depot_id', depotId!)
            .eq('is_current', true)
            .in('visit_id', visitIds),
        ];
        if (allSurveyIds.length > 0) {
          photoPromises.push(
            supabase
              .from('photos')
              .select('id, visit_id, owner_id')
              .eq('depot_id', depotId!)
              .eq('is_current', true)
              .in('owner_id', allSurveyIds)
          );
        }
        const photoResults = await Promise.all(photoPromises);
        for (const pRes of photoResults) {
          for (const ph of pRes.data ?? []) {
            const pId = String(ph.id);
            const vId = ph.visit_id ? String(ph.visit_id) : null;
            const oId = ph.owner_id ? String(ph.owner_id) : null;
            if (vId) addPhoto(vId, pId);
            if (oId) {
              const mapped = surveyToVisit.get(oId);
              if (mapped) addPhoto(mapped, pId);
            }
          }
        }
      }

      const visits: PhotoArchiveVisitRow[] = rawVisits.map((v) => {
        const vId = String(v.id);
        const containerObj = (Array.isArray(v.container) ? v.container[0] : v.container) as {
          number?: string;
          iso_code?: string | null;
          owner?: { name?: string } | Array<{ name?: string }> | null;
        } | null;
        const ownerRel = containerObj?.owner;
        const ownerObj = Array.isArray(ownerRel) ? ownerRel[0] : ownerRel;

        const placements = (v.placements ?? []) as Array<{
          tier?: number | null;
          removed_at?: string | null;
          slot?: { code?: string } | Array<{ code?: string }> | null;
        }>;
        const activePlacement =
          placements.find((p) => !p.removed_at) ?? placements[0] ?? null;
        const slotRel = activePlacement?.slot;
        const slotObj = Array.isArray(slotRel) ? slotRel[0] : slotRel;

        const surveys = (v.surveys ?? []) as Array<{ id: string; number: string | null; kind: string }>;
        const primarySurvey = surveys.find((s) => s.kind === 'gate_in') ?? surveys[0] ?? null;

        const gts = (v.gate_transactions ?? []) as Array<{
          direction: string;
          gate_pass_no: string | null;
          eir_no: string | null;
        }>;
        const gpTx = gts.find((t) => Boolean(t.gate_pass_no));
        const eirTx = gts.find((t) => Boolean(t.eir_no));

        return {
          visit_id: vId,
          container_no: containerObj?.number ?? '—',
          iso_code: containerObj?.iso_code ?? null,
          owner_name: ownerObj?.name ?? null,
          status: String(v.status ?? ''),
          grade: (v.grade as string | null) ?? null,
          photo_status: String(v.photo_status ?? 'none'),
          slot_code: slotObj?.code ?? null,
          tier: activePlacement?.tier ?? null,
          in_at: (v.in_at as string | null) ?? null,
          out_at: (v.out_at as string | null) ?? null,
          photo_count: photoSets.get(vId)?.size ?? 0,
          has_survey: Boolean(primarySurvey),
          has_gate_pass: Boolean(gpTx?.gate_pass_no),
          has_eir: Boolean(eirTx?.eir_no),
          survey_number: primarySurvey?.number ?? null,
          gate_pass_no: gpTx?.gate_pass_no ?? null,
          eir_no: eirTx?.eir_no ?? null,
        };
      }).filter((v) => Boolean(v.slot_code));

      const archives = await Promise.all(
        rawArchives.map(async (row) => {
          try {
            const { data } = await supabase.storage
              .from('records')
              .createSignedUrl(row.storage_path as string, 3600);
            return { ...row, signed_url: data?.signedUrl ?? null };
          } catch {
            return { ...row, signed_url: null };
          }
        })
      );

      const exportsWithUrls = await Promise.all(
        rawExports.map(async (row) => {
          const rawParts = Array.isArray(row.parts)
            ? (row.parts as Array<{ path?: string; label?: string; bytes?: number }>)
            : [];
          const parts =
            row.status === 'ready'
              ? await Promise.all(
                  rawParts.map(async (pt) => {
                    if (!pt.path) return { ...pt, signed_url: null };
                    try {
                      const { data } = await supabase.storage
                        .from('exports')
                        .createSignedUrl(pt.path, 3600);
                      return { ...pt, signed_url: data?.signedUrl ?? null };
                    } catch {
                      return { ...pt, signed_url: null };
                    }
                  })
                )
              : rawParts.map((pt) => ({ ...pt, signed_url: null }));
          return { ...row, parts };
        })
      );

      return {
        visits,
        archives: archives as Array<{
          id: string;
          visit_id: string;
          container_no: string;
          storage_path: string;
          photo_count: number;
          bytes: number;
          sha256: string;
          made_at: string;
          version: number;
          signed_url: string | null;
        }>,
        exports: exportsWithUrls as Array<{
          id: string;
          filters: Record<string, unknown>;
          status: string;
          parts: Array<{ path?: string; label?: string; bytes?: number; signed_url: string | null }>;
          visit_count: number;
          photo_count: number;
          bytes: number;
          error: string | null;
          expires_at: string;
          created_at: string;
        }>,
        pendingPhotos: (rawPending as PendingPhotoRow[]).filter((p) => Boolean(p.slot_code)),
        warnings: [
          archivesRes.error ? `photo_archives: ${archivesRes.error.message}` : null,
          exportsRes.error ? `photo_exports: ${exportsRes.error.message}` : null,
          pendingRes.error ? `v_pending_photos: ${pendingRes.error.message}` : null,
        ].filter(Boolean) as string[],
      };
    },
  });
}

// ============================================================================
// Batch 3 Hooks: Work Orders, Equipment, ROs, Leasing, Repo, Contracts & Gate Out
// ============================================================================

export function useWorkOrders(depotId: string | null) {
  return useQuery({
    queryKey: ['work-orders', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 10_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const [woRes, eqRes] = await Promise.all([
        supabase
          .from('work_orders')
          .select(
            'id, kind, visit_id, from_ref, to_ref, equipment_id, assigned_to, status, started_at, completed_at, created_at, visit:container_visits(id, status, container:containers(number, iso_code))'
          )
          .eq('depot_id', depotId!)
          .order('created_at', { ascending: false })
          .limit(120),
        supabase
          .from('equipment')
          .select('id, code, name, kind, hour_meter, active')
          .eq('depot_id', depotId!)
          .order('code'),
      ]);
      if (woRes.error) throw woRes.error;
      if (eqRes.error) throw eqRes.error;
      return {
        workOrders: (woRes.data ?? []) as Array<{
          id: string;
          kind: string;
          visit_id: string;
          from_ref: string | null;
          to_ref: string | null;
          equipment_id: string | null;
          assigned_to: string | null;
          status: string;
          started_at: string | null;
          completed_at: string | null;
          created_at: string;
          visit: {
            id?: string;
            status?: string;
            container?: { number?: string; iso_code?: string | null } | null;
          } | null;
        }>,
        equipment: (eqRes.data ?? []) as Array<{
          id: string;
          code: string;
          name: string;
          kind: string;
          hour_meter: number | null;
          active: boolean;
        }>,
      };
    },
  });
}

export function useReleaseOrders(depotId: string | null) {
  return useQuery({
    queryKey: ['release-orders', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 10_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const { data, error } = await supabase
        .from('release_orders')
        .select(
          'id, number, booking_no, line_id, exporter_id, cha_id, vessel, voyage, pod, valid_till, status, version, created_at, line:parties!release_orders_line_id_fkey(name, short_name), exporter:parties!release_orders_exporter_id_fkey(name, short_name), lines:release_order_lines(id, size_type, grade, qty, issued)'
        )
        .eq('depot_id', depotId!)
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      return (data ?? []) as Array<{
        id: string;
        number: string;
        booking_no: string;
        line_id: string;
        exporter_id: string | null;
        cha_id: string | null;
        vessel: string | null;
        voyage: string | null;
        pod: string | null;
        valid_till: string;
        status: string;
        version: number;
        created_at: string;
        line: { name?: string; short_name?: string | null } | null;
        exporter: { name?: string; short_name?: string | null } | null;
        lines: Array<{ id: string; size_type: string; grade: string; qty: number; issued: number }>;
      }>;
    },
  });
}

export function useLeasingAuthorities(depotId: string | null) {
  return useQuery({
    queryKey: ['leasing-authorities', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 15_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const { data, error } = await supabase
        .from('leasing_authorities')
        .select(
          'id, kind, number, lessor_id, lessee_id, size_type, qty, used, valid_till, status, version, lessor:parties!leasing_authorities_lessor_id_fkey(name, short_name), lessee:parties!leasing_authorities_lessee_id_fkey(name, short_name)'
        )
        .eq('depot_id', depotId!)
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      return (data ?? []) as Array<{
        id: string;
        kind: string;
        number: string;
        lessor_id: string;
        lessee_id: string | null;
        size_type: string;
        qty: number;
        used: number;
        valid_till: string;
        status: string;
        version: number;
        lessor: { name?: string; short_name?: string | null } | null;
        lessee: { name?: string; short_name?: string | null } | null;
      }>;
    },
  });
}

export function useRepoOrders(depotId: string | null) {
  return useQuery({
    queryKey: ['repo-orders', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 15_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const { data, error } = await supabase
        .from('repo_orders')
        .select(
          'id, number, line_id, vessel, voyage, port, cut_off_at, size_type, grade, qty, sent, status, version, line:parties!repo_orders_line_id_fkey(name, short_name)'
        )
        .eq('depot_id', depotId!)
        .order('created_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      return (data ?? []) as Array<{
        id: string;
        number: string;
        line_id: string;
        vessel: string | null;
        voyage: string | null;
        port: string;
        cut_off_at: string | null;
        size_type: string;
        grade: string;
        qty: number;
        sent: number;
        status: string;
        version: number;
        line: { name?: string; short_name?: string | null } | null;
      }>;
    },
  });
}

export function useContracts(depotId: string | null) {
  return useQuery({
    queryKey: ['contracts', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const { data, error } = await supabase
        .from('contracts')
        .select(
          'id, party_id, name, valid_from, valid_to, free_days, auto_approve_limit_paise, damage_recovery_allowed, active, version, party:parties(name, short_name)'
        )
        .eq('depot_id', depotId!)
        .order('valid_from', { ascending: false });
      if (error) throw error;
      return (data ?? []) as Array<{
        id: string;
        party_id: string;
        name: string;
        valid_from: string;
        valid_to: string | null;
        free_days: Record<string, number>;
        auto_approve_limit_paise: number;
        damage_recovery_allowed: boolean;
        active: boolean;
        version: number;
        party: { name?: string; short_name?: string | null } | null;
      }>;
    },
  });
}

export function useVisitCharges(visitId: string | null) {
  return useQuery({
    queryKey: ['visit-charges', visitId],
    enabled: Boolean(visitId) && isSupabaseConfigured(),
    staleTime: 5_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const { data, error } = await supabase
        .from('v_visit_charges')
        .select('*')
        .eq('visit_id', visitId!);
      if (error) throw error;
      return (data ?? []) as Array<Record<string, unknown>>;
    },
  });
}

// ============================================================================
// Batch 4 Hooks: Washing, M&R, Reefer PTI, Invoices, Recovery, Collections & Tariffs
// ============================================================================

export function useWashData(depotId: string | null) {
  return useQuery({
    queryKey: ['wash-data', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 10_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const [jobsRes, typesRes] = await Promise.all([
        supabase
          .from('wash_jobs')
          .select(
            'id, visit_id, wash_type_code, before_grade, after_grade, status, started_at, done_at, certificate_no, created_at, visit:container_visits(id, container:containers(number, iso_code))'
          )
          .eq('depot_id', depotId!)
          .order('created_at', { ascending: false })
          .limit(100),
        supabase
          .from('wash_types')
          .select('code, name, default_rate_paise, upgrades_grade')
          .eq('depot_id', depotId!)
          .eq('active', true)
          .order('code'),
      ]);
      if (jobsRes.error) throw jobsRes.error;
      if (typesRes.error) throw typesRes.error;
      return {
        jobs: (jobsRes.data ?? []) as Array<{
          id: string;
          visit_id: string;
          wash_type_code: string;
          before_grade: string | null;
          after_grade: string | null;
          status: string;
          started_at: string | null;
          done_at: string | null;
          certificate_no: string | null;
          created_at: string;
          visit: { id?: string; container?: { number?: string; iso_code?: string | null } | null } | null;
        }>,
        washTypes: (typesRes.data ?? []) as Array<{
          code: string;
          name: string;
          default_rate_paise: number;
          upgrades_grade: string | null;
        }>,
      };
    },
  });
}

export function useMrData(depotId: string | null) {
  return useQuery({
    queryKey: ['mr-data', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 10_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const [estRes, repRes, linesRes, pricesRes, dmgRes, methRes] = await Promise.all([
        supabase
          .from('estimates')
          .select(
            'id, number, visit_id, party_id, status, price_step, total_paise, quoted_paise, line_offer_paise, line_offer_by, line_offer_channel, line_offer_at, counter_paise, last_offer_side, final_paise, approved_paise, price_locked, reject_reason, approver_name, invoice_id, invoice_no, sent_at, decided_at, approval_ref, created_at, visit:container_visits(id, container:containers(number, iso_code)), party:parties(name, short_name)'
          )
          .eq('depot_id', depotId!)
          .order('created_at', { ascending: false })
          .limit(100),
        supabase
          .from('repair_jobs')
          .select('id, estimate_id, visit_id, status, started_at, done_at, created_at')
          .eq('depot_id', depotId!)
          .order('created_at', { ascending: false })
          .limit(100),
        supabase
          .from('estimate_lines')
          .select(
            'id, estimate_id, location_code, component, damage_code, method_code, qty, labour_hrs, labour_paise, material_paise, line_total_paise, payer, line_status'
          )
          .eq('depot_id', depotId!)
          .order('created_at', { ascending: true })
          .limit(1000),
        supabase
          .from('estimate_prices')
          .select('id, estimate_id, action, amount_paise, actor_user_id, actor_name, channel, note, created_at')
          .eq('depot_id', depotId!)
          .order('created_at', { ascending: false })
          .limit(1000),
        supabase
          .from('damage_codes')
          .select('code, name')
          .eq('depot_id', depotId!)
          .eq('active', true)
          .order('code'),
        supabase
          .from('repair_methods')
          .select('code, name')
          .eq('depot_id', depotId!)
          .eq('active', true)
          .order('code'),
      ]);
      if (estRes.error) throw estRes.error;
      if (repRes.error) throw repRes.error;
      if (linesRes.error) throw linesRes.error;
      if (pricesRes.error) throw pricesRes.error;
      return {
        estimates: (estRes.data ?? []) as Array<{
          id: string;
          number: string;
          visit_id: string;
          party_id: string | null;
          status: string;
          price_step: string;
          total_paise: number;
          quoted_paise: number | null;
          line_offer_paise: number | null;
          line_offer_by: string | null;
          line_offer_channel: string | null;
          line_offer_at: string | null;
          counter_paise: number | null;
          last_offer_side: string | null;
          final_paise: number | null;
          approved_paise: number;
          price_locked: boolean;
          reject_reason: string | null;
          approver_name: string | null;
          invoice_id: string | null;
          invoice_no: string | null;
          sent_at: string | null;
          decided_at: string | null;
          approval_ref: string | null;
          created_at: string;
          visit: { id?: string; container?: { number?: string; iso_code?: string | null } | null } | null;
          party: { name?: string; short_name?: string | null } | null;
        }>,
        repairs: (repRes.data ?? []) as Array<{
          id: string;
          estimate_id: string;
          visit_id: string;
          status: string;
          started_at: string | null;
          done_at: string | null;
          created_at: string;
        }>,
        lines: (linesRes.data ?? []) as Array<{
          id: string;
          estimate_id: string;
          location_code: string;
          component: string;
          damage_code: string;
          method_code: string;
          qty: number;
          labour_hrs: number;
          labour_paise: number;
          material_paise: number;
          line_total_paise: number;
          payer: string;
          line_status: string;
        }>,
        priceHistory: (pricesRes.data ?? []) as Array<{
          id: string;
          estimate_id: string;
          action:
            | 'quoted'
            | 'sent'
            | 'line_offer'
            | 'counter'
            | 'accepted'
            | 'final_typed'
            | 'rejected'
            | 'invoiced'
            | 'invoice_cancelled';
          amount_paise: number | null;
          actor_user_id: string | null;
          actor_name: string;
          channel: string | null;
          note: string | null;
          created_at: string;
        }>,
        damageCodes: (!dmgRes.error ? (dmgRes.data ?? []) : []) as Array<{ code: string; name: string }>,
        repairMethods: (!methRes.error ? (methRes.data ?? []) : []) as Array<{ code: string; name: string }>,
      };
    },
  });
}

export function useApprovedMrEstimates(depotId: string | null) {
  return useQuery({
    queryKey: ['approved-mr-estimates', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 15_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const { data, error } = await supabase
        .from('estimates')
        .select('id, party_id, number, quoted_paise, final_paise, total_paise')
        .eq('depot_id', depotId!)
        .eq('price_step', 'approved')
        .eq('price_locked', true)
        .is('invoice_id', null)
        .limit(500);
      if (error) {
        // Gracefully return empty if migration not yet applied
        return {} as Record<string, { count: number; taxablePaise: number; numbers: string[] }>;
      }
      const byParty = new Map<string, { count: number; taxablePaise: number; numbers: string[] }>();
      for (const row of data ?? []) {
        const key = row.party_id ? String(row.party_id) : '__none__';
        const prev = byParty.get(key) ?? { count: 0, taxablePaise: 0, numbers: [] };
        prev.count += 1;
        prev.taxablePaise += Number(row.final_paise ?? row.total_paise ?? 0);
        prev.numbers.push(String(row.number));
        byParty.set(key, prev);
      }
      return Object.fromEntries(byParty.entries());
    },
  });
}

export function usePtiData(depotId: string | null) {
  return useQuery({
    queryKey: ['pti-data', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 10_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const { data, error } = await supabase
        .from('pti_checks')
        .select(
          'id, visit_id, unit_make, set_point_c, supply_air_c, return_air_c, alarms, result, certificate_no, checked_at, visit:container_visits(id, container:containers(number, iso_code))'
        )
        .eq('depot_id', depotId!)
        .order('checked_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      return (data ?? []) as Array<{
        id: string;
        visit_id: string;
        unit_make: string;
        set_point_c: number | null;
        supply_air_c: number | null;
        return_air_c: number | null;
        alarms: string;
        result: string;
        certificate_no: string | null;
        checked_at: string;
        visit: { id?: string; container?: { number?: string; iso_code?: string | null } | null } | null;
      }>;
    },
  });
}

export function useInvoicesData(depotId: string | null) {
  return useQuery({
    queryKey: ['invoices-data', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 10_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const { data, error } = await supabase
        .from('invoices')
        .select(
          'id, number, seq_no, fy, kind, party_id, place_of_supply, taxable_paise, cgst_paise, sgst_paise, igst_paise, round_off_paise, total_paise, paid_paise, credited_paise, irn, ack_no, status, finalised_at, due_date, created_at, party:parties(name, short_name, gstin)'
        )
        .eq('depot_id', depotId!)
        .order('created_at', { ascending: false })
        .limit(150);
      if (error) throw error;
      return (data ?? []) as Array<{
        id: string;
        number: string | null;
        seq_no: number | null;
        fy: string;
        kind: string;
        party_id: string;
        place_of_supply: string;
        taxable_paise: number;
        cgst_paise: number;
        sgst_paise: number;
        igst_paise: number;
        round_off_paise: number;
        total_paise: number;
        paid_paise: number;
        credited_paise: number;
        irn: string | null;
        ack_no: string | null;
        status: string;
        finalised_at: string | null;
        due_date: string | null;
        created_at: string;
        party: { name?: string; short_name?: string | null; gstin?: string | null } | null;
      }>;
    },
  });
}

export function useInvoiceLines(invoiceId: string | null) {
  return useQuery({
    queryKey: ['invoice-lines', invoiceId],
    enabled: Boolean(invoiceId) && isSupabaseConfigured(),
    staleTime: 15_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const { data, error } = await supabase
        .from('invoice_lines')
        .select(
          'id, invoice_id, charge_id, estimate_id, quoted_paise, description, sac, qty, rate_paise, taxable_paise, gst_pct, cgst_paise, sgst_paise, igst_paise, total_paise'
        )
        .eq('invoice_id', invoiceId!)
        .order('created_at', { ascending: true });
      if (error) throw error;
      return (data ?? []) as Array<{
        id: string;
        invoice_id: string;
        charge_id: string | null;
        estimate_id: string | null;
        quoted_paise: number | null;
        description: string;
        sac: string;
        qty: number;
        rate_paise: number;
        taxable_paise: number;
        gst_pct: number;
        cgst_paise: number;
        sgst_paise: number;
        igst_paise: number;
        total_paise: number;
      }>;
    },
  });
}

export function useUnbilledChargeCounts(depotId: string | null) {
  return useQuery({
    queryKey: ['unbilled-charge-counts', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 15_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const { data, error } = await supabase
        .from('charges')
        .select('bill_to_party_id, taxable_paise')
        .eq('depot_id', depotId!)
        .eq('status', 'unbilled')
        .limit(1000);
      if (error) throw error;
      const byParty = new Map<string, { count: number; taxablePaise: number }>();
      for (const row of data ?? []) {
        const key = row.bill_to_party_id ? String(row.bill_to_party_id) : '__none__';
        const prev = byParty.get(key) ?? { count: 0, taxablePaise: 0 };
        prev.count += 1;
        prev.taxablePaise += Number(row.taxable_paise ?? 0);
        byParty.set(key, prev);
      }
      return Object.fromEntries(byParty.entries());
    },
  });
}

export function useDamageRecoveryData(depotId: string | null) {
  return useQuery({
    queryKey: ['damage-recovery', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 15_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const [linesRes, chargesRes, receiptsRes] = await Promise.all([
        supabase
          .from('estimate_lines')
          .select(
            'id, estimate_id, location_code, component, damage_code, method_code, payer, line_status, line_total_paise, estimate:estimates(number, visit_id, visit:container_visits(id, container:containers(number)))'
          )
          .eq('depot_id', depotId!)
          .neq('payer', 'line')
          .order('created_at', { ascending: false })
          .limit(100),
        supabase
          .from('charges')
          .select('id, visit_id, charge_code, taxable_paise, status, reason, created_at')
          .eq('depot_id', depotId!)
          .eq('status', 'unbilled')
          .order('created_at', { ascending: false })
          .limit(100),
        supabase
          .from('cash_receipts')
          .select(
            'id, visit_id, number, mode, amount_paise, reference, status, paid_at, created_at, visit:container_visits(container:containers(number))'
          )
          .eq('depot_id', depotId!)
          .order('created_at', { ascending: false })
          .limit(100),
      ]);
      if (linesRes.error) throw linesRes.error;
      if (chargesRes.error) throw chargesRes.error;

      // Load real signed Gate-In damage photos for recovery estimate lines (max 4 per visit)
      const rawLines = linesRes.data ?? [];
      const visitIds = Array.from(
        new Set(
          rawLines
            .map((l) => {
              const est = (Array.isArray(l.estimate) ? l.estimate[0] : l.estimate) as {
                visit_id?: string | null;
              } | null;
              return est?.visit_id ? String(est.visit_id) : '';
            })
            .filter(Boolean)
        )
      ).slice(0, 30);

      const photosByVisit: Record<
        string,
        Array<{ id: string; slot_code: string; signed_url: string }>
      > = {};

      if (visitIds.length > 0) {
        const phRes = await supabase
          .from('photos')
          .select('id, visit_id, slot_code, storage_path')
          .eq('depot_id', depotId!)
          .eq('is_current', true)
          .in('visit_id', visitIds)
          .limit(120);
        if (!phRes.error && (phRes.data ?? []).length > 0) {
          const picked = (phRes.data ?? []).filter((p) => {
            if (!p.visit_id || !p.storage_path) return false;
            const list = photosByVisit[String(p.visit_id)] ?? [];
            return list.length < 4;
          });
          await Promise.all(
            picked.map(async (p) => {
              const vid = String(p.visit_id);
              const { data: signed } = await supabase.storage
                .from('photos')
                .createSignedUrl(String(p.storage_path), 1800);
              if (signed?.signedUrl) {
                if (!photosByVisit[vid]) photosByVisit[vid] = [];
                if (photosByVisit[vid].length < 4) {
                  photosByVisit[vid].push({
                    id: String(p.id),
                    slot_code: String(p.slot_code),
                    signed_url: signed.signedUrl,
                  });
                }
              }
            })
          );
        }
      }

      return {
        recoveryLines: rawLines.map((l) => {
          const est = (Array.isArray(l.estimate) ? l.estimate[0] : l.estimate) as {
            number?: string;
            visit_id?: string | null;
            visit?: { id?: string; container?: { number?: string } | null } | null;
          } | null;
          return {
            id: String(l.id),
            estimate_id: String(l.estimate_id),
            location_code: String(l.location_code),
            component: String(l.component),
            damage_code: String(l.damage_code),
            method_code: String(l.method_code),
            payer: String(l.payer),
            line_status: String(l.line_status),
            line_total_paise: Number(l.line_total_paise),
            visit_id: est?.visit_id ?? est?.visit?.id ?? null,
            estimate: est
              ? {
                  number: est.number,
                  visit: est.visit,
                }
              : null,
          };
        }),
        unbilledCharges: (chargesRes.data ?? []) as Array<{
          id: string;
          visit_id: string;
          charge_code: string;
          taxable_paise: number;
          status: string;
          reason: string | null;
          created_at: string;
        }>,
        cashReceipts: (receiptsRes.error ? [] : (receiptsRes.data ?? [])).map((rc) => {
          const vis = (Array.isArray(rc.visit) ? rc.visit[0] : rc.visit) as {
            container?: { number?: string } | Array<{ number?: string }> | null;
          } | null;
          const cnt = Array.isArray(vis?.container) ? vis?.container[0] : vis?.container;
          return {
            id: String(rc.id),
            visit_id: String(rc.visit_id),
            number: String(rc.number),
            mode: String(rc.mode),
            amount_paise: Number(rc.amount_paise),
            reference: (rc.reference as string | null) ?? null,
            status: String(rc.status),
            paid_at: (rc.paid_at as string | null) ?? null,
            created_at: String(rc.created_at),
            container_no: cnt?.number ? String(cnt.number) : null,
          };
        }),
        photosByVisit,
      };
    },
  });
}

export function useCollectionsData(depotId: string | null) {
  return useQuery({
    queryKey: ['collections-data', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 15_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const [ageingRes, paymentsRes, openInvRes] = await Promise.all([
        supabase.from('v_ar_ageing').select('*').eq('depot_id', depotId!),
        supabase
          .from('payments')
          .select('id, party_id, mode, reference, amount_paise, tds_paise, unallocated_paise, received_at, party:parties(name)')
          .eq('depot_id', depotId!)
          .order('received_at', { ascending: false })
          .limit(100),
        supabase
          .from('invoices')
          .select('id, number, party_id, total_paise, paid_paise, credited_paise, status')
          .eq('depot_id', depotId!)
          .in('kind', ['tax', 'cash'])
          .in('status', ['final', 'credited'])
          .order('finalised_at', { ascending: false })
          .limit(100),
      ]);
      if (ageingRes.error) throw ageingRes.error;
      if (paymentsRes.error) throw paymentsRes.error;
      if (openInvRes.error) throw openInvRes.error;
      return {
        ageing: (ageingRes.data ?? []) as Array<{
          party_id: string;
          party_name: string;
          d0_30_paise: number;
          d31_60_paise: number;
          d61_90_paise: number;
          d90_plus_paise: number;
          total_due_paise: number;
        }>,
        payments: (paymentsRes.data ?? []) as Array<{
          id: string;
          party_id: string;
          mode: string;
          reference: string;
          amount_paise: number;
          tds_paise: number;
          unallocated_paise: number;
          received_at: string;
          party: { name?: string } | null;
        }>,
        openInvoices: (openInvRes.data ?? []) as Array<{
          id: string;
          number: string | null;
          party_id: string;
          total_paise: number;
          paid_paise: number;
          credited_paise: number;
          status: string;
        }>,
      };
    },
  });
}

export function useTariffsData(depotId: string | null) {
  return useQuery({
    queryKey: ['tariffs-data', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const [tariffsRes, ratesRes, linksRes] = await Promise.all([
        supabase
          .from('tariffs')
          .select('id, name, kind, party_id, contract_id, active, party:parties(name, kind)')
          .eq('depot_id', depotId!)
          .order('name'),
        supabase
          .from('tariff_rates')
          .select('id, tariff_id, charge_code, size_type, slab_from_day, slab_to_day, rate_paise, unit, sac, gst_pct, bill_to, valid_from, valid_to, created_at')
          .eq('depot_id', depotId!)
          .order('valid_from', { ascending: false })
          .order('created_at', { ascending: false }),
        supabase
          .from('party_tariff_links')
          .select('id, party_id, relation, tariff_id, priority, party:parties!party_tariff_links_party_id_fkey(name), tariff:tariffs(name)')
          .eq('depot_id', depotId!)
          .order('priority'),
      ]);
      if (tariffsRes.error) throw tariffsRes.error;
      if (ratesRes.error) throw ratesRes.error;
      if (linksRes.error) throw linksRes.error;
      return {
        tariffs: (tariffsRes.data ?? []) as Array<{
          id: string;
          name: string;
          kind: string;
          party_id: string | null;
          contract_id: string | null;
          active: boolean;
          party: { name?: string; kind?: string } | null;
        }>,
        rates: (ratesRes.data ?? []) as Array<{
          id: string;
          tariff_id: string;
          charge_code: string;
          size_type: string;
          slab_from_day: number;
          slab_to_day: number | null;
          rate_paise: number;
          unit: string;
          sac: string;
          gst_pct: number;
          bill_to: string;
          valid_from: string;
          valid_to: string | null;
          created_at: string;
        }>,
        links: (linksRes.data ?? []) as Array<{
          id: string;
          party_id: string;
          relation: string;
          tariff_id: string;
          priority: number;
          party: { name?: string } | null;
          tariff: { name?: string } | null;
        }>,
      };
    },
  });
}

// ============================================================================
// Batch 5 Hooks: Reports, EDI, MIS, Parties, Masters, Documents, Comms,
// Intelligence (pure SQL metrics), Settings & Portals
// ============================================================================

export function useReportsData(depotId: string | null) {
  return useQuery({
    queryKey: ['reports-data', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 15_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const [stockRes, gateRes, loloRes, dwellRes, mnrRes, gstr1Res, schedRes, runsRes, savedRes] =
        await Promise.all([
          supabase.from('v_report_daily_stock').select('*').eq('depot_id', depotId!).limit(200),
          supabase
            .from('v_report_daily_gate')
            .select('*')
            .eq('depot_id', depotId!)
            .order('occurred_at', { ascending: false })
            .limit(200),
          supabase
            .from('v_report_lolo_register')
            .select('*')
            .eq('depot_id', depotId!)
            .order('created_at', { ascending: false })
            .limit(200),
          supabase.from('v_report_ageing_dwell').select('*').eq('depot_id', depotId!),
          supabase
            .from('v_report_damage_mnr')
            .select('*')
            .eq('depot_id', depotId!)
            .limit(200),
          supabase
            .from('v_report_gstr1')
            .select('*')
            .eq('depot_id', depotId!)
            .order('invoice_date_ist', { ascending: false })
            .limit(200),
          supabase
            .from('report_schedules')
            .select('id, party_id, template_code, filters, schedule_cron, recipients, active, created_at, party:parties(name, short_name)')
            .eq('depot_id', depotId!)
            .order('created_at', { ascending: false }),
          supabase
            .from('report_runs')
            .select('id, schedule_id, party_id, template_code, status, excel_path, pdf_path, row_count, error, ran_at, party:parties(name, short_name)')
            .eq('depot_id', depotId!)
            .order('ran_at', { ascending: false })
            .limit(100),
          supabase
            .from('saved_reports')
            .select('id, name, party_id, config, created_at')
            .eq('depot_id', depotId!)
            .order('created_at', { ascending: false }),
        ]);

      if (stockRes.error) throw stockRes.error;
      if (gateRes.error) throw gateRes.error;
      if (loloRes.error) throw loloRes.error;
      if (dwellRes.error) throw dwellRes.error;
      if (mnrRes.error) throw mnrRes.error;
      if (gstr1Res.error) throw gstr1Res.error;
      if (schedRes.error) throw schedRes.error;
      if (runsRes.error) throw runsRes.error;
      if (savedRes.error) throw savedRes.error;

      return {
        dailyStock: (stockRes.data ?? []) as DailyStockRow[],
        dailyGate: (gateRes.data ?? []) as Array<{
          gate_transaction_id: string;
          visit_id: string;
          tx_date_ist: string;
          direction: string;
          gate: string;
          lane: string;
          truck_no: string | null;
          driver_name: string | null;
          container_no: string;
          iso_code: string | null;
          owner_name: string | null;
          transporter_name: string | null;
          gate_pass_no: string | null;
          eir_no: string | null;
          occurred_at: string;
          completed_at: string | null;
        }>,
        loloRegister: (loloRes.data ?? []) as Array<{
          charge_id: string;
          container_no: string;
          iso_code: string | null;
          charge_code: string;
          qty: number;
          rate_paise: number;
          taxable_paise: number;
          sac: string;
          gst_pct: number;
          bill_to: string;
          bill_to_party_name: string | null;
          status: string;
          charge_date_ist: string;
        }>,
        ageingDwell: (dwellRes.data ?? []) as Array<{
          owner_party_id: string | null;
          owner_name: string;
          b0_7: number;
          b8_15: number;
          b16_30: number;
          b31_60: number;
          b61_plus: number;
          total_boxes: number;
        }>,
        damageMnr: (mnrRes.data ?? []) as Array<{
          estimate_id: string;
          estimate_no: string;
          container_no: string;
          iso_code: string | null;
          party_name: string | null;
          estimate_status: string;
          total_paise: number;
          approved_paise: number;
          sent_at: string | null;
          decided_at: string | null;
          repair_status: string | null;
          repair_done_at: string | null;
        }>,
        gstr1: (gstr1Res.data ?? []) as Array<{
          invoice_id: string;
          fy: string;
          kind: string;
          gstr1_section: string;
          invoice_no: string | null;
          invoice_date_ist: string | null;
          recipient_name: string;
          recipient_gstin: string | null;
          place_of_supply: string;
          sac: string | null;
          description: string | null;
          taxable_paise: number | null;
          gst_pct: number | null;
          cgst_paise: number | null;
          sgst_paise: number | null;
          igst_paise: number | null;
          line_total_paise: number | null;
          invoice_total_paise: number;
          irn: string | null;
          status: string;
        }>,
        schedules: (schedRes.data ?? []) as Array<{
          id: string;
          party_id: string | null;
          template_code: string;
          filters: Record<string, unknown>;
          schedule_cron: string;
          recipients: string[];
          active: boolean;
          created_at: string;
          party: { name?: string; short_name?: string | null } | null;
        }>,
        runs: (runsRes.data ?? []) as Array<{
          id: string;
          schedule_id: string | null;
          party_id: string | null;
          template_code: string;
          status: string;
          excel_path: string | null;
          pdf_path: string | null;
          row_count: number | null;
          error: string | null;
          ran_at: string;
          party: { name?: string; short_name?: string | null } | null;
        }>,
        savedReports: (savedRes.data ?? []) as Array<{
          id: string;
          name: string;
          party_id: string | null;
          config: Record<string, unknown>;
          created_at: string;
        }>,
      };
    },
  });
}

export function useEdiData(depotId: string | null) {
  return useQuery({
    queryKey: ['edi-data', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 10_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const [partnersRes, msgsRes] = await Promise.all([
        supabase
          .from('edi_partners')
          .select('id, party_id, format, transport, config, active, updated_at, party:parties(name, short_name)')
          .eq('depot_id', depotId!)
          .order('format'),
        supabase
          .from('edi_messages')
          .select('id, partner_id, party_id, direction, kind, visit_id, payload_path, status, attempts, last_error, sent_at, created_at, party:parties(name, short_name)')
          .eq('depot_id', depotId!)
          .order('created_at', { ascending: false })
          .limit(150),
      ]);
      if (partnersRes.error) throw partnersRes.error;
      if (msgsRes.error) throw msgsRes.error;
      return {
        partners: (partnersRes.data ?? []) as Array<{
          id: string;
          party_id: string;
          format: string;
          transport: string;
          config: Record<string, unknown>;
          active: boolean;
          updated_at: string;
          party: { name?: string; short_name?: string | null } | null;
        }>,
        messages: (msgsRes.data ?? []) as Array<{
          id: string;
          partner_id: string;
          party_id: string;
          direction: string;
          kind: string;
          visit_id: string | null;
          payload_path: string | null;
          status: string;
          attempts: number;
          last_error: string | null;
          sent_at: string | null;
          created_at: string;
          party: { name?: string; short_name?: string | null } | null;
        }>,
      };
    },
  });
}

export function usePartiesFull(depotId: string | null) {
  return useQuery({
    queryKey: ['parties-full', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const [partiesRes, codesRes] = await Promise.all([
        supabase
          .from('parties')
          .select('id, kind, name, short_name, gstin, state_code, address, credit_days, contacts, active, version, updated_at')
          .eq('depot_id', depotId!)
          .order('kind')
          .order('name'),
        supabase
          .from('line_owner_codes')
          .select('id, party_id, owner_code, active, party:parties(name, short_name)')
          .eq('depot_id', depotId!)
          .order('owner_code'),
      ]);
      if (partiesRes.error) throw partiesRes.error;
      if (codesRes.error) throw codesRes.error;
      return {
        parties: (partiesRes.data ?? []) as Array<{
          id: string;
          kind: string;
          name: string;
          short_name: string | null;
          gstin: string | null;
          state_code: string;
          address: string;
          credit_days: number;
          contacts: unknown[];
          active: boolean;
          version: number;
          updated_at: string;
        }>,
        ownerCodes: (codesRes.data ?? []) as Array<{
          id: string;
          party_id: string;
          owner_code: string;
          active: boolean;
          party: { name?: string; short_name?: string | null } | null;
        }>,
      };
    },
  });
}

export function useMastersData(depotId: string | null) {
  return useQuery({
    queryKey: ['masters-data', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 5 * 60_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const [typesRes, trucksRes, driversRes, dmgRes, repRes, washRes, eqRes, partiesRes] =
        await Promise.all([
          supabase
            .from('container_types')
            .select('id, iso_code, label, size_ft, type_group, teu, tare_kg, max_gross_kg, active')
            .eq('depot_id', depotId!)
            .order('iso_code'),
          supabase
            .from('trucks')
            .select('id, truck_no, transporter_id, active, transporter:parties(name, short_name)')
            .eq('depot_id', depotId!)
            .order('truck_no'),
          supabase
            .from('drivers')
            .select('id, name, mobile, licence_no, transporter_id, active, transporter:parties(name, short_name)')
            .eq('depot_id', depotId!)
            .order('name'),
          supabase
            .from('damage_codes')
            .select('id, code, name, default_rate_paise, active')
            .eq('depot_id', depotId!)
            .order('code'),
          supabase
            .from('repair_methods')
            .select('id, code, name, default_rate_paise, active')
            .eq('depot_id', depotId!)
            .order('code'),
          supabase
            .from('wash_types')
            .select('id, code, name, default_rate_paise, upgrades_grade, active')
            .eq('depot_id', depotId!)
            .order('code'),
          supabase
            .from('equipment')
            .select('id, code, name, kind, hour_meter, active')
            .eq('depot_id', depotId!)
            .order('code'),
          supabase
            .from('parties')
            .select('id, kind, name, short_name')
            .eq('depot_id', depotId!)
            .eq('active', true)
            .order('name'),
        ]);
      if (typesRes.error) throw typesRes.error;
      if (trucksRes.error) throw trucksRes.error;
      if (driversRes.error) throw driversRes.error;
      if (dmgRes.error) throw dmgRes.error;
      if (repRes.error) throw repRes.error;
      if (washRes.error) throw washRes.error;
      if (eqRes.error) throw eqRes.error;
      if (partiesRes.error) throw partiesRes.error;

      return {
        containerTypes: (typesRes.data ?? []) as Array<{
          id: string;
          iso_code: string;
          label: string;
          size_ft: number;
          type_group: string;
          teu: number;
          tare_kg: number | null;
          max_gross_kg: number | null;
          active: boolean;
        }>,
        trucks: (trucksRes.data ?? []) as Array<{
          id: string;
          truck_no: string;
          transporter_id: string | null;
          active: boolean;
          transporter: { name?: string; short_name?: string | null } | null;
        }>,
        drivers: (driversRes.data ?? []) as Array<{
          id: string;
          name: string;
          mobile: string | null;
          licence_no: string | null;
          transporter_id: string | null;
          active: boolean;
          transporter: { name?: string; short_name?: string | null } | null;
        }>,
        damageCodes: (dmgRes.data ?? []) as Array<{
          id: string;
          code: string;
          name: string;
          default_rate_paise: number;
          active: boolean;
        }>,
        repairMethods: (repRes.data ?? []) as Array<{
          id: string;
          code: string;
          name: string;
          default_rate_paise: number;
          active: boolean;
        }>,
        washTypes: (washRes.data ?? []) as Array<{
          id: string;
          code: string;
          name: string;
          default_rate_paise: number;
          upgrades_grade: string | null;
          active: boolean;
        }>,
        equipment: (eqRes.data ?? []) as Array<{
          id: string;
          code: string;
          name: string;
          kind: string;
          hour_meter: number;
          active: boolean;
        }>,
        parties: (partiesRes.data ?? []) as Array<{
          id: string;
          kind: string;
          name: string;
          short_name: string | null;
        }>,
      };
    },
  });
}

export function useDocumentsData(depotId: string | null) {
  return useQuery({
    queryKey: ['documents-data', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 10_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const { data, error } = await supabase
        .from('documents')
        .select('id, doc_type, number, visit_id, storage_path, sha256, version, reprint_count, used_at, voided_at, void_reason, created_at')
        .eq('depot_id', depotId!)
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) throw error;

      const rows = await Promise.all(
        (data ?? []).map(async (doc) => {
          if (!doc.storage_path) return { ...doc, signed_url: null };
          const { data: signed } = await supabase.storage
            .from('documents')
            .createSignedUrl(doc.storage_path as string, 3600);
          return { ...doc, signed_url: signed?.signedUrl ?? null };
        })
      );

      return rows as Array<{
        id: string;
        doc_type: string;
        number: string;
        visit_id: string | null;
        storage_path: string | null;
        sha256: string | null;
        version: number;
        reprint_count: number;
        used_at: string | null;
        voided_at: string | null;
        void_reason: string | null;
        created_at: string;
        signed_url: string | null;
      }>;
    },
  });
}

export function useCommunicationsData(depotId: string | null) {
  return useQuery({
    queryKey: ['communications-data', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 10_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const [notifRes, depotRes] = await Promise.all([
        supabase
          .from('notifications')
          .select('id, channel, recipient, template_code, visit_id, status, attempts, last_error, sent_at, created_at')
          .eq('depot_id', depotId!)
          .order('created_at', { ascending: false })
          .limit(150),
        supabase.from('depots').select('id, settings').eq('id', depotId!).maybeSingle(),
      ]);
      if (notifRes.error) throw notifRes.error;
      if (depotRes.error) throw depotRes.error;
      const settings = (depotRes.data?.settings ?? {}) as Record<string, unknown>;
      return {
        notifications: (notifRes.data ?? []) as Array<{
          id: string;
          channel: string;
          recipient: string;
          template_code: string;
          visit_id: string | null;
          status: string;
          attempts: number;
          last_error: string | null;
          sent_at: string | null;
          created_at: string;
        }>,
        notificationSettings: (settings.notifications ?? {}) as Record<string, unknown>,
      };
    },
  });
}

export function useIntelligenceData(depotId: string | null) {
  return useQuery({
    queryKey: ['intelligence-data', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 30_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const [stockRes, gateRes, dwellRes, mnrRes, pendingRes, arRes] = await Promise.all([
        supabase.from('v_report_daily_stock').select('*').eq('depot_id', depotId!).not('slot_code', 'is', null),
        supabase
          .from('v_report_daily_gate')
          .select('tx_date_ist, direction, owner_name')
          .eq('depot_id', depotId!)
          .order('occurred_at', { ascending: false })
          .limit(500),
        supabase.from('v_report_ageing_dwell').select('*').eq('depot_id', depotId!),
        supabase
          .from('v_report_damage_mnr')
          .select('estimate_status, total_paise, approved_paise, party_name')
          .eq('depot_id', depotId!),
        supabase.from('v_pending_photos').select('visit_id, is_overdue').eq('depot_id', depotId!).not('slot_code', 'is', null),
        supabase.from('v_ar_ageing').select('total_due_paise, d90_plus_paise').eq('depot_id', depotId!),
      ]);
      if (stockRes.error) throw stockRes.error;
      if (gateRes.error) throw gateRes.error;
      if (dwellRes.error) throw dwellRes.error;
      if (mnrRes.error) throw mnrRes.error;
      if (pendingRes.error) throw pendingRes.error;
      if (arRes.error) throw arRes.error;

      return {
        stock: (stockRes.data ?? []) as DailyStockRow[],
        gateMoves: (gateRes.data ?? []) as Array<{
          tx_date_ist: string;
          direction: string;
          owner_name: string | null;
        }>,
        dwell: (dwellRes.data ?? []) as Array<{
          owner_name: string;
          b0_7: number;
          b8_15: number;
          b16_30: number;
          b31_60: number;
          b61_plus: number;
          total_boxes: number;
        }>,
        mnr: (mnrRes.data ?? []) as Array<{
          estimate_status: string;
          total_paise: number;
          approved_paise: number;
          party_name: string | null;
        }>,
        pendingPhotos: (pendingRes.data ?? []) as Array<{ visit_id: string; is_overdue: boolean }>,
        arRows: (arRes.data ?? []) as Array<{ total_due_paise: number; d90_plus_paise: number }>,
      };
    },
  });
}

export function useSettingsData(depotId: string | null, companyId: string | null) {
  return useQuery({
    queryKey: ['settings-data', depotId, companyId],
    enabled: Boolean(depotId) && Boolean(companyId) && isSupabaseConfigured(),
    staleTime: 15_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const [companyRes, depotRes, layoutsRes, devicesRes, membersRes, profilesRes, rolesRes, partiesRes] =
        await Promise.all([
          supabase
            .from('companies')
            .select('id, legal_name, gstin, pan, state_code, logo_path, is_demo, version')
            .eq('id', companyId!)
            .single(),
          supabase
            .from('depots')
            .select('id, code, name, address, gstin, state_code, published_app_url, settings, version')
            .eq('id', depotId!)
            .single(),
          supabase
            .from('yard_layouts')
            .select('id, name, version, status, plot_w_m, plot_l_m, default_max_tiers, sha256, activated_at, created_at')
            .eq('depot_id', depotId!)
            .order('version', { ascending: false }),
          supabase
            .from('devices')
            .select('id, label, kind, last_seen_at, revoked_at, revoke_reason, app_version, storage_persisted, created_at')
            .eq('depot_id', depotId!)
            .order('created_at', { ascending: false }),
          supabase
            .from('memberships')
            .select('id, user_id, role, party_id, active, updated_at')
            .eq('depot_id', depotId!)
            .order('role'),
          supabase
            .from('profiles')
            .select('user_id, full_name, phone, active')
            .eq('company_id', companyId!),
          supabase.from('roles').select('code, name, description').order('code'),
          supabase
            .from('parties')
            .select('id, kind, name, short_name')
            .eq('depot_id', depotId!)
            .eq('active', true)
            .order('name'),
        ]);
      if (companyRes.error) throw companyRes.error;
      if (depotRes.error) throw depotRes.error;
      if (layoutsRes.error) throw layoutsRes.error;
      if (devicesRes.error) throw devicesRes.error;
      if (membersRes.error) throw membersRes.error;
      if (profilesRes.error) throw profilesRes.error;
      if (rolesRes.error) throw rolesRes.error;
      if (partiesRes.error) throw partiesRes.error;

      const profileByUser = new Map<
        string,
        { full_name: string; phone: string | null; active: boolean }
      >();
      for (const p of profilesRes.data ?? []) {
        profileByUser.set(p.user_id as string, {
          full_name: p.full_name as string,
          phone: (p.phone as string | null) ?? null,
          active: Boolean(p.active),
        });
      }

      const members = (membersRes.data ?? []).map((m) => {
        const prof = profileByUser.get(m.user_id as string);
        return {
          id: m.id as string,
          user_id: m.user_id as string,
          role: m.role as string,
          party_id: (m.party_id as string | null) ?? null,
          active: Boolean(m.active),
          full_name: prof?.full_name ?? (m.user_id as string).slice(0, 8),
          phone: prof?.phone ?? null,
        };
      });

      return {
        company: companyRes.data as {
          id: string;
          legal_name: string;
          gstin: string | null;
          pan: string | null;
          state_code: string;
          logo_path: string | null;
          is_demo: boolean;
          version: number;
        },
        depot: depotRes.data as {
          id: string;
          code: string;
          name: string;
          address: string;
          gstin: string | null;
          state_code: string;
          published_app_url: string | null;
          settings: Record<string, unknown>;
          version: number;
        },
        layouts: (layoutsRes.data ?? []) as Array<{
          id: string;
          name: string;
          version: number;
          status: string;
          plot_w_m: number | null;
          plot_l_m: number | null;
          default_max_tiers: number;
          sha256: string;
          activated_at: string | null;
          created_at: string;
        }>,
        devices: (devicesRes.data ?? []) as Array<{
          id: string;
          label: string;
          kind: string;
          last_seen_at: string | null;
          revoked_at: string | null;
          revoke_reason: string | null;
          app_version: string | null;
          storage_persisted: boolean | null;
          created_at: string;
        }>,
        members,
        roles: (rolesRes.data ?? []) as Array<{
          code: string;
          name: string;
          description: string;
        }>,
        parties: (partiesRes.data ?? []) as Array<{
          id: string;
          kind: string;
          name: string;
          short_name: string | null;
        }>,
      };
    },
  });
}

export function usePortalData(depotId: string | null) {
  return useQuery({
    queryKey: ['portal-data', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 10_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const [paRes, apptRes, ledgerRes, partiesRes] = await Promise.all([
        supabase
          .from('pre_advices')
          .select('id, kind, container_no, truck_no, driver_name, eta, status, created_at')
          .eq('depot_id', depotId!)
          .order('created_at', { ascending: false })
          .limit(100),
        supabase
          .from('appointments')
          .select('id, party_id, direction, hour_slot, container_no, truck_no, status, created_at, party:parties(name, short_name)')
          .eq('depot_id', depotId!)
          .order('hour_slot', { ascending: false })
          .limit(100),
        supabase
          .from('v_party_ledger')
          .select('*')
          .eq('depot_id', depotId!)
          .order('entry_at', { ascending: false })
          .limit(100),
        supabase
          .from('parties')
          .select('id, kind, name, short_name')
          .eq('depot_id', depotId!)
          .eq('active', true)
          .order('name'),
      ]);
      if (paRes.error) throw paRes.error;
      if (apptRes.error) throw apptRes.error;
      if (ledgerRes.error) throw ledgerRes.error;
      if (partiesRes.error) throw partiesRes.error;

      return {
        preAdvices: (paRes.data ?? []) as Array<{
          id: string;
          kind: string;
          container_no: string;
          truck_no: string | null;
          driver_name: string | null;
          eta: string | null;
          status: string;
          created_at: string;
        }>,
        appointments: (apptRes.data ?? []) as Array<{
          id: string;
          party_id: string | null;
          direction: string;
          hour_slot: string;
          container_no: string | null;
          truck_no: string | null;
          status: string;
          created_at: string;
          party: { name?: string; short_name?: string | null } | null;
        }>,
        ledger: (ledgerRes.data ?? []) as Array<{
          party_id: string;
          entry_at: string | null;
          entry_kind: string;
          ref_no: string | null;
          debit_paise: number;
          credit_paise: number;
        }>,
        parties: (partiesRes.data ?? []) as Array<{
          id: string;
          kind: string;
          name: string;
          short_name: string | null;
        }>,
      };
    },
  });
}

export function useLinePortalData(depotId: string | null) {
  return useQuery({
    queryKey: ['line-portal-data', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 15_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const [stockRes, estRes, roRes, ediRes] = await Promise.all([
        supabase.from('v_report_daily_stock').select('*').eq('depot_id', depotId!).limit(200),
        supabase
          .from('estimates')
          .select('id, number, total_paise, approved_paise, status, sent_at, visit:container_visits(container:containers(number))')
          .eq('depot_id', depotId!)
          .order('created_at', { ascending: false })
          .limit(100),
        supabase
          .from('release_orders')
          .select('id, number, booking_no, vessel, voyage, pod, valid_till, status, lines:release_order_lines(id, size_type, grade, qty, issued)')
          .eq('depot_id', depotId!)
          .order('created_at', { ascending: false })
          .limit(100),
        supabase
          .from('edi_messages')
          .select('id, direction, kind, status, sent_at, created_at')
          .eq('depot_id', depotId!)
          .order('created_at', { ascending: false })
          .limit(50),
      ]);
      if (stockRes.error) throw stockRes.error;
      if (estRes.error) throw estRes.error;
      if (roRes.error) throw roRes.error;
      if (ediRes.error) throw ediRes.error;
      return {
        stock: (stockRes.data ?? []) as DailyStockRow[],
        estimates: (estRes.data ?? []) as Array<{
          id: string;
          number: string;
          total_paise: number;
          approved_paise: number;
          status: string;
          sent_at: string | null;
          visit: { container?: { number?: string } | null } | null;
        }>,
        releaseOrders: (roRes.data ?? []) as Array<{
          id: string;
          number: string;
          booking_no: string;
          vessel: string | null;
          voyage: string | null;
          pod: string | null;
          valid_till: string;
          status: string;
          lines: Array<{ id: string; size_type: string; grade: string; qty: number; issued: number }>;
        }>,
        ediMessages: (ediRes.data ?? []) as Array<{
          id: string;
          direction: string;
          kind: string;
          status: string;
          sent_at: string | null;
          created_at: string;
        }>,
      };
    },
  });
}

// ============================================================================
// Release Letters Hooks (RL-YYMM-NNNN)
// ============================================================================

export interface ReleaseLetterLineRow {
  id: string;
  container_id: string;
  visit_id: string;
  sort_no: number;
  type_code_printed: string;
  depot_name_printed: string;
  slot_code_printed: string | null;
  container: {
    number?: string;
    iso_code?: string | null;
    owner_party_id?: string | null;
    owner?: { name?: string; short_name?: string | null } | null;
  } | null;
  visit: {
    id?: string;
    status?: string;
    out_at?: string | null;
    grade?: string | null;
  } | null;
}

export interface ReleaseLetterRow {
  id: string;
  number: string | null;
  status: 'draft' | 'issued' | 'partly_out' | 'completed' | 'cancelled';
  letterhead_kind: 'company' | 'line';
  line_id: string | null;
  to_name: string;
  to_address: string;
  release_to_party_id: string | null;
  release_to_name: string;
  charges_by_party_id: string | null;
  charges_by_name: string;
  letter_date: string;
  valid_till: string | null;
  subject: string;
  body: string;
  closing: string;
  signatory_name: string;
  signatory_designation: string;
  show_location: boolean;
  create_ro: boolean;
  release_order_id: string | null;
  pdf_path: string | null;
  cancel_reason: string | null;
  issued_at: string | null;
  cancelled_at: string | null;
  created_at: string;
  line: {
    id?: string;
    name?: string;
    short_name?: string | null;
    address?: string;
    gstin?: string | null;
    contacts?: Array<{ phone?: string; email?: string }> | null;
  } | null;
  release_to: { id?: string; name?: string; short_name?: string | null } | null;
  charges_by: { id?: string; name?: string; short_name?: string | null } | null;
  release_order: { id?: string; number?: string; status?: string } | null;
  lines: ReleaseLetterLineRow[];
}

export function useReleaseLetters(depotId: string | null) {
  return useQuery({
    queryKey: ['release-letters', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 10_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const [lettersRes, depotRes, partiesRes] = await Promise.all([
        supabase
          .from('release_letters')
          .select(
            'id, number, status, letterhead_kind, line_id, to_name, to_address, release_to_party_id, release_to_name, charges_by_party_id, charges_by_name, letter_date, valid_till, subject, body, closing, signatory_name, signatory_designation, show_location, create_ro, release_order_id, pdf_path, cancel_reason, issued_at, cancelled_at, created_at, line:parties!release_letters_line_id_fkey(id, name, short_name, address, gstin, contacts), release_to:parties!release_letters_release_to_party_id_fkey(id, name, short_name), charges_by:parties!release_letters_charges_by_party_id_fkey(id, name, short_name), release_order:release_orders(id, number, status), lines:release_letter_lines(id, container_id, visit_id, sort_no, type_code_printed, depot_name_printed, slot_code_printed, container:containers(number, iso_code, owner_party_id, owner:parties!containers_owner_party_id_fkey(name, short_name)), visit:container_visits(id, status, out_at, grade))'
          )
          .eq('depot_id', depotId!)
          .order('created_at', { ascending: false })
          .limit(150),
        supabase
          .from('depots')
          .select('id, code, name, address, gstin, state_code, settings, company:companies(legal_name, gstin, pan, state_code)')
          .eq('id', depotId!)
          .maybeSingle(),
        supabase
          .from('parties')
          .select('id, kind, name, short_name, address, gstin, contacts, active')
          .eq('depot_id', depotId!)
          .eq('active', true)
          .order('name'),
      ]);

      if (lettersRes.error) throw lettersRes.error;
      if (depotRes.error) throw depotRes.error;
      if (partiesRes.error) throw partiesRes.error;

      const letters = ((lettersRes.data ?? []) as unknown as ReleaseLetterRow[]).map((rl) => ({
        ...rl,
        lines: (rl.lines ?? []).slice().sort((a, b) => a.sort_no - b.sort_no),
      }));

      const depotData = depotRes.data as {
        id: string;
        code: string;
        name: string;
        address: string;
        gstin: string | null;
        state_code: string;
        settings: Record<string, unknown>;
        company:
          | { legal_name?: string; gstin?: string | null; pan?: string | null; state_code?: string }
          | Array<{ legal_name?: string; gstin?: string | null; pan?: string | null; state_code?: string }>
          | null;
      } | null;

      const comp = Array.isArray(depotData?.company) ? depotData.company[0] : depotData?.company;

      return {
        letters,
        depot: depotData
          ? {
              id: depotData.id,
              code: depotData.code,
              name: depotData.name,
              address: depotData.address ?? '',
              gstin: depotData.gstin ?? comp?.gstin ?? null,
              pan: comp?.pan ?? null,
              stateCode: depotData.state_code ?? comp?.state_code ?? '24',
              companyName: comp?.legal_name ?? depotData.name,
              phone:
                typeof depotData.settings?.phone === 'string' ? depotData.settings.phone : null,
              email:
                typeof depotData.settings?.email === 'string' ? depotData.settings.email : null,
              rawSettings: depotData.settings ?? {},
            }
          : null,
        parties: (partiesRes.data ?? []) as Array<{
          id: string;
          kind: string;
          name: string;
          short_name: string | null;
          address: string;
          gstin: string | null;
          contacts: Array<{ phone?: string; email?: string }> | null;
          active: boolean;
        }>,
      };
    },
  });
}

export function useEmptyInCandidates(depotId: string | null) {
  return useQuery({
    queryKey: ['empty-in-candidates', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 10_000,
    queryFn: async () => {
      const supabase = getSupabaseBrowserClient();
      const [visitsRes, allocsRes, activeRlLinesRes, flagsRes, gateInRes] = await Promise.all([
        supabase
          .from('container_visits')
          .select(
            'id, container_id, status, grade, out_at, hold_reason, release_order_id, container:containers(id, number, iso_code, owner_party_id, owner:parties!containers_owner_party_id_fkey(id, name, short_name)), placements(tier, removed_at, slot:slots(code, size_ft, block:blocks(code)))'
          )
          .eq('depot_id', depotId!)
          .order('in_at', { ascending: false })
          .limit(600),
        supabase
          .from('allocations')
          .select('visit_id, ro_line:release_order_lines(release_order_id, release_order:release_orders(id, number, status))')
          .eq('depot_id', depotId!)
          .is('released_at', null),
        supabase
          .from('release_letter_lines')
          .select('visit_id, letter:release_letters(id, number, status)')
          .eq('depot_id', depotId!),
        supabase
          .from('container_flags')
          .select('container_id, kind')
          .eq('depot_id', depotId!)
          .is('cleared_at', null)
          .in('kind', ['blacklisted', 'lessor_hold']),
        supabase
          .from('gate_transactions')
          .select('visit_id')
          .eq('depot_id', depotId!)
          .eq('direction', 'in')
          .not('completed_at', 'is', null)
          .limit(1500),
      ]);

      if (visitsRes.error) throw visitsRes.error;

      const gateInDoneVisits = new Set<string>();
      if (!gateInRes.error) {
        for (const g of gateInRes.data ?? []) {
          if (g.visit_id) gateInDoneVisits.add(String(g.visit_id));
        }
      }

      const allocByVisit = new Map<string, { roId: string; roNo: string }>();
      if (!allocsRes.error) {
        for (const a of allocsRes.data ?? []) {
          const rol = (Array.isArray(a.ro_line) ? a.ro_line[0] : a.ro_line) as {
            release_order_id?: string;
            release_order?: { id?: string; number?: string; status?: string } | Array<{ id?: string; number?: string; status?: string }> | null;
          } | null;
          const ro = Array.isArray(rol?.release_order) ? rol.release_order[0] : rol?.release_order;
          if (ro?.id && ro.status !== 'cancelled' && ro.status !== 'completed') {
            allocByVisit.set(String(a.visit_id), { roId: String(ro.id), roNo: String(ro.number ?? '') });
          }
        }
      }

      const activeLetterByVisit = new Map<string, { letterId: string; letterNo: string }>();
      if (!activeRlLinesRes.error) {
        for (const rl of activeRlLinesRes.data ?? []) {
          const l = (Array.isArray(rl.letter) ? rl.letter[0] : rl.letter) as {
            id?: string;
            number?: string | null;
            status?: string;
          } | null;
          if (l?.id && (l.status === 'issued' || l.status === 'partly_out')) {
            activeLetterByVisit.set(String(rl.visit_id), {
              letterId: String(l.id),
              letterNo: String(l.number ?? ''),
            });
          }
        }
      }

      const holdFlagContainers = new Set<string>();
      if (!flagsRes.error) {
        for (const f of flagsRes.data ?? []) {
          holdFlagContainers.add(String(f.container_id));
        }
      }

      return (visitsRes.data ?? []).map((v) => {
        const cont = (Array.isArray(v.container) ? v.container[0] : v.container) as {
          id?: string;
          number?: string;
          iso_code?: string | null;
          owner_party_id?: string | null;
          owner?: { id?: string; name?: string; short_name?: string | null } | Array<{ id?: string; name?: string; short_name?: string | null }> | null;
        } | null;
        const owner = Array.isArray(cont?.owner) ? cont.owner[0] : cont?.owner;
        const pls = (v.placements ?? []) as Array<{
          tier?: number | null;
          removed_at?: string | null;
          slot?: { code?: string; size_ft?: number | null; block?: { code?: string } | Array<{ code?: string }> | null } | Array<{ code?: string; size_ft?: number | null; block?: { code?: string } | Array<{ code?: string }> | null }> | null;
        }>;
        const activePl = pls.find((p) => !p.removed_at) ?? null;
        const slotObj = Array.isArray(activePl?.slot) ? activePl.slot[0] : activePl?.slot;
        const blockObj = Array.isArray(slotObj?.block) ? slotObj.block[0] : slotObj?.block;

        const visitId = String(v.id);
        const containerId = String(v.container_id);
        const alloc = allocByVisit.get(visitId) ?? null;
        const activeLetter = activeLetterByVisit.get(visitId) ?? null;

        return {
          visitId,
          containerId,
          containerNo: String(cont?.number ?? ''),
          isoCode: cont?.iso_code ?? null,
          sizeFt: slotObj?.size_ft ?? null,
          lineId: cont?.owner_party_id ?? owner?.id ?? null,
          lineName: owner?.short_name ?? owner?.name ?? null,
          grade: (v.grade as string | null) ?? null,
          status: String(v.status ?? ''),
          holdReason: (v.hold_reason as string | null) ?? null,
          outAt: (v.out_at as string | null) ?? null,
          slotCode: slotObj?.code ?? null,
          tier: activePl?.tier ?? null,
          blockCode: blockObj?.code ?? null,
          hasActiveHoldFlag: holdFlagContainers.has(containerId),
          activeLetterId: activeLetter?.letterId ?? null,
          activeLetterNo: activeLetter?.letterNo ?? null,
          allocatedRoId: alloc?.roId ?? null,
          allocatedRoNo: alloc?.roNo ?? null,
          gateInDone: gateInDoneVisits.has(visitId) && Boolean(slotObj?.code),
        };
      });
    },
  });
}

// ---------- Task 4.4: Maintenance mode, continuity packs & Excel import ----------

export interface ContinuityPackRow {
  id: string;
  depot_id: string;
  made_at: string;
  made_by: string | null;
  template_version: string;
  snapshot_event_seq: number | null;
  number_range_from: number | null;
  number_range_to: number | null;
  ranges: Record<string, { prefix: string; from: number; to: number }> | null;
  file_path: string | null;
  sha256: string | null;
  maintenance_window_id: string | null;
  last_downloaded_at: string | null;
  last_downloaded_by: string | null;
  downloads: Array<{ user_id: string; name: string; at: string }> | null;
}

export function useContinuityPacks(depotId: string | null) {
  return useQuery({
    queryKey: ['continuity-packs', depotId],
    enabled: Boolean(depotId),
    staleTime: 30_000,
    queryFn: async (): Promise<ContinuityPackRow[]> => {
      if (!depotId) return [];
      const supabase = getSupabaseBrowserClient();
      const { data, error } = await supabase
        .from('continuity_packs')
        .select('*')
        .eq('depot_id', depotId)
        .order('made_at', { ascending: false })
        .limit(30);
      if (error) {
        if (error.message.includes('does not exist') || error.code === '42P01') return [];
        throw error;
      }
      return (data ?? []) as ContinuityPackRow[];
    },
  });
}

export interface MaintenanceWindowRow {
  id: string;
  depot_id: string;
  kind: 'planned' | 'outage';
  starts_at: string;
  ends_at: string | null;
  message: string | null;
  status: 'scheduled' | 'active' | 'closed' | 'cancelled';
  announced_by: string | null;
  closed_by: string | null;
  created_at: string;
}

export function useMaintenanceWindows(depotId: string | null) {
  return useQuery({
    queryKey: ['maintenance-windows', depotId],
    enabled: Boolean(depotId),
    staleTime: 30_000,
    queryFn: async (): Promise<MaintenanceWindowRow[]> => {
      if (!depotId) return [];
      const supabase = getSupabaseBrowserClient();
      const { data, error } = await supabase
        .from('maintenance_windows')
        .select('*')
        .eq('depot_id', depotId)
        .order('starts_at', { ascending: false })
        .limit(30);
      if (error) {
        if (error.message.includes('does not exist') || error.code === '42P01') return [];
        throw error;
      }
      return (data ?? []) as MaintenanceWindowRow[];
    },
  });
}

export interface ImportBatchRow {
  id: string;
  depot_id: string;
  pack_id: string | null;
  maintenance_window_id: string | null;
  file_name: string;
  file_sha256: string;
  storage_path: string | null;
  template_version: string | null;
  uploaded_by: string | null;
  status: string;
  counts: Record<string, number> | null;
  reconciliation: Record<string, unknown> | null;
  dry_run_at: string | null;
  applied_at: string | null;
  applied_by: string | null;
  created_at: string;
}

export function useImportBatches(depotId: string | null) {
  return useQuery({
    queryKey: ['import-batches', depotId],
    enabled: Boolean(depotId),
    staleTime: 15_000,
    queryFn: async (): Promise<ImportBatchRow[]> => {
      if (!depotId) return [];
      const supabase = getSupabaseBrowserClient();
      const { data, error } = await supabase
        .from('import_batches')
        .select('*')
        .eq('depot_id', depotId)
        .order('created_at', { ascending: false })
        .limit(30);
      if (error) {
        if (error.message.includes('does not exist') || error.code === '42P01') return [];
        throw error;
      }
      return (data ?? []) as ImportBatchRow[];
    },
  });
}

export interface ImportRowDetail {
  id: string;
  batch_id: string;
  sheet: string;
  sheet_order: number;
  row_no: number;
  row_key: string;
  data: Record<string, unknown>;
  occurred_at: string | null;
  status: string;
  command_id: string | null;
  error_message: string | null;
  entered_by_name: string | null;
  edited_by: string | null;
  edited_at: string | null;
}

export interface ImportConflictDetail {
  id: string;
  row_id: string;
  code: string;
  detail: string;
  resolution: string | null;
  reason: string | null;
  resolved_by: string | null;
  resolved_at: string | null;
}

export function useImportBatchDetail(batchId: string | null) {
  return useQuery({
    queryKey: ['import-batch-detail', batchId],
    enabled: Boolean(batchId),
    staleTime: 5_000,
    queryFn: async (): Promise<{
      batch: ImportBatchRow | null;
      rows: ImportRowDetail[];
      conflicts: ImportConflictDetail[];
    }> => {
      if (!batchId) return { batch: null, rows: [], conflicts: [] };
      const supabase = getSupabaseBrowserClient();
      const [batchRes, rowsRes] = await Promise.all([
        supabase.from('import_batches').select('*').eq('id', batchId).maybeSingle(),
        supabase
          .from('import_rows')
          .select('*')
          .eq('batch_id', batchId)
          .order('occurred_at', { ascending: true, nullsFirst: false })
          .order('sheet_order', { ascending: true })
          .order('row_no', { ascending: true }),
      ]);
      const rows = (rowsRes.data ?? []) as ImportRowDetail[];
      let conflicts: ImportConflictDetail[] = [];
      if (rows.length > 0) {
        const { data: cData } = await supabase
          .from('import_conflicts')
          .select('*')
          .in(
            'row_id',
            rows.map((r) => r.id)
          )
          .order('created_at', { ascending: true });
        conflicts = (cData ?? []) as ImportConflictDetail[];
      }
      return {
        batch: (batchRes.data ?? null) as ImportBatchRow | null,
        rows,
        conflicts,
      };
    },
  });
}

/** Suggests the quietest IST hour (0..23) from gate_transactions of the last 30 days. */
export function useQuietestHour(depotId: string | null) {
  return useQuery({
    queryKey: ['quietest-hour', depotId],
    enabled: Boolean(depotId),
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<{ hourIst: number; count: number; label: string }> => {
      if (!depotId) return { hourIst: 2, count: 0, label: '02:00–03:00 IST' };
      const supabase = getSupabaseBrowserClient();
      const since = new Date(Date.now() - 30 * 24 * 3600_000).toISOString();
      const { data } = await supabase
        .from('gate_transactions')
        .select('occurred_at')
        .eq('depot_id', depotId)
        .gte('occurred_at', since)
        .limit(2000);
      const buckets = new Array<number>(24).fill(0);
      for (const r of data ?? []) {
        const dt = new Date(String(r.occurred_at));
        if (Number.isNaN(dt.getTime())) continue;
        const istHour = Math.floor((dt.getTime() + 5.5 * 3600_000) / 3600_000) % 24;
        buckets[istHour] = (buckets[istHour] ?? 0) + 1;
      }
      let bestHour = 2;
      let minCount = Number.MAX_SAFE_INTEGER;
      for (let h = 0; h < 24; h += 1) {
        const c = buckets[h] ?? 0;
        if (c < minCount) {
          minCount = c;
          bestHour = h;
        }
      }
      const nextHour = (bestHour + 1) % 24;
      return {
        hourIst: bestHour,
        count: minCount === Number.MAX_SAFE_INTEGER ? 0 : minCount,
        label: `${String(bestHour).padStart(2, '0')}:00–${String(nextHour).padStart(2, '0')}:00 IST`,
      };
    },
  });
}

// ---------- Unified Activity & Attempt Logs (/logs) ----------

export type { ActivityLogCategory };

export interface ActivityLogFeedItem {
  id: string;
  sourceTable: 'activity_logs' | 'events';
  surface: 'desk' | 'surveyor' | 'handler' | 'portal' | 'system';
  action: string;
  action_category: ActivityLogCategory;
  severity: 'info' | 'warning' | 'deleted';
  container_no: string | null;
  visit_id: string | null;
  photo_count: number;
  summary: string;
  actor_name: string;
  actor_role: string;
  detail: Record<string, unknown>;
  occurred_at: string;
}

export function useActivityLogs(depotId: string | null) {
  return useQuery({
    queryKey: ['activity-logs', depotId],
    enabled: Boolean(depotId) && isSupabaseConfigured(),
    staleTime: 10_000,
    queryFn: async (): Promise<ActivityLogFeedItem[]> => {
      if (!depotId) return [];
      const supabase = getSupabaseBrowserClient();

      const [logsRes, eventsRes, profRes, rolesRes] = await Promise.all([
        supabase
          .from('activity_logs')
          .select('*')
          .eq('depot_id', depotId)
          .order('occurred_at', { ascending: false })
          .limit(300),
        supabase
          .from('events')
          .select('seq, type, visit_id, container_no, data, occurred_at, user_id')
          .eq('depot_id', depotId)
          .neq('type', 'log.recorded')
          .order('occurred_at', { ascending: false })
          .limit(400),
        supabase.from('profiles').select('user_id, full_name').eq('active', true),
        supabase.from('memberships').select('user_id, role').eq('depot_id', depotId),
      ]);

      const profMap = new Map<string, string>();
      if (!profRes.error) {
        for (const p of profRes.data ?? []) {
          profMap.set(String(p.user_id), String(p.full_name));
        }
      }
      const roleMap = new Map<string, string>();
      if (!rolesRes.error) {
        for (const m of rolesRes.data ?? []) {
          roleMap.set(String(m.user_id), String(m.role));
        }
      }

      // Resolve missing container_no on events emitted with only visit_id / wash_job_id / estimate_id / repair_job_id
      const rawEvents = !eventsRes.error ? (eventsRes.data ?? []) : [];
      const missingVisitIds = new Set<string>();
      const missingWashIds = new Set<string>();
      const missingEstIds = new Set<string>();
      const missingRepairIds = new Set<string>();
      for (const ev of rawEvents) {
        if (ev.container_no) continue;
        const d = (ev.data ?? {}) as Record<string, unknown>;
        if (ev.visit_id) {
          missingVisitIds.add(String(ev.visit_id));
        } else {
          if (typeof d.wash_job_id === 'string' && d.wash_job_id) missingWashIds.add(d.wash_job_id);
          if (typeof d.estimate_id === 'string' && d.estimate_id) missingEstIds.add(d.estimate_id);
          if (typeof d.repair_job_id === 'string' && d.repair_job_id) missingRepairIds.add(d.repair_job_id);
        }
      }

      const visitToContainer = new Map<string, string>();
      const washToContainer = new Map<string, string>();
      const estToContainer = new Map<string, string>();
      const repairToContainer = new Map<string, string>();

      const extractContainerNo = (rel: unknown): string | null => {
        if (!rel || typeof rel !== 'object') return null;
        const r = Array.isArray(rel) ? rel[0] : rel;
        if (!r || typeof r !== 'object') return null;
        const num = (r as { number?: unknown }).number;
        return typeof num === 'string' && num.trim() ? num.trim() : null;
      };

      const extractNestedFromVisit = (rel: unknown): string | null => {
        if (!rel || typeof rel !== 'object') return null;
        const v = Array.isArray(rel) ? rel[0] : rel;
        if (!v || typeof v !== 'object') return null;
        return extractContainerNo((v as { container?: unknown }).container);
      };

      await Promise.all([
        missingVisitIds.size > 0
          ? supabase
              .from('container_visits')
              .select('id, container:containers(number)')
              .in('id', Array.from(missingVisitIds))
              .then(({ data, error }) => {
                if (error || !data) return;
                for (const row of data) {
                  const num = extractContainerNo((row as { container?: unknown }).container);
                  if (num) visitToContainer.set(String((row as { id: string }).id), num);
                }
              })
          : Promise.resolve(),
        missingWashIds.size > 0
          ? supabase
              .from('wash_jobs')
              .select('id, visit:container_visits(container:containers(number))')
              .in('id', Array.from(missingWashIds))
              .then(({ data, error }) => {
                if (error || !data) return;
                for (const row of data) {
                  const num = extractNestedFromVisit((row as { visit?: unknown }).visit);
                  if (num) washToContainer.set(String((row as { id: string }).id), num);
                }
              })
          : Promise.resolve(),
        missingEstIds.size > 0
          ? supabase
              .from('estimates')
              .select('id, visit:container_visits(container:containers(number))')
              .in('id', Array.from(missingEstIds))
              .then(({ data, error }) => {
                if (error || !data) return;
                for (const row of data) {
                  const num = extractNestedFromVisit((row as { visit?: unknown }).visit);
                  if (num) estToContainer.set(String((row as { id: string }).id), num);
                }
              })
          : Promise.resolve(),
        missingRepairIds.size > 0
          ? supabase
              .from('repair_jobs')
              .select('id, visit:container_visits(container:containers(number))')
              .in('id', Array.from(missingRepairIds))
              .then(({ data, error }) => {
                if (error || !data) return;
                for (const row of data) {
                  const num = extractNestedFromVisit((row as { visit?: unknown }).visit);
                  if (num) repairToContainer.set(String((row as { id: string }).id), num);
                }
              })
          : Promise.resolve(),
      ]);

      const items: ActivityLogFeedItem[] = [];

      // 1. Custom activity logs (unsynced drafts, deleted photos, abandoned attempts, deletes, login/logout)
      if (!logsRes.error) {
        for (const r of logsRes.data ?? []) {
          const act = String(r.action ?? 'activity.recorded');
          const rawCat = typeof r.action_category === 'string' ? r.action_category : '';
          const cat: ActivityLogCategory = (
            ['auth', 'gate', 'survey', 'workshop', 'yard', 'billing', 'system'].includes(rawCat)
              ? rawCat
              : deriveActivityCategory(act)
          ) as ActivityLogCategory;
          items.push({
            id: `log-${String(r.id)}`,
            sourceTable: 'activity_logs',
            surface: (r.surface as ActivityLogFeedItem['surface']) ?? 'desk',
            action: act,
            action_category: cat,
            severity: (r.severity as ActivityLogFeedItem['severity']) ?? 'info',
            container_no: (r.container_no as string | null) ?? null,
            visit_id: (r.visit_id as string | null) ?? null,
            photo_count: Number(r.photo_count ?? 0),
            summary: String(r.summary ?? ''),
            actor_name: String(r.actor_name ?? 'Operator'),
            actor_role: String(r.actor_role ?? 'operator'),
            detail: ((r.detail ?? {}) as Record<string, unknown>),
            occurred_at: String(r.occurred_at ?? r.created_at),
          });
        }
      }

      // 2. Real database events (Gate-In/Out, Surveys, Moves, Wash, M&R, Repair, PTI, Invoices, Cancels, Backups)
      for (const ev of rawEvents) {
        const evType = String(ev.type ?? '');
        const uid = ev.user_id ? String(ev.user_id) : null;
        const actorRole = uid ? (roleMap.get(uid) ?? 'staff') : 'system';
        const actorName = uid ? (profMap.get(uid) ?? 'Staff') : 'System';
        const evData = ((ev.data ?? {}) as Record<string, unknown>);
        const isDeleted =
          evType.includes('cancel') ||
          evType.includes('void') ||
          evType.includes('delete') ||
          evData.action === 'gate_out_cancelled' ||
          (evType === 'wash.changed' && evData.status === 'cancelled');
        const isWarning =
          evType === 'hold.placed' ||
          (evType === 'visit.status_changed' && evData.status === 'On hold') ||
          evType === 'estimate.rejected' ||
          (evType === 'estimate.decided' && evData.decision === 'rejected') ||
          (evType === 'pti.recorded' && String(evData.result ?? '').toLowerCase() === 'fail');
        const surface: ActivityLogFeedItem['surface'] =
          actorRole === 'surveyor'
            ? 'surveyor'
            : actorRole === 'handler'
              ? 'handler'
              : uid
                ? 'desk'
                : 'system';

        let resolvedContainerNo = (ev.container_no as string | null) ?? null;
        if (!resolvedContainerNo) {
          if (ev.visit_id && visitToContainer.has(String(ev.visit_id))) {
            resolvedContainerNo = visitToContainer.get(String(ev.visit_id)) ?? null;
          } else if (typeof evData.wash_job_id === 'string' && washToContainer.has(evData.wash_job_id)) {
            resolvedContainerNo = washToContainer.get(evData.wash_job_id) ?? null;
          } else if (typeof evData.estimate_id === 'string' && estToContainer.has(evData.estimate_id)) {
            resolvedContainerNo = estToContainer.get(evData.estimate_id) ?? null;
          } else if (typeof evData.repair_job_id === 'string' && repairToContainer.has(evData.repair_job_id)) {
            resolvedContainerNo = repairToContainer.get(evData.repair_job_id) ?? null;
          }
        }

        items.push({
          id: `ev-${String(ev.seq)}`,
          sourceTable: 'events',
          surface,
          action: evType,
          action_category: deriveActivityCategory(evType),
          severity: isDeleted ? 'deleted' : isWarning ? 'warning' : 'info',
          container_no: resolvedContainerNo,
          visit_id: (ev.visit_id as string | null) ?? null,
          photo_count: 0,
          summary: formatEventSentence({
            type: evType,
            container_no: resolvedContainerNo,
            data: evData,
          }),
          actor_name: actorName,
          actor_role: actorRole,
          detail: evData,
          occurred_at: String(ev.occurred_at),
        });
      }

      return items.sort(
        (a, b) => new Date(b.occurred_at).getTime() - new Date(a.occurred_at).getTime()
      );
    },
  });
}
