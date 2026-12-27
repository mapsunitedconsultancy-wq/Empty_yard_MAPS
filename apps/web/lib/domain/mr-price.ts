// Pure M&R estimate price negotiation rules in bigint/integer paise.
// Mirrors Postgres handlers (cmd_estimate_*, cmd_billing_draft_invoice, cmd_billing_cancel_invoice).
// Zero React, zero Supabase imports. All prices exclude GST (GST is added on the invoice).

import { formatInrFromPaise, computeLineGstPaise, type LineGstBreakdown } from './money';

export type MrPriceStep = 'quoted' | 'line_price' | 'approved' | 'invoiced' | 'rejected';

export type MrPriceChannel = 'email' | 'portal' | 'phone' | 'whatsapp';

export type EstimatePriceAction =
  | 'quoted'
  | 'sent'
  | 'line_offer'
  | 'counter'
  | 'accepted'
  | 'final_typed'
  | 'rejected'
  | 'invoiced'
  | 'invoice_cancelled';

export interface EstimatePriceHistoryRow {
  id: string;
  estimate_id: string;
  action: EstimatePriceAction;
  amount_paise: number | null;
  actor_user_id: string | null;
  actor_name: string;
  channel: string | null;
  note: string | null;
  created_at: string;
}

export interface MrEstimatePriceFields {
  id: string;
  number: string;
  status: string;
  price_step?: string | null;
  total_paise: number;
  quoted_paise?: number | null;
  line_offer_paise?: number | null;
  line_offer_by?: string | null;
  line_offer_channel?: string | null;
  line_offer_at?: string | null;
  counter_paise?: number | null;
  last_offer_side?: string | null;
  final_paise?: number | null;
  approved_paise?: number | null;
  price_locked?: boolean | null;
  reject_reason?: string | null;
  approver_name?: string | null;
  approval_ref?: string | null;
  final_typed_by?: string | null;
  final_typed_at?: string | null;
  note?: string | null;
  photo_path?: string | null;
  sent_at?: string | null;
  decided_at?: string | null;
  invoice_id?: string | null;
  invoice_no?: string | null;
  created_at?: string | null;
}

export const MR_PRICE_STEPS: Array<{ num: number; key: Exclude<MrPriceStep, 'rejected'>; label: string }> = [
  { num: 1, key: 'quoted', label: 'Quoted' },
  { num: 2, key: 'line_price', label: 'Line price' },
  { num: 3, key: 'approved', label: 'Approved' },
  { num: 4, key: 'invoiced', label: 'Invoiced' },
];

export const MR_PRICE_CHANNELS: readonly MrPriceChannel[] = ['email', 'portal', 'phone'];

export function getMrPriceStep(est: MrEstimatePriceFields): MrPriceStep {
  const raw = (est.price_step ?? '').toLowerCase();
  if (raw === 'invoiced' || est.invoice_id) return 'invoiced';
  if (raw === 'approved') return 'approved';
  if (raw === 'rejected' || est.status === 'rejected') return 'rejected';
  if (raw === 'line_price') return 'line_price';
  if (raw === 'quoted') return 'quoted';
  // Legacy fallback for rows before backfill
  if (est.status === 'approved' || est.status === 'partially_approved') return 'approved';
  if (typeof est.line_offer_paise === 'number' || typeof est.counter_paise === 'number') return 'line_price';
  return 'quoted';
}

export function isMrPriceLocked(est: MrEstimatePriceFields): boolean {
  const step = getMrPriceStep(est);
  return Boolean(est.price_locked) || step === 'approved' || step === 'invoiced';
}

export function getQuotedPaise(est: MrEstimatePriceFields): number {
  if (typeof est.quoted_paise === 'number' && est.quoted_paise >= 0) return est.quoted_paise;
  return Number(est.total_paise ?? 0);
}

export function getFinalPaise(est: MrEstimatePriceFields): number | null {
  const step = getMrPriceStep(est);
  if (step === 'approved' || step === 'invoiced') {
    if (typeof est.final_paise === 'number' && est.final_paise >= 0) return est.final_paise;
    if (typeof est.approved_paise === 'number' && est.approved_paise > 0) return est.approved_paise;
    return getQuotedPaise(est);
  }
  return null;
}

/**
 * Returns the most recent negotiation price (in paise) from history if available,
 * otherwise falls back to last_offer_side / counter / line offer / quoted.
 */
export function getLastNegotiationPaise(
  est: MrEstimatePriceFields,
  history?: EstimatePriceHistoryRow[]
): number {
  if (history && history.length > 0) {
    const priced = history
      .filter((h) => typeof h.amount_paise === 'number' && h.amount_paise > 0)
      .slice()
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
    const latest = priced[0];
    if (latest && latest.amount_paise !== null) {
      return latest.amount_paise;
    }
  }
  if (est.last_offer_side === 'depot' && typeof est.counter_paise === 'number' && est.counter_paise > 0) {
    return est.counter_paise;
  }
  if (est.last_offer_side === 'line' && typeof est.line_offer_paise === 'number' && est.line_offer_paise > 0) {
    return est.line_offer_paise;
  }
  if (typeof est.counter_paise === 'number' && est.counter_paise > 0) return est.counter_paise;
  if (typeof est.line_offer_paise === 'number' && est.line_offer_paise > 0) return est.line_offer_paise;
  return getQuotedPaise(est);
}

export function getDepotOfferTargetPaise(est: MrEstimatePriceFields): number {
  if (typeof est.counter_paise === 'number' && est.counter_paise > 0) return est.counter_paise;
  return getQuotedPaise(est);
}

export function formatRupeesWhole(paise: number | bigint): string {
  return formatInrFromPaise(paise, { showDecimals: false });
}

export function formatQuotedReference(quotedPaise: number | bigint): string {
  return `Quoted ${formatRupeesWhole(quotedPaise)}`;
}

export function getMrNextActionHint(est: MrEstimatePriceFields, lineName = 'line'): string {
  const step = getMrPriceStep(est);
  const quoted = getQuotedPaise(est);
  const finalPaise = getFinalPaise(est);
  if (step === 'invoiced') {
    const invLabel = est.invoice_no && est.invoice_no !== 'DRAFT' ? est.invoice_no : 'Draft invoice';
    return `Invoiced on ${invLabel} at ${formatRupeesWhole(finalPaise ?? quoted)} (final price locked).`;
  }
  if (step === 'approved') {
    return `Final price locked at ${formatRupeesWhole(finalPaise ?? quoted)} — ready to add to ${lineName} invoice (even before repair finishes).`;
  }
  if (step === 'rejected') {
    return `Repair rejected${est.reject_reason ? `: ${est.reject_reason}` : ''}. Nothing is billed.`;
  }
  if (step === 'line_price') {
    if (est.last_offer_side === 'depot' && typeof est.counter_paise === 'number') {
      return `Waiting for ${lineName} to accept our counter of ${formatRupeesWhole(est.counter_paise)} or reply with a new price.`;
    }
    if (typeof est.line_offer_paise === 'number') {
      return `${lineName} offered ${formatRupeesWhole(est.line_offer_paise)} — Accept to lock the final price or send a Counter.`;
    }
    return `Record ${lineName}'s reply (price offered, acceptance, or rejection).`;
  }
  if (est.sent_at) {
    return `Quoted ${formatRupeesWhole(quoted)} and sent to ${lineName} — record their reply when received.`;
  }
  return `Send the quoted price (${formatRupeesWhole(quoted)}) to ${lineName} to start approval.`;
}

export interface MrValidationResult {
  ok: boolean;
  code?: string;
  error?: string;
}

export function validateCounterPricePaise(
  est: MrEstimatePriceFields,
  counterPaise: number,
  history?: EstimatePriceHistoryRow[]
): MrValidationResult {
  if (isMrPriceLocked(est)) {
    return { ok: false, code: 'PRICE_LOCKED', error: 'Final price is locked and cannot be changed.' };
  }
  if (getMrPriceStep(est) === 'rejected') {
    return { ok: false, code: 'ALREADY_DECIDED', error: 'This estimate was rejected and cannot be countered.' };
  }
  if (!Number.isFinite(counterPaise) || Math.round(counterPaise) <= 0) {
    return { ok: false, code: 'BAD_INPUT', error: 'Enter a counter price greater than ₹0.' };
  }
  const rounded = Math.round(counterPaise);
  const last = getLastNegotiationPaise(est, history);
  if (rounded === last) {
    return {
      ok: false,
      code: 'SAME_AS_LAST_PRICE',
      error: `Counter price cannot equal the last price (${formatRupeesWhole(last)}).`,
    };
  }
  return { ok: true };
}

export function validatePriceEditAllowed(est: MrEstimatePriceFields): MrValidationResult {
  if (isMrPriceLocked(est)) {
    return { ok: false, code: 'PRICE_LOCKED', error: 'Approved M&R final price is locked and cannot be changed.' };
  }
  return { ok: true };
}

export function validateLineReplyInput(
  est: MrEstimatePriceFields,
  input: {
    outcome: 'offer' | 'accepted';
    amountPaise?: number;
    contactName: string;
    channel: string;
  }
): MrValidationResult {
  if (isMrPriceLocked(est)) {
    return { ok: false, code: 'PRICE_LOCKED', error: 'Approved M&R final price is locked and cannot be changed.' };
  }
  if (getMrPriceStep(est) === 'rejected') {
    return { ok: false, code: 'ALREADY_DECIDED', error: 'This estimate has already been rejected.' };
  }
  if (!input.contactName.trim()) {
    return { ok: false, code: 'BAD_INPUT', error: 'Enter the name of the person who replied.' };
  }
  if (!['email', 'portal', 'phone', 'whatsapp'].includes(input.channel)) {
    return { ok: false, code: 'BAD_INPUT', error: 'Choose email, portal, or phone.' };
  }
  if (input.outcome === 'offer') {
    if (!Number.isFinite(input.amountPaise) || Math.round(input.amountPaise ?? 0) <= 0) {
      return { ok: false, code: 'BAD_INPUT', error: "Enter the line's offered price in ₹ (excl. GST)." };
    }
  }
  return { ok: true };
}

export function validateRejectReason(est: MrEstimatePriceFields, reason: string): MrValidationResult {
  if (isMrPriceLocked(est)) {
    return { ok: false, code: 'PRICE_LOCKED', error: 'Approved M&R final price is locked and cannot be rejected.' };
  }
  if (!reason.trim()) {
    return { ok: false, code: 'REASON_REQUIRED', error: 'Rejection reason is required.' };
  }
  return { ok: true };
}

export interface MrInvoiceLinePreview {
  estimateId: string;
  estimateNo: string;
  description: string;
  sac: string;
  qty: number;
  ratePaise: bigint;
  taxablePaise: bigint;
  quotedPaise: bigint;
  gstPct: number;
  gst: LineGstBreakdown;
}

/**
 * Pure mirror of cmd_billing_draft_invoice's M&R filter:
 * ONLY Approved (and locked, un-invoiced) estimates may enter a draft invoice.
 * Amount is always Final price (excl. GST); GST is computed separately per line.
 */
export function buildApprovedMrInvoiceLines(
  estimates: Array<MrEstimatePriceFields & { container_no?: string | null }>,
  options?: { intraState?: boolean; gstPct?: number; sac?: string }
): MrInvoiceLinePreview[] {
  const intraState = options?.intraState ?? true;
  const gstPct = options?.gstPct ?? 18;
  const sac = options?.sac ?? '998714';
  const result: MrInvoiceLinePreview[] = [];

  for (const est of estimates) {
    if (getMrPriceStep(est) !== 'approved') continue;
    if (!isMrPriceLocked(est)) continue;
    if (est.invoice_id) continue;
    const finalPaise = getFinalPaise(est);
    if (finalPaise === null || finalPaise <= 0) continue;

    const quotedPaise = getQuotedPaise(est);
    const rate = BigInt(finalPaise);
    const gst = computeLineGstPaise(rate, gstPct, intraState);
    const containerPart = est.container_no ? ` · ${est.container_no}` : '';
    result.push({
      estimateId: est.id,
      estimateNo: est.number,
      description: `M&R repair · ${est.number}${containerPart} · agreed price (quoted ${formatRupeesWhole(quotedPaise)})`,
      sac,
      qty: 1,
      ratePaise: rate,
      taxablePaise: rate,
      quotedPaise: BigInt(quotedPaise),
      gstPct,
      gst,
    });
  }

  return result;
}

export const DAMAGE_CODE_LABELS: Record<string, string> = {
  DT: 'Dent',
  BT: 'Bent',
  HO: 'Hole',
  CU: 'Cut',
  BR: 'Broken',
  MS: 'Missing',
  CO: 'Corroded',
  DY: 'Dirty',
  RS: 'Rust / Corrosion',
  CR: 'Crack / Split',
};

export const REPAIR_METHOD_LABELS: Record<string, string> = {
  SP: 'Straighten',
  RP: 'Replace',
  PA: 'Patch',
  WE: 'Weld',
  CL: 'Clean',
  RE: 'Refurbish',
};

export function formatDamageCodeLabel(code: string | null | undefined, customName?: string | null): string {
  const c = String(code ?? '').trim().toUpperCase();
  if (!c) return '—';
  const name = (customName ?? '').trim() || DAMAGE_CODE_LABELS[c];
  return name ? `${c} (${name})` : c;
}

export function formatRepairMethodLabel(code: string | null | undefined, customName?: string | null): string {
  const c = String(code ?? '').trim().toUpperCase();
  if (!c) return '—';
  const name = (customName ?? '').trim() || REPAIR_METHOD_LABELS[c];
  return name ? `${c} (${name})` : c;
}

export function formatApprovalRefLabel(ref: string | null | undefined, finalTypedBy?: string | null): string {
  const cleanTyped = (finalTypedBy ?? '').trim();
  if (cleanTyped) {
    return cleanTyped.toLowerCase().startsWith('final price typed by')
      ? cleanTyped
      : `Final price typed by ${cleanTyped}`;
  }
  const clean = (ref ?? '').trim();
  if (!clean) return '—';
  if (clean.toUpperCase() === 'AUTO_LIMIT') return 'Approved automatically (within contract limit)';
  return clean;
}

export function formatMrHistoryActionLabel(action: string): string {
  switch (action) {
    case 'quoted':
      return 'quoted';
    case 'sent':
      return 'sent to line';
    case 'line_offer':
      return 'offered';
    case 'counter':
      return 'countered';
    case 'accepted':
      return 'accepted · final';
    case 'final_typed':
      return 'final typed';
    case 'rejected':
      return 'rejected';
    case 'invoiced':
      return 'invoiced';
    case 'invoice_cancelled':
      return 'invoice cancelled → back to Approved';
    default:
      return action;
  }
}

export function parseRupeesInputToPaise(input: string): number | null {
  const clean = input.replace(/[₹,\s]/g, '');
  if (!clean) return null;
  const num = Number(clean);
  if (!Number.isFinite(num) || num <= 0) return null;
  return Math.round(num * 100);
}
