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

export type ActivityLogCategory =
  | 'auth'
  | 'gate'
  | 'survey'
  | 'workshop'
  | 'yard'
  | 'billing'
  | 'system';

/**
 * Classifies an event or activity_logs action string into a single UI filter category.
 */
export function deriveActivityCategory(action: string): ActivityLogCategory {
  const a = (action || '').toLowerCase();
  if (a.startsWith('auth.')) return 'auth';
  if (
    a.startsWith('wash.') ||
    a.startsWith('estimate.') ||
    a.startsWith('repair.') ||
    a.startsWith('pti.')
  ) {
    return 'workshop';
  }
  if (
    a.startsWith('yard.') ||
    a.startsWith('slot.') ||
    a.startsWith('visit.') ||
    a.startsWith('container.') ||
    a.startsWith('location.') ||
    a.startsWith('mismatch.') ||
    a.startsWith('work.') ||
    a.startsWith('hold.')
  ) {
    return 'yard';
  }
  if (a.startsWith('survey.') || a.startsWith('photo.')) return 'survey';
  if (a.startsWith('gate.') || a.startsWith('truck.') || a.startsWith('preadvice.')) {
    return 'gate';
  }
  if (
    a.startsWith('billing.') ||
    a.startsWith('invoice.') ||
    a.startsWith('payment.') ||
    a.startsWith('charge.') ||
    a.startsWith('receipt.') ||
    a.startsWith('ro.') ||
    a.startsWith('letter.') ||
    a.startsWith('tariff.') ||
    a.startsWith('contract.')
  ) {
    return 'billing';
  }
  return 'system';
}

/**
 * Plain English sentence for dashboard Live Activity, bell dropdown, and Activity Logs.
 * Never shows raw dot-notation event names like `container.gated_in` or `wash.changed`.
 */
export function formatEventSentence(ev: {
  type: string;
  container_no?: string | null;
  data?: Record<string, unknown> | null;
}): string {
  const box = ev.container_no ? formatContainerNo(ev.container_no) : null;
  const d = ev.data ?? {};
  const str = (key: string) => (typeof d[key] === 'string' ? String(d[key]).trim() : '');

  switch (ev.type) {
    case 'auth.login':
      return 'Signed in to system';
    case 'auth.logout':
      return 'Signed out of system';
    case 'auth.pin_unlock':
      return 'Unlocked surveyor app with PIN';
    case 'container.gated_in':
      return box ? `${box} gated in to yard` : 'Container gated in to yard';
    case 'container.gated_out':
      return box ? `${box} gated out` : 'Container gated out';
    case 'container.arrived':
    case 'truck.arrived':
      return box ? `${box} arrived at gate` : 'Truck arrived at gate';
    case 'container.moved':
    case 'yard.moved': {
      const from = str('from');
      const to = str('to');
      if (from && to) {
        return box ? `${box} moved from ${from} to ${to}` : `Container moved from ${from} to ${to}`;
      }
      return box ? `${box} shifted to a new slot` : 'Container shifted to a new slot';
    }
    case 'container.changed':
      if (d.cleared === true) {
        return box ? `Flag cleared on ${box}` : 'Container flag cleared';
      }
      if (str('owner_party_id')) {
        return box ? `Owner/line updated for ${box}` : 'Container owner/line updated';
      }
      return box ? `${box} details updated` : 'Container details updated';
    case 'survey.submitted':
    case 'survey.received':
      return box ? `Survey saved for ${box}` : 'Gate survey saved';
    case 'survey.current_changed':
      return box ? `Active survey switched for ${box}` : 'Active survey switched';
    case 'survey.cancelled':
      return box ? `Survey deleted/cancelled for ${box}` : 'Survey deleted/cancelled';
    case 'gate.cancelled':
      if (d.voided === true) {
        return box ? `Gate document voided for ${box}` : 'Gate document voided';
      }
      return box ? `Gate-In cancelled/deleted for ${box}` : 'Gate-In entry cancelled/deleted';
    case 'gate.out_cancelled':
      return box ? `Gate-Out reversed/cancelled for ${box}` : 'Gate-Out reversed/cancelled';
    case 'gatepass.used': {
      const num = str('number');
      return num ? `Gate Pass ${num} verified at exit` : 'Gate Pass verified at exit';
    }
    case 'log.recorded':
      return box ? `Activity logged for ${box}` : 'Activity logged';
    case 'pack.made':
      return 'Continuity backup pack updated';
    case 'maintenance.changed':
      return 'Maintenance window updated';
    case 'import.changed':
      return 'Backup import batch updated';
    case 'photo.attached':
      return box ? `Photo added for ${box}` : 'Container photo added';
    case 'slot.placed':
    case 'yard.placed': {
      const slot = str('slot_code');
      const tier = d.tier !== undefined ? String(d.tier) : '';
      const loc = slot ? `${slot}${tier ? `-${tier}` : ''}` : '';
      return box
        ? `${box} placed${loc ? ` at ${loc}` : ' in yard stack'}`
        : `Container placed${loc ? ` at ${loc}` : ' in yard stack'}`;
    }
    case 'slot.reserved': {
      const slot = str('code') || str('slot_code');
      return box
        ? `Slot${slot ? ` ${slot}` : ''} reserved for ${box}`
        : `Yard slot${slot ? ` ${slot}` : ''} reserved`;
    }
    case 'slot.released':
      return 'Yard slot reservation released';
    case 'yard.slot_blocked':
      return 'A yard slot was blocked';
    case 'yard.slot_unblocked':
      return 'A yard slot was unblocked';
    case 'work.changed': {
      const st = str('status') || str('action');
      if (st === 'completed') return box ? `Handler job completed for ${box}` : 'Handler job completed';
      if (st === 'started') return box ? `Handler job started for ${box}` : 'Handler job started';
      if (st === 'assigned') return box ? `Handler job assigned for ${box}` : 'Handler job assigned';
      return box ? `Handler job updated for ${box}` : 'Handler job updated';
    }
    case 'mismatch.resolved':
      return box ? `Slot mismatch resolved for ${box}` : 'Slot mismatch resolved';
    case 'location.marked':
      return box ? `Location verified for ${box}` : 'Container location verified';
    case 'wash.changed': {
      const st = str('status');
      const grade = str('after_grade');
      const cert = str('certificate_no');
      if (st === 'in_wash') return box ? `Washing started for ${box}` : 'Container washing started';
      if (st === 'done') {
        const extra = [grade ? `Grade ${grade}` : '', cert].filter(Boolean).join(' · ');
        return box
          ? `Washing completed for ${box}${extra ? ` (${extra})` : ''}`
          : `Container washing completed${extra ? ` (${extra})` : ''}`;
      }
      if (st === 'cancelled') return box ? `Washing cancelled for ${box}` : 'Washing job cancelled';
      return box ? `Washing updated for ${box}` : 'Washing job updated';
    }
    case 'wash.started':
      return box ? `Washing started for ${box}` : 'Container washing started';
    case 'wash.done':
      return box ? `Washing completed for ${box}` : 'Container washing completed';
    case 'estimate.changed': {
      const st = str('status');
      if (st === 'draft') return box ? `M&R estimate drafted for ${box}` : 'M&R estimate drafted';
      if (st === 'sent') return box ? `M&R estimate sent to line for ${box}` : 'M&R estimate sent to line';
      return box ? `M&R estimate updated for ${box}` : 'M&R estimate updated';
    }
    case 'estimate.priced': {
      const step = str('price_step') || str('action');
      return box
        ? `M&R price updated${step ? ` (${step})` : ''} for ${box}`
        : `M&R price updated${step ? ` (${step})` : ''}`;
    }
    case 'estimate.decided': {
      const decision = str('decision') || str('status');
      if (d.auto_approved === true) {
        return box ? `M&R estimate auto-approved for ${box}` : 'M&R estimate auto-approved';
      }
      if (decision === 'approved') return box ? `M&R estimate approved for ${box}` : 'M&R estimate approved';
      if (decision === 'partially_approved') {
        return box ? `M&R estimate partially approved for ${box}` : 'M&R estimate partially approved';
      }
      if (decision === 'rejected') return box ? `M&R estimate rejected for ${box}` : 'M&R estimate rejected';
      return box ? `M&R estimate decided for ${box}` : 'M&R estimate decided';
    }
    case 'repair.changed': {
      const st = str('status');
      if (st === 'under_repair') return box ? `Repair started on ${box}` : 'Container repair started';
      if (st === 'done') return box ? `Repair completed on ${box}` : 'Container repair completed';
      return box ? `Repair updated for ${box}` : 'Repair job updated';
    }
    case 'repair.started':
      return box ? `Repair started on ${box}` : 'Container repair started';
    case 'repair.done':
      return box ? `Repair completed on ${box}` : 'Container repair completed';
    case 'pti.recorded': {
      const res = str('result');
      const cert = str('certificate_no');
      const tag = [res ? res.toUpperCase() : '', cert].filter(Boolean).join(' · ');
      return box
        ? `Reefer PTI recorded for ${box}${tag ? ` (${tag})` : ''}`
        : `Reefer PTI recorded${tag ? ` (${tag})` : ''}`;
    }
    case 'visit.status_changed': {
      const st = str('status');
      if (st === 'On hold') return box ? `${box} put on hold` : 'Container put on hold';
      return box
        ? `${box} status changed${st ? ` to ${st}` : ''}`
        : `Container status changed${st ? ` to ${st}` : ''}`;
    }
    case 'visit.updated':
      return box ? `${box} visit details updated` : 'Container visit details updated';
    case 'ro.created':
    case 'ro.changed':
      return 'Release order updated';
    case 'ro.allocated':
      return box
        ? d.released === true
          ? `Release allocation cleared for ${box}`
          : `${box} allocated to release order`
        : 'Release order allocation updated';
    case 'preadvice.changed':
      return box ? `Pre-advice updated for ${box}` : 'Pre-advice updated';
    case 'letter.changed':
      return 'Release letter draft updated';
    case 'letter.issued':
      return 'Release letter issued';
    case 'letter.cancelled':
      return 'Release letter cancelled';
    case 'letter.reprinted':
      return 'Release letter reprinted';
    case 'invoice.drafted':
      return 'Invoice draft created';
    case 'invoice.changed':
      return 'Invoice draft updated';
    case 'invoice.finalised':
      return 'Tax invoice finalised';
    case 'invoice.cancelled':
      return 'Invoice cancelled';
    case 'invoice.credited':
      return 'Credit note issued';
    case 'invoice.irn_changed':
      return 'Invoice e-IRN status updated';
    case 'charge.added':
    case 'charge.changed':
      return box
        ? str('status') === 'waived'
          ? `Charge waived for ${box}`
          : `Charge updated for ${box}`
        : 'Charge updated';
    case 'charge.accrued':
      return 'Daily storage charges accrued';
    case 'receipt.paid':
      return box ? `Cash receipt recorded for ${box}` : 'Cash receipt recorded';
    case 'payment.recorded':
      return 'Payment recorded';
    case 'document.created':
      return box ? `Document generated for ${box}` : 'Document generated';
    case 'hold.placed':
      return box ? `${box} put on hold` : 'Container put on hold';
    case 'hold.released':
      return box ? `Hold removed from ${box}` : 'Container hold removed';
    case 'master.updated':
      return 'Master list updated';
    case 'tariff.updated':
    case 'tariff.changed':
      return 'Tariff rates updated';
    case 'contract.changed':
      return 'Contract updated';
    case 'edi.changed':
      return 'EDI message updated';
    case 'appointment.changed':
      return box ? `Appointment updated for ${box}` : 'Appointment updated';
    case 'archive.rebuild_requested':
      return box ? `Photo archive rebuild queued for ${box}` : 'Photo archive rebuild queued';
    default: {
      const words = ev.type.replace(/[._]/g, ' ').trim();
      const cap = words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Activity recorded';
      return box ? `${cap} · ${box}` : cap;
    }
  }
}
