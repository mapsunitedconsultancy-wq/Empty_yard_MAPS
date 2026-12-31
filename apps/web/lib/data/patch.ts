'use client';

import type { QueryClient } from '@tanstack/react-query';
import type { DepotEvent } from '../sync/types';

let dashboardTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleDashboardRefresh(queryClient: QueryClient, depotId: string): void {
  if (dashboardTimer) clearTimeout(dashboardTimer);
  dashboardTimer = setTimeout(() => {
    dashboardTimer = null;
    void queryClient.invalidateQueries({ queryKey: ['dashboard', depotId] });
    void queryClient.invalidateQueries({ queryKey: ['dashboard-details', depotId] });
    void queryClient.invalidateQueries({ queryKey: ['daily-stock', depotId] });
    void queryClient.invalidateQueries({ queryKey: ['gate-queue', depotId] });
    void queryClient.invalidateQueries({ queryKey: ['pending-photos', depotId] });
    void queryClient.invalidateQueries({ queryKey: ['photo-archive', depotId] });
    void queryClient.invalidateQueries({ queryKey: ['intelligence', depotId] });
  }, 2_000);
}

/**
 * Event-driven TanStack Query cache patcher.
 * Sets exact known fields rather than incrementing counters locally, and debounces
 * summary refreshes by 2s so bursts do not flood Postgres.
 */
export function patchQueryCacheFromEvent(
  queryClient: QueryClient,
  depotId: string,
  event: DepotEvent
): void {
  if (event.visit_id && typeof event.data?.status === 'string') {
    const nextStatus = event.data.status;
    queryClient.setQueriesData<Array<Record<string, unknown>>>(
      { queryKey: ['visits', depotId] },
      (rows) => {
        if (!Array.isArray(rows)) return rows;
        return rows.map((row) =>
          row.id === event.visit_id ? { ...row, status: nextStatus } : row
        );
      }
    );
  }

  switch (event.type) {
    case 'slot.placed':
    case 'container.moved':
    case 'slot.blocked':
    case 'slot.reserved':
    case 'slot.released':
      void queryClient.invalidateQueries({ queryKey: ['slot-stack', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['yard-map-bundle', depotId] });
      break;
    case 'container.gated_in':
      void queryClient.invalidateQueries({ queryKey: ['slot-stack', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['yard-map-bundle', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['daily-stock', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['pending-surveyor-visits', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['surveys-list', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['my-surveyor-history', depotId] });
      break;
    case 'container.gated_out':
      void queryClient.invalidateQueries({ queryKey: ['slot-stack', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['yard-map-bundle', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['daily-stock', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['release-orders', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['release-letters', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['pending-surveyor-gateout', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['empty-in-candidates', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['surveys-list', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['my-surveyor-history', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['photo-archive', depotId] });
      break;
    case 'letter.changed':
    case 'letter.issued':
    case 'letter.cancelled':
    case 'letter.reprinted':
      void queryClient.invalidateQueries({ queryKey: ['release-letters', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['empty-in-candidates', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['release-orders', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['container-detail', depotId] });
      break;
    case 'ro.changed':
    case 'ro.allocated':
      void queryClient.invalidateQueries({ queryKey: ['release-orders', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['empty-in-candidates', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['release-letters', depotId] });
      break;
    case 'settings.changed':
      void queryClient.invalidateQueries({ queryKey: ['release-letters', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['settings-data', depotId] });
      break;
    case 'layout.activated':
      void queryClient.invalidateQueries({ queryKey: ['yard-layout-geometry', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['slot-stack', depotId] });
      break;
    case 'photo.attached':
    case 'visit.photos_changed':
      void queryClient.invalidateQueries({ queryKey: ['pending-photos', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['pending-surveyor-visits', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['pending-surveyor-gateout', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['gate-out-photo-counts', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['container-detail', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['surveys-list', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['my-surveyor-history', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['photo-archive', depotId] });
      if (event.visit_id) {
        void queryClient.invalidateQueries({ queryKey: ['visit-photos', event.visit_id] });
        void queryClient.invalidateQueries({ queryKey: ['visit-gatein-prefill', event.visit_id] });
      } else {
        void queryClient.invalidateQueries({ queryKey: ['visit-gatein-prefill'] });
      }
      break;
    case 'survey.received':
    case 'survey.cancelled':
      void queryClient.invalidateQueries({ queryKey: ['surveys-list', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['my-surveyor-history', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['pending-surveyor-visits', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['pending-surveyor-gateout', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['container-detail', depotId] });
      if (event.visit_id) {
        void queryClient.invalidateQueries({ queryKey: ['visit-gatein-prefill', event.visit_id] });
      }
      break;
    case 'gate.cancelled':
      void queryClient.invalidateQueries({ queryKey: ['surveys-list', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['my-surveyor-history', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['pending-surveyor-visits', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['pending-surveyor-gateout', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['gate-queue', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['daily-stock', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['yard-map-bundle', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['slot-stack', depotId] });
      break;
    case 'preadvice.changed':
      void queryClient.invalidateQueries({ queryKey: ['pre-advices', depotId] });
      break;
    case 'truck.arrived':
      void queryClient.invalidateQueries({ queryKey: ['pre-advices', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['gate-queue', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['pending-surveyor-visits', depotId] });
      break;
    case 'master.changed':
    case 'contract.changed':
      void queryClient.invalidateQueries({ queryKey: ['masters-version', depotId] });
      break;
    case 'tariff.changed':
      void queryClient.invalidateQueries({ queryKey: ['masters-version', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['tariffs-data', depotId] });
      break;
    case 'wash.changed':
      void queryClient.invalidateQueries({ queryKey: ['wash-data', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['daily-stock', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['yard-map-bundle', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['container-detail', depotId] });
      break;
    case 'estimate.changed':
    case 'estimate.priced':
    case 'estimate.decided':
    case 'repair.changed':
      void queryClient.invalidateQueries({ queryKey: ['mr-data', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['approved-mr-estimates', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['invoices-data', depotId] });
      break;
    case 'invoice.changed':
    case 'invoice.finalised':
    case 'invoice.credited':
    case 'invoice.irn_changed':
      void queryClient.invalidateQueries({ queryKey: ['invoices-data', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['approved-mr-estimates', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['mr-data', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['collections-data', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['damage-recovery', depotId] });
      break;
    case 'payment.recorded':
      void queryClient.invalidateQueries({ queryKey: ['collections-data', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['invoices-data', depotId] });
      break;
    case 'charge.changed':
    case 'charge.accrued':
      void queryClient.invalidateQueries({ queryKey: ['damage-recovery', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['invoices-data', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['visit-charges'] });
      break;
    case 'pack.made':
      void queryClient.invalidateQueries({ queryKey: ['continuity-packs', depotId] });
      break;
    case 'maintenance.changed':
      void queryClient.invalidateQueries({ queryKey: ['maintenance-windows', depotId] });
      break;
    case 'import.changed':
      void queryClient.invalidateQueries({ queryKey: ['import-batches', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['import-batch-detail'] });
      void queryClient.invalidateQueries({ queryKey: ['daily-stock', depotId] });
      void queryClient.invalidateQueries({ queryKey: ['yard-map-bundle', depotId] });
      break;
    case 'log.recorded':
      void queryClient.invalidateQueries({ queryKey: ['activity-logs', depotId] });
      break;
    default:
      break;
  }

  void queryClient.invalidateQueries({ queryKey: ['activity-logs', depotId] });
  scheduleDashboardRefresh(queryClient, depotId);
}
