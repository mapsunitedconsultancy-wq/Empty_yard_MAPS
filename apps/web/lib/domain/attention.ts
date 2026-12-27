// Shared attention & plain-language activity feed helpers.
// Ensures the top bar bell badge count and Dashboard "Needs Attention" count ALWAYS match.

import { formatContainerNo } from './iso6346';
import { formatInrFromPaise } from './money';

export interface AttentionDashboardSlice {
  estimatesAwaiting: Array<{ id: string; number: string; total_paise: number | null }>;
  failedPti: Array<{ id: string; alarms: string | null }>;
  pendingPhotos: Array<{ is_overdue: boolean }>;
  gateQueue: Array<{ container_no: string | null; wait_minutes: number | null }>;
  stock: Array<{ container_no: string; dwell_days_ist: number }>;
}

export interface AttentionItem {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  title: string;
  detail: string;
  href: string;
}

/**
 * Single source of truth for Dashboard "Needs Attention" AND top header bell.
 * Notice: Quick Survey pending photos appear once (critical if any overdue, warning otherwise).
 */
export function computeAttentionItems(data: AttentionDashboardSlice | null | undefined): AttentionItem[] {
  if (!data) return [];
  const items: AttentionItem[] = [];

  if (data.estimatesAwaiting.length > 0) {
    const first = data.estimatesAwaiting[0];
    items.push({
      id: 'att-est',
      severity: 'warning',
      title: `${data.estimatesAwaiting.length} estimate(s) waiting for line`,
      detail: `${first?.number ?? '—'} · ${formatInrFromPaise(first?.total_paise ?? 0)}`,
      href: '/mr',
    });
  }

  if (data.failedPti.length > 0) {
    items.push({
      id: 'att-pti',
      severity: 'critical',
      title: `${data.failedPti.length} reefer PTI failure(s)`,
      detail: data.failedPti[0]?.alarms || 'Check reefer unit alarms',
      href: '/pti',
    });
  }

  if (data.gateQueue.length > 0) {
    const first = data.gateQueue[0];
    items.push({
      id: 'att-gate',
      severity: data.gateQueue.length >= 4 ? 'warning' : 'info',
      title: `${data.gateQueue.length} truck(s) waiting at gate`,
      detail: `${first?.container_no ? formatContainerNo(first.container_no) : 'Container'} waiting ${first?.wait_minutes ?? 0} min`,
      href: '/pre-advice',
    });
  }

  const longStay = data.stock.filter((r) => r.dwell_days_ist >= 60);
  if (longStay.length > 0) {
    const first = longStay[0];
    items.push({
      id: 'att-dwell',
      severity: 'warning',
      title: `${longStay.length} long-stay container(s) (60+ days)`,
      detail: `${first?.container_no ? formatContainerNo(first.container_no) : '—'} at ${first?.dwell_days_ist ?? 0} days`,
      href: `/containers/${encodeURIComponent(first?.container_no ?? '')}`,
    });
  }

  const overdueCount = data.pendingPhotos.filter((p) => p.is_overdue).length;
  if (overdueCount > 0) {
    items.push({
      id: 'att-photos',
      severity: 'critical',
      title: `${overdueCount} Quick Survey photo(s) overdue`,
      detail: 'Pending yard photos past due time',
      href: '/stock?photo=pending',
    });
  } else if (data.pendingPhotos.length > 0) {
    items.push({
      id: 'att-photos',
      severity: 'warning',
      title: `${data.pendingPhotos.length} Quick Survey photo(s) pending`,
      detail: 'Tap to finish remaining photo angles',
      href: '/stock?photo=pending',
    });
  }

  return items;
}

/**
 * Plain English sentence for dashboard Live Activity & bell dropdown.
 * Never shows raw dot-notation event names like `container.gated_in`.
 */
export function formatEventSentence(ev: {
  type: string;
  container_no?: string | null;
}): string {
  const box = ev.container_no ? formatContainerNo(ev.container_no) : null;
  switch (ev.type) {
    case 'container.gated_in':
      return box ? `${box} gated in to yard` : 'Container gated in to yard';
    case 'container.gated_out':
      return box ? `${box} gated out` : 'Container gated out';
    case 'container.arrived':
      return box ? `${box} arrived at gate` : 'Truck arrived at gate';
    case 'survey.submitted':
      return box ? `Survey saved for ${box}` : 'Gate survey saved';
    case 'photo.attached':
      return box ? `Photo added for ${box}` : 'Container photo added';
    case 'yard.placed':
      return box ? `${box} placed in yard stack` : 'Container placed in yard stack';
    case 'yard.moved':
      return box ? `${box} shifted to a new slot` : 'Container shifted to a new slot';
    case 'yard.slot_blocked':
      return 'A yard slot was blocked';
    case 'yard.slot_unblocked':
      return 'A yard slot was unblocked';
    case 'estimate.changed':
      return box ? `Repair estimate updated for ${box}` : 'Repair estimate updated';
    case 'estimate.priced':
      return box ? `Repair price updated for ${box}` : 'Repair price updated';
    case 'estimate.decided':
      return box ? `Repair estimate decided for ${box}` : 'Repair estimate decided';
    case 'repair.started':
      return box ? `Repair started on ${box}` : 'Container repair started';
    case 'repair.done':
      return box ? `Repair finished on ${box}` : 'Container repair finished';
    case 'wash.started':
      return box ? `Washing started for ${box}` : 'Container washing started';
    case 'wash.done':
      return box ? `Washing completed for ${box}` : 'Container washing completed';
    case 'pti.recorded':
      return box ? `Reefer PTI recorded for ${box}` : 'Reefer PTI recorded';
    case 'ro.created':
    case 'ro.changed':
      return 'Release order updated';
    case 'letter.changed':
      return 'Release letter draft updated';
    case 'letter.issued':
      return 'Release letter issued';
    case 'letter.cancelled':
      return 'Release letter cancelled';
    case 'invoice.drafted':
      return 'Invoice draft created';
    case 'invoice.finalised':
      return 'Tax invoice finalised';
    case 'invoice.cancelled':
      return 'Invoice cancelled';
    case 'charge.added':
      return box ? `Charge added to ${box}` : 'Charge added';
    case 'payment.recorded':
      return 'Payment recorded';
    case 'hold.placed':
      return box ? `${box} put on hold` : 'Container put on hold';
    case 'hold.released':
      return box ? `Hold removed from ${box}` : 'Container hold removed';
    case 'master.updated':
      return 'Master list updated';
    case 'tariff.updated':
      return 'Tariff rates updated';
    default: {
      const words = ev.type.replace(/[._]/g, ' ').trim();
      const cap = words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Activity recorded';
      return box ? `${cap} · ${box}` : cap;
    }
  }
}
