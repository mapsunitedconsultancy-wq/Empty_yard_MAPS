'use client';

import { useState, type FormEvent } from 'react';
import {
  ArrowLeftRight,
  Ban,
  Check,
  FileText,
  Loader2,
  Lock,
  MessageSquare,
  Send,
  X,
} from 'lucide-react';
import { waitForOutboxResult } from '@/components/billing/outbox-wait';
import { formatIstDateTime } from '@/lib/domain/dates';
import { formatContainerNo } from '@/lib/domain/iso6346';
import { formatInrFromPaise } from '@/lib/domain/money';
import { formatLineDisplayName } from '@/lib/domain/lines';
import {
  formatApprovalRefLabel,
  formatDamageCodeLabel,
  formatMrHistoryActionLabel,
  formatRepairMethodLabel,
  formatRupeesWhole,
  getDepotOfferTargetPaise,
  getFinalPaise,
  getLastNegotiationPaise,
  getMrNextActionHint,
  getMrPriceStep,
  getQuotedPaise,
  isMrPriceLocked,
  MR_PRICE_CHANNELS,
  MR_PRICE_STEPS,
  parseRupeesInputToPaise,
  validateCounterPricePaise,
  validateLineReplyInput,
  validateRejectReason,
  type EstimatePriceHistoryRow,
  type MrEstimatePriceFields,
  type MrPriceChannel,
} from '@/lib/domain/mr-price';
import { drain, syncSend } from '@/lib/sync';

export interface MrEstimateLineRow {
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
}

export interface MrEstimateFull extends MrEstimatePriceFields {
  visit_id: string;
  party_id: string | null;
  created_at: string;
  visit: { id?: string; container?: { number?: string; iso_code?: string | null } | null } | null;
  party: { name?: string; short_name?: string | null } | null;
}

export function MrStepChip({ est }: { est: MrEstimatePriceFields }) {
  const step = getMrPriceStep(est);
  if (step === 'invoiced') {
    const label = est.invoice_no && est.invoice_no !== 'DRAFT' ? `Invoiced · ${est.invoice_no}` : 'Invoiced · Draft';
    return (
      <span
        title="Invoiced (final price locked)"
        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-violet-200 bg-violet-50 px-2 py-0.5 text-[11px] font-semibold text-violet-800 dark:border-violet-800 dark:bg-violet-950/50 dark:text-violet-300"
      >
        <Lock className="h-3 w-3" />
        {label}
      </span>
    );
  }
  if (step === 'approved') {
    return (
      <span
        title="Agreed final price — locked and ready for invoice"
        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
      >
        <Lock className="h-3 w-3" />
        Approved
      </span>
    );
  }
  if (step === 'line_price') {
    return (
      <span
        title="Line answered with its price — accept or counter"
        className="inline-flex shrink-0 items-center whitespace-nowrap rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-300"
      >
        Line price
      </span>
    );
  }
  if (step === 'rejected') {
    return (
      <span
        title={est.reject_reason ? `Rejected: ${est.reject_reason}` : 'Rejected — nothing billed'}
        className="inline-flex shrink-0 items-center whitespace-nowrap rounded-md border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-800 dark:border-red-800 dark:bg-red-950/50 dark:text-red-300"
      >
        Rejected
      </span>
    );
  }
  return (
    <span
      title={est.sent_at ? 'Sent to line — awaiting answer' : 'Quoted by depot — not sent yet'}
      className="inline-flex shrink-0 items-center whitespace-nowrap rounded-md border border-slate-300 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-300"
    >
      {est.sent_at ? 'Quoted · Sent' : 'Quoted'}
    </span>
  );
}

interface MrPricePanelProps {
  depotId: string;
  estimate: MrEstimateFull;
  lines: MrEstimateLineRow[];
  history: EstimatePriceHistoryRow[];
  onRefresh: () => Promise<void> | void;
  onNotice?: (message: string) => void;
  onClose?: () => void;
}

export function MrPricePanel({
  depotId,
  estimate,
  lines,
  history,
  onRefresh,
  onNotice,
  onClose,
}: MrPricePanelProps) {
  const lineShort = formatLineDisplayName(estimate.party);
  const containerNo = estimate.visit?.container?.number ?? '';
  const isoCode = estimate.visit?.container?.iso_code ?? '';

  const step = getMrPriceStep(estimate);
  const locked = isMrPriceLocked(estimate);
  const quotedPaise = getQuotedPaise(estimate);
  const finalPaise = getFinalPaise(estimate);
  const lastPricePaise = getLastNegotiationPaise(estimate, history);
  const depotAcceptTargetPaise = getDepotOfferTargetPaise(estimate);
  const hint = getMrNextActionHint(estimate, lineShort);

  const [mode, setMode] = useState<'none' | 'line' | 'counter' | 'reject'>('none');
  const [busy, setBusy] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  // Line reply form
  const [lineOutcome, setLineOutcome] = useState<'offer' | 'accepted'>('offer');
  const [lineAmount, setLineAmount] = useState('');
  const [lineContact, setLineContact] = useState(estimate.line_offer_by ?? '');
  const [lineChannel, setLineChannel] = useState<MrPriceChannel>('email');
  const [lineNote, setLineNote] = useState('');

  // Counter form
  const [counterInput, setCounterInput] = useState('');
  const [counterNote, setCounterNote] = useState('');

  // Reject form
  const [rejectContact, setRejectContact] = useState(estimate.line_offer_by ?? '');
  const [rejectChannel, setRejectChannel] = useState<MrPriceChannel>('email');
  const [rejectReason, setRejectReason] = useState('');

  const activeIdx =
    step === 'quoted' ? 0 : step === 'line_price' ? 1 : step === 'approved' ? 2 : step === 'invoiced' ? 3 : -1;

  function resetForm() {
    setMode('none');
    setFormError(null);
    setLineAmount('');
    setLineNote('');
    setCounterInput('');
    setCounterNote('');
    setRejectReason('');
  }

  async function dispatch(
    key: string,
    type: string,
    payload: Record<string, unknown>,
    successMsg: string
  ) {
    if (busy) return;
    setFormError(null);
    setBusy(key);
    try {
      const cmdId = await syncSend(type, payload, { depotId });
      void drain();
      const res = await waitForOutboxResult(cmdId);
      if (res?.state === 'rejected' || res?.state === 'needs_attention') {
        const rawErr = res.last_error ?? 'Server refused this action.';
        const errCode = res.result?.code ?? '';
        if (errCode === 'PRICE_LOCKED' || /PRICE_LOCKED/i.test(rawErr)) {
          setFormError('This price is already approved and locked');
          await onRefresh();
        } else {
          setFormError(rawErr);
        }
        return;
      }
      resetForm();
      onNotice?.(res?.state === 'applied' ? successMsg : `${successMsg} (queued offline)`);
      await onRefresh();
    } finally {
      setBusy(null);
    }
  }

  async function handleSend() {
    await dispatch(
      'send',
      'estimate.send',
      { estimate_id: estimate.id },
      `Quoted ${formatRupeesWhole(quotedPaise)} sent to ${lineShort}.`
    );
  }

  async function handleLineAgreedDirectly() {
    const agreedAmt = getDepotOfferTargetPaise(estimate);
    await dispatch(
      'accept',
      'estimate.line_reply',
      {
        estimate_id: estimate.id,
        outcome: 'accepted',
        contact_name: lineShort,
        channel: 'phone',
        note: 'Line agreed to quoted price',
      },
      `${lineShort} agreed to ${formatRupeesWhole(agreedAmt)} — final price locked.`
    );
  }

  async function handleAcceptLineOffer() {
    if (!estimate.line_offer_paise) return;
    await dispatch(
      'accept',
      'estimate.accept',
      { estimate_id: estimate.id, side: 'line' },
      `Accepted line price ${formatRupeesWhole(estimate.line_offer_paise)} — final price locked.`
    );
  }

  async function handleSubmitLineForm(e: FormEvent) {
    e.preventDefault();
    const amountPaise = lineOutcome === 'offer' ? parseRupeesInputToPaise(lineAmount) : undefined;
    const check = validateLineReplyInput(estimate, {
      outcome: lineOutcome,
      amountPaise: amountPaise ?? undefined,
      contactName: lineContact,
      channel: lineChannel,
    });
    if (!check.ok) {
      setFormError(check.error ?? 'Invalid input.');
      return;
    }
    if (lineOutcome === 'accepted') {
      await dispatch(
        'line-reply',
        'estimate.line_reply',
        {
          estimate_id: estimate.id,
          outcome: 'accepted',
          contact_name: lineContact.trim(),
          channel: lineChannel,
          ...(lineNote.trim() ? { note: lineNote.trim() } : {}),
        },
        `${lineShort} accepted ${formatRupeesWhole(depotAcceptTargetPaise)} — final price locked.`
      );
    } else {
      await dispatch(
        'line-reply',
        'estimate.line_reply',
        {
          estimate_id: estimate.id,
          outcome: 'offer',
          amount_paise: amountPaise,
          contact_name: lineContact.trim(),
          channel: lineChannel,
          ...(lineNote.trim() ? { note: lineNote.trim() } : {}),
        },
        `Saved ${lineShort}'s price of ${formatRupeesWhole(amountPaise!)}.`
      );
    }
  }

  async function handleSubmitCounter(e: FormEvent) {
    e.preventDefault();
    const amountPaise = parseRupeesInputToPaise(counterInput);
    const check = validateCounterPricePaise(estimate, amountPaise ?? 0, history);
    if (!check.ok) {
      setFormError(check.error ?? 'Invalid counter price.');
      return;
    }
    await dispatch(
      'counter',
      'estimate.counter',
      {
        estimate_id: estimate.id,
        amount_paise: amountPaise,
        ...(counterNote.trim() ? { note: counterNote.trim() } : {}),
      },
      `Counter price ${formatRupeesWhole(amountPaise!)} recorded.`
    );
  }

  async function handleSubmitReject(e: FormEvent) {
    e.preventDefault();
    const check = validateRejectReason(estimate, rejectReason);
    if (!check.ok) {
      setFormError(check.error ?? 'Rejection reason is required.');
      return;
    }
    await dispatch(
      'reject',
      'estimate.reject',
      {
        estimate_id: estimate.id,
        reason: rejectReason.trim(),
        contact_name: rejectContact.trim() || undefined,
        channel: rejectChannel,
      },
      'Estimate marked as Rejected.'
    );
  }

  const sortedHistory = history
    .slice()
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  return (
    <div
      data-testid="mr-price-panel"
      className="space-y-4 rounded-xl border border-[#E2DBD0] bg-white p-4 text-xs shadow-sm dark:border-slate-800 dark:bg-slate-900"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono-code text-base font-bold text-[#0A1628] dark:text-white">
              {estimate.number}
            </span>
            {containerNo && (
              <span className="font-mono-code text-xs text-slate-500">
                {formatContainerNo(containerNo)}
              </span>
            )}
            <span className="text-slate-400">·</span>
            <span className="font-semibold text-slate-700 dark:text-slate-200">{lineShort}</span>
            <MrStepChip est={estimate} />
          </div>
          <p className="text-[11px] text-slate-500">
            {isoCode ? `ISO ${isoCode} · ` : ''}
            {lines.length} repair item{lines.length === 1 ? '' : 's'}
            {estimate.invoice_no ? ` · Invoice ${estimate.invoice_no}` : ''}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <a
            href={`/api/docs/estimate/${encodeURIComponent(estimate.id)}`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-lg border border-[#E2DBD0] bg-white px-2.5 py-1.5 text-xs font-medium hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-800"
          >
            <FileText className="h-3.5 w-3.5" /> Estimate PDF
          </a>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close estimate panel"
              className="rounded-lg border border-slate-200 p-1.5 hover:bg-slate-100 dark:border-slate-700 dark:hover:bg-slate-800"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* 4-Step Progress Bar */}
      <div className="space-y-2">
        {step === 'rejected' ? (
          <div className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 p-2.5 font-medium text-red-800 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">
            <Ban className="h-4 w-4 shrink-0" />
            <span>Rejected — {estimate.reject_reason || 'Line declined the repair'}. Nothing is billed.</span>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" aria-label="M&R price steps">
            {MR_PRICE_STEPS.map((s, idx) => {
              const isDone = idx < activeIdx;
              const isCurrent = idx === activeIdx;
              const cls = isCurrent
                ? s.key === 'quoted'
                  ? 'border-slate-500 bg-slate-100 text-slate-900 dark:bg-slate-800 dark:text-white'
                  : s.key === 'line_price'
                    ? 'border-amber-400 bg-amber-50 text-amber-900 dark:bg-amber-950/50 dark:text-amber-200'
                    : s.key === 'approved'
                      ? 'border-emerald-500 bg-emerald-50 text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200'
                      : 'border-violet-500 bg-violet-50 text-violet-900 dark:bg-violet-950/50 dark:text-violet-200'
                : isDone
                  ? 'border-emerald-200 bg-emerald-50/40 text-emerald-800 dark:border-emerald-900 dark:text-emerald-300'
                  : 'border-slate-200 bg-slate-50/50 text-slate-400 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-500';
              return (
                <div
                  key={s.key}
                  className={`flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs font-semibold ${cls}`}
                >
                  <span
                    className={`font-mono-code flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[11px] ${
                      isDone
                        ? 'bg-emerald-600 text-white'
                        : isCurrent
                          ? s.key === 'invoiced'
                            ? 'bg-violet-600 text-white'
                            : s.key === 'approved'
                              ? 'bg-emerald-600 text-white'
                              : s.key === 'line_price'
                                ? 'bg-amber-500 text-white'
                                : 'bg-slate-700 text-white'
                          : 'bg-slate-200 text-slate-500 dark:bg-slate-700 dark:text-slate-400'
                    }`}
                  >
                    {isDone ? <Check className="h-3 w-3" /> : s.num}
                  </span>
                  <span className="flex items-center gap-1 truncate">
                    {s.key === 'approved' && isCurrent && <Lock className="h-3 w-3 shrink-0" />}
                    {s.label}
                  </span>
                </div>
              );
            })}
          </div>
        )}
        {step !== 'rejected' && (
          <p className="text-[12px] font-medium text-slate-700 dark:text-slate-300" data-testid="mr-next-hint">
            {hint}
          </p>
        )}
        {(estimate.final_typed_by ||
          estimate.approval_ref?.toUpperCase() === 'AUTO_LIMIT' ||
          estimate.approval_ref?.toLowerCase().startsWith('final price typed by')) && (
          <p className="text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
            {formatApprovalRefLabel(estimate.approval_ref, estimate.final_typed_by)}
          </p>
        )}
      </div>

      {/* Price Box */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E2DBD0] bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/60">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[13px]">
          <div className="inline-flex items-baseline gap-1.5">
            <span className="text-slate-500">Quoted</span>
            <span className="font-mono-code font-semibold text-slate-900 dark:text-white">
              {formatRupeesWhole(quotedPaise)}
            </span>
          </div>
          <span className="text-slate-300 dark:text-slate-600">·</span>
          <div className="inline-flex items-baseline gap-1.5">
            <span className="text-slate-500">Line&apos;s price</span>
            <span className="font-mono-code font-semibold text-amber-800 dark:text-amber-300">
              {typeof estimate.line_offer_paise === 'number'
                ? formatRupeesWhole(estimate.line_offer_paise)
                : '—'}
            </span>
          </div>
          <span className="text-slate-300 dark:text-slate-600">·</span>
          <div className="inline-flex items-baseline gap-1.5">
            <span className="text-slate-500">Our counter</span>
            <span className="font-mono-code font-semibold text-slate-900 dark:text-white">
              {typeof estimate.counter_paise === 'number'
                ? formatRupeesWhole(estimate.counter_paise)
                : '—'}
            </span>
          </div>
          <span className="text-slate-300 dark:text-slate-600">·</span>
          <div className="inline-flex items-center gap-1">
            <span className="font-bold text-slate-700 dark:text-slate-200">FINAL</span>
            <span
              data-testid="mr-final-price"
              className={`font-mono-code font-bold ${
                finalPaise !== null ? 'text-emerald-700 dark:text-emerald-300' : 'text-slate-400'
              }`}
            >
              {finalPaise !== null ? formatRupeesWhole(finalPaise) : '—'}
            </span>
            {locked && (
              <Lock className="h-3.5 w-3.5 text-emerald-700 dark:text-emerald-300" aria-label="Price locked" />
            )}
          </div>
        </div>
        <span className="text-[11px] text-slate-500">GST is added on the invoice</span>
      </div>

      {/* Locked Badge (shown whenever price_locked = true or step is approved/invoiced) */}
      {locked && (
        <div
          data-testid="mr-locked-badge"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200"
        >
          <div className="inline-flex items-center gap-1.5 font-semibold">
            <Lock className="h-3.5 w-3.5 shrink-0 text-emerald-700 dark:text-emerald-300" />
            <span>
              Final price locked: {finalPaise !== null ? formatRupeesWhole(finalPaise) : '—'}
            </span>
          </div>
          <span className="text-[11px] text-emerald-800/90 dark:text-emerald-300/90">
            {estimate.approver_name
              ? `Approved by ${
                  estimate.approver_name.toUpperCase() === 'AUTO_LIMIT'
                    ? 'Auto-Approve Limit'
                    : estimate.approver_name
                }`
              : 'Approved'}
            {estimate.decided_at ? ` · ${formatIstDateTime(estimate.decided_at)} IST` : ''}
          </span>
        </div>
      )}

      {/* Error / refusal banner stays visible even after refresh switches to locked state */}
      {formError && (
        <div
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 p-2 text-xs font-medium text-red-700 dark:border-red-800 dark:bg-red-950/40 dark:text-red-300"
        >
          {formError}
        </div>
      )}

      {/* Actions */}
      {!locked && step !== 'rejected' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {step === 'quoted' && estimate.status === 'draft' && (
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void handleSend()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
              >
                {busy === 'send' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                Send to line
              </button>
            )}
            {step === 'quoted' && (
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void handleLineAgreedDirectly()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#E88B2A] px-3 py-1.5 text-xs font-semibold text-[#0A1628] hover:opacity-95 disabled:opacity-50"
              >
                {busy === 'accept' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                Line agreed
              </button>
            )}
            {step === 'line_price' && typeof estimate.line_offer_paise === 'number' && (
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void handleAcceptLineOffer()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#E88B2A] px-3 py-1.5 text-xs font-semibold text-[#0A1628] hover:opacity-95 disabled:opacity-50"
              >
                {busy === 'accept' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                Line agreed ({formatRupeesWhole(estimate.line_offer_paise)})
              </button>
            )}
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => {
                setMode(mode === 'line' ? 'none' : 'line');
                setFormError(null);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium hover:bg-slate-50 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800"
            >
              <MessageSquare className="h-3.5 w-3.5" /> Line gave another price
            </button>
            {step === 'line_price' && (
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => {
                  setMode(mode === 'counter' ? 'none' : 'counter');
                  setFormError(null);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium hover:bg-slate-50 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800"
              >
                <ArrowLeftRight className="h-3.5 w-3.5" /> Counter
              </button>
            )}
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => {
                setMode(mode === 'reject' ? 'none' : 'reject');
                setFormError(null);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-red-800 dark:bg-slate-900 dark:text-red-300"
            >
              <Ban className="h-3.5 w-3.5" /> Line refused
            </button>
          </div>

          {mode === 'line' && (
            <form
              onSubmit={handleSubmitLineForm}
              className="space-y-2.5 rounded-lg border border-amber-300 bg-amber-50/40 p-3 dark:border-amber-700 dark:bg-amber-950/20"
            >
              <div className="font-semibold text-slate-800 dark:text-slate-100">
                Record {lineShort}&apos;s answer
              </div>
              <div className="flex flex-wrap gap-3">
                <label className="inline-flex cursor-pointer items-center gap-1.5">
                  <input
                    type="radio"
                    name="lineOutcome"
                    checked={lineOutcome === 'offer'}
                    onChange={() => setLineOutcome('offer')}
                    className="accent-[#E88B2A]"
                  />
                  <span>Offered its own price</span>
                </label>
                <label className="inline-flex cursor-pointer items-center gap-1.5">
                  <input
                    type="radio"
                    name="lineOutcome"
                    checked={lineOutcome === 'accepted'}
                    onChange={() => setLineOutcome('accepted')}
                    className="accent-[#E88B2A]"
                  />
                  <span>Line accepted ({formatRupeesWhole(depotAcceptTargetPaise)})</span>
                </label>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                {lineOutcome === 'offer' && (
                  <div>
                    <label className="mb-0.5 block text-[11px] text-slate-500">
                      Line&apos;s price (₹, excl. GST)
                    </label>
                    <input
                      type="number"
                      min={1}
                      step="0.01"
                      required
                      value={lineAmount}
                      onChange={(e) => setLineAmount(e.target.value)}
                      placeholder="e.g. 12060"
                      className="font-mono-code w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-900"
                    />
                  </div>
                )}
                <div>
                  <label className="mb-0.5 block text-[11px] text-slate-500">Person&apos;s name</label>
                  <input
                    type="text"
                    required
                    value={lineContact}
                    onChange={(e) => setLineContact(e.target.value)}
                    placeholder="e.g. Ravi Menon"
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
                <div>
                  <label className="mb-0.5 block text-[11px] text-slate-500">Channel</label>
                  <select
                    value={lineChannel}
                    onChange={(e) => setLineChannel(e.target.value as MrPriceChannel)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-900"
                  >
                    {MR_PRICE_CHANNELS.map((ch) => (
                      <option key={ch} value={ch}>
                        {ch}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-0.5 block text-[11px] text-slate-500">Note (optional)</label>
                  <input
                    type="text"
                    value={lineNote}
                    onChange={(e) => setLineNote(e.target.value)}
                    placeholder="Email / ref note"
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={resetForm}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 dark:border-slate-700 dark:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy !== null}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#E88B2A] px-3.5 py-1.5 font-semibold text-[#0A1628] disabled:opacity-50"
                >
                  {busy === 'line-reply' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {lineOutcome === 'accepted' ? 'Confirm Line Accepted' : "Save Line's Price"}
                </button>
              </div>
            </form>
          )}

          {mode === 'counter' && (
            <form
              onSubmit={handleSubmitCounter}
              className="space-y-2.5 rounded-lg border border-slate-300 bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/50"
            >
              <div className="font-semibold text-slate-800 dark:text-slate-100">
                Depot counter price (last price:{' '}
                <span className="font-mono-code">{formatRupeesWhole(lastPricePaise)}</span>)
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <div>
                  <label className="mb-0.5 block text-[11px] text-slate-500">
                    Counter total (₹, excl. GST)
                  </label>
                  <input
                    type="number"
                    min={1}
                    step="0.01"
                    required
                    value={counterInput}
                    onChange={(e) => setCounterInput(e.target.value)}
                    placeholder="e.g. 12260"
                    className="font-mono-code w-44 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
                <div className="min-w-[180px] flex-1">
                  <label className="mb-0.5 block text-[11px] text-slate-500">Note (optional)</label>
                  <input
                    type="text"
                    value={counterNote}
                    onChange={(e) => setCounterNote(e.target.value)}
                    placeholder="Remark"
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy !== null}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#E88B2A] px-3.5 py-1.5 font-semibold text-[#0A1628] disabled:opacity-50"
                >
                  {busy === 'counter' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Send Counter
                </button>
                <button
                  type="button"
                  onClick={resetForm}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 dark:border-slate-700 dark:bg-slate-800"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {mode === 'reject' && (
            <form
              onSubmit={handleSubmitReject}
              className="space-y-2.5 rounded-lg border border-red-200 bg-red-50/40 p-3 dark:border-red-800 dark:bg-red-950/20"
            >
              <div className="font-semibold text-red-800 dark:text-red-200">
                Mark repair estimate as Rejected
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                <div>
                  <label className="mb-0.5 block text-[11px] text-slate-500">Contact name</label>
                  <input
                    type="text"
                    value={rejectContact}
                    onChange={(e) => setRejectContact(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
                <div>
                  <label className="mb-0.5 block text-[11px] text-slate-500">Channel</label>
                  <select
                    value={rejectChannel}
                    onChange={(e) => setRejectChannel(e.target.value as MrPriceChannel)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-900"
                  >
                    {MR_PRICE_CHANNELS.map((ch) => (
                      <option key={ch} value={ch}>
                        {ch}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-0.5 block text-[11px] text-slate-500">Reason (required)</label>
                  <input
                    type="text"
                    required
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    placeholder="e.g. Owner will scrap container"
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-900"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={resetForm}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 dark:border-slate-700 dark:bg-slate-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy !== null}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3.5 py-1.5 font-semibold text-white disabled:opacity-50"
                >
                  {busy === 'reject' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Confirm Rejected
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* Read-only Price History (newest first) */}
      <div className="space-y-1.5">
        <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
          Price history (read-only)
        </div>
        <div
          data-testid="mr-price-history"
          className="divide-y divide-slate-100 rounded-lg border border-[#E2DBD0] bg-white dark:divide-slate-800 dark:border-slate-700 dark:bg-slate-900/60"
        >
          {sortedHistory.length === 0 ? (
            <div className="px-3 py-2 text-[11px] text-slate-400">No price events recorded yet.</div>
          ) : (
            sortedHistory.map((h) => (
              <div
                key={h.id}
                className="flex flex-wrap items-center gap-x-1.5 px-3 py-1.5 text-[12px] text-slate-700 dark:text-slate-200"
              >
                <span className="font-mono-code text-slate-500">{formatIstDateTime(h.created_at)}</span>
                <span className="text-slate-400">·</span>
                <span className="font-medium">{h.actor_name}</span>
                <span className="text-slate-400">·</span>
                <span
                  className={
                    h.action === 'accepted'
                      ? 'font-semibold text-emerald-700 dark:text-emerald-300'
                      : h.action === 'rejected'
                        ? 'font-semibold text-red-700 dark:text-red-300'
                        : h.action === 'invoiced'
                          ? 'font-semibold text-violet-700 dark:text-violet-300'
                          : h.action === 'line_offer'
                            ? 'font-semibold text-amber-800 dark:text-amber-300'
                            : h.action === 'invoice_cancelled'
                              ? 'font-semibold text-amber-700 dark:text-amber-300'
                              : ''
                  }
                >
                  {formatMrHistoryActionLabel(h.action)}
                  {typeof h.amount_paise === 'number' ? ` ${formatRupeesWhole(h.amount_paise)}` : ''}
                </span>
                {h.channel && (
                  <>
                    <span className="text-slate-400">·</span>
                    <span className="text-slate-500">{h.channel}</span>
                  </>
                )}
                {h.note && (
                  <>
                    <span className="text-slate-400">·</span>
                    <span className="text-slate-500">{h.note}</span>
                  </>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {/* Repair items breakdown */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Repair items (tariff breakdown)
          </span>
          {locked && (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
              <Lock className="h-3 w-3" /> Final price locked
            </span>
          )}
        </div>
        <div className="overflow-x-auto rounded-lg border border-[#E2DBD0] dark:border-slate-700">
          <table className="w-full text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-500 dark:border-slate-700 dark:bg-slate-800">
              <tr>
                <th className="p-2 text-left">Location / Component</th>
                <th className="p-2 text-left">Damage &amp; Repair</th>
                <th className="p-2 text-right">Labour</th>
                <th className="p-2 text-right">Material</th>
                <th className="p-2 text-right">Item Total</th>
                <th className="p-2 text-left">Payer</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {lines.length === 0 ? (
                <tr>
                  <td colSpan={6} className="p-3 text-center text-slate-400">
                    No repair line items recorded.
                  </td>
                </tr>
              ) : (
                lines.map((it) => (
                  <tr key={it.id}>
                    <td className="p-2">
                      <div className="font-mono-code font-medium text-slate-800 dark:text-slate-100">
                        {it.location_code || '—'}
                      </div>
                      {it.component && <div className="text-[11px] text-slate-500">{it.component}</div>}
                    </td>
                    <td className="p-2">
                      {[formatDamageCodeLabel(it.damage_code), formatRepairMethodLabel(it.method_code)]
                        .filter((v) => v !== '—')
                        .join(' · ') || '—'}
                    </td>
                    <td className="font-mono-code p-2 text-right tabular-nums">
                      {formatInrFromPaise(it.labour_paise)}
                    </td>
                    <td className="font-mono-code p-2 text-right tabular-nums">
                      {formatInrFromPaise(it.material_paise)}
                    </td>
                    <td className="font-mono-code p-2 text-right font-semibold tabular-nums">
                      {formatInrFromPaise(it.line_total_paise)}
                    </td>
                    <td className="p-2 uppercase">{it.payer}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
