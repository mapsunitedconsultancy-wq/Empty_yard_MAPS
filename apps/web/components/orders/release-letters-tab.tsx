'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Copy,
  Download,
  Eye,
  FilePlus2,
  Pencil,
  Printer,
  Search,
  X,
  XCircle,
} from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import {
  useEmptyInCandidates,
  useReleaseLetters,
  type ReleaseLetterRow,
} from '@/lib/data';
import { formatLineDisplayName } from '@/lib/domain/lines';
import {
  buildReleaseLetterFilename,
  cleanOptionalText,
  formatBoxesTableSummary,
  formatIstDdMmYyyy,
  isBoxWaitingAtGate,
  normalizeReleaseLetterSettings,
} from '@/lib/domain/release-letter';
import { sendAndWaitForCommand } from '@/lib/sync';
import { ReleaseLetterBuilder } from './release-letter-builder';
import { ReleaseLetterDocumentPreview } from './release-letter-document-preview';

function statusBadge(status: ReleaseLetterRow['status'], outCnt: number, totalCnt: number) {
  switch (status) {
    case 'draft':
      return {
        label: 'Draft',
        cls: 'border-slate-300 bg-slate-100 text-slate-700',
      };
    case 'issued':
      return {
        label: 'Issued',
        cls: 'border-sky-200 bg-sky-50 text-sky-800',
      };
    case 'partly_out':
      return {
        label: `${outCnt} / ${totalCnt} out`,
        cls: 'border-amber-300 bg-amber-50 text-amber-900',
      };
    case 'completed':
      return {
        label: 'Completed',
        cls: 'border-emerald-200 bg-emerald-50 text-emerald-800',
      };
    case 'cancelled':
      return {
        label: 'Cancelled',
        cls: 'border-red-200 bg-red-50 text-red-700',
      };
  }
}

export function ReleaseLettersTab({
  depotId,
  initialNew = false,
  initialContainers = [],
  initialLetterId = null,
}: {
  depotId: string | null;
  initialNew?: boolean;
  initialContainers?: string[];
  initialLetterId?: string | null;
}) {
  const queryClient = useQueryClient();
  const lettersQuery = useReleaseLetters(depotId);
  const candidatesQuery = useEmptyInCandidates(depotId);

  const [builderOpen, setBuilderOpen] = useState(initialNew);
  const [editingDraft, setEditingDraft] = useState<ReleaseLetterRow | null>(null);
  const [prefillNos, setPrefillNos] = useState<string[]>(initialContainers);
  const [previewLetter, setPreviewLetter] = useState<ReleaseLetterRow | null>(null);
  const [cancelTarget, setCancelTarget] = useState<ReleaseLetterRow | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [actionBusy, setActionBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [lineFilter, setLineFilter] = useState('');

  // Auto-open preview when navigated with ?letter=<id>
  useEffect(() => {
    if (!initialLetterId || !lettersQuery.data?.letters?.length) return;
    const found = lettersQuery.data.letters.find(
      (l) => l.id === initialLetterId || l.number === initialLetterId
    );
    if (found) setPreviewLetter(found);
  }, [initialLetterId, lettersQuery.data?.letters]);

  useEffect(() => {
    if (initialNew) {
      setPrefillNos(initialContainers);
      setEditingDraft(null);
      setBuilderOpen(true);
    }
  }, [initialNew, initialContainers]);

  const letters = useMemo(() => lettersQuery.data?.letters ?? [], [lettersQuery.data?.letters]);
  const depot = lettersQuery.data?.depot ?? null;
  const parties = useMemo(() => lettersQuery.data?.parties ?? [], [lettersQuery.data?.parties]);
  const settings = useMemo(
    () => normalizeReleaseLetterSettings(depot?.rawSettings?.release_letter),
    [depot?.rawSettings?.release_letter]
  );

  const lineOptions = useMemo(() => parties.filter((p) => p.kind === 'line'), [parties]);

  const filtered = useMemo(() => {
    const q = search.trim().toUpperCase();
    return letters.filter((rl) => {
      if (statusFilter && rl.status !== statusFilter) return false;
      if (lineFilter && rl.line_id !== lineFilter) return false;
      if (q) {
        const boxes = rl.lines.map((l) => l.container?.number ?? '').join(' ');
        const hay = `${rl.number ?? 'DRAFT'} ${rl.to_name} ${rl.release_to_name} ${rl.line?.name ?? ''} ${boxes}`.toUpperCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [letters, search, statusFilter, lineFilter]);

  const kpis = useMemo(() => {
    let issued = 0;
    let partly = 0;
    let completed = 0;
    let drafts = 0;
    for (const l of letters) {
      if (l.status === 'issued') issued += 1;
      else if (l.status === 'partly_out') partly += 1;
      else if (l.status === 'completed') completed += 1;
      else if (l.status === 'draft') drafts += 1;
    }
    return { issued, partly, completed, drafts };
  }, [letters]);

  if (lettersQuery.isLoading || candidatesQuery.isLoading) {
    return <PageSkeleton title="Release Letters" />;
  }

  if (lettersQuery.error || !depot || !depotId) {
    const errRaw =
      lettersQuery.error && typeof lettersQuery.error === 'object'
        ? JSON.stringify(lettersQuery.error)
        : String(lettersQuery.error ?? '');
    const isMissingMigration =
      /release_letters|42P01|PGRST205|schema cache/i.test(errRaw);
    return (
      <ErrorBanner
        message={
          isMissingMigration
            ? 'Release Letters table is not in Supabase yet. Run supabase/migrations/20261226231500_p4_release_letters.sql in the Supabase Dashboard SQL Editor, then click Retry.'
            : 'Unable to load release letters.'
        }
        onRetry={() => void lettersQuery.refetch()}
      />
    );
  }

  async function handleConfirmCancel() {
    if (!cancelTarget || !depotId) return;
    if (!cancelReason.trim()) {
      setErrMsg('Please enter a reason to cancel this release letter.');
      return;
    }
    setActionBusy(true);
    setErrMsg(null);
    try {
      const res = await sendAndWaitForCommand(
        'letter.cancel',
        { letter_id: cancelTarget.id, reason: cancelReason.trim() },
        { depotId }
      );
      if (res.result?.status === 'rejected') {
        setErrMsg(`${res.result.code ?? 'REJECTED'}: ${res.result.message ?? 'Cancel failed.'}`);
        return;
      }
      setCancelTarget(null);
      setCancelReason('');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['release-letters', depotId] }),
        queryClient.invalidateQueries({ queryKey: ['empty-in-candidates', depotId] }),
        queryClient.invalidateQueries({ queryKey: ['release-orders', depotId] }),
      ]);
      setNote('Release letter cancelled. Boxes not yet gated out have been freed.');
    } finally {
      setActionBusy(false);
    }
  }

  async function handleCopyLetter(rl: ReleaseLetterRow) {
    if (!depotId) return;
    setActionBusy(true);
    setErrMsg(null);
    try {
      const res = await sendAndWaitForCommand(
        'letter.copy',
        {
          source_letter_id: rl.id,
          cancel_original: rl.status === 'issued' || rl.status === 'partly_out',
          reason: `Copied & revised from ${rl.number ?? 'draft'}`,
        },
        { depotId }
      );
      if (res.result?.status === 'rejected') {
        setErrMsg(`${res.result.code ?? 'REJECTED'}: ${res.result.message ?? 'Copy failed.'}`);
        return;
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['release-letters', depotId] }),
        queryClient.invalidateQueries({ queryKey: ['empty-in-candidates', depotId] }),
      ]);
      setNote(
        `Created revised draft${rl.number ? ` (cancelled ${rl.number} and copied remaining Empty In boxes)` : ''}.`
      );
      const refreshed = await lettersQuery.refetch();
      const newId = typeof res.result?.new_letter_id === 'string' ? res.result.new_letter_id : null;
      const newDraft = refreshed.data?.letters?.find((x) => x.id === newId) ?? null;
      if (newDraft) {
        setEditingDraft(newDraft);
        setPrefillNos([]);
        setBuilderOpen(true);
      }
    } finally {
      setActionBusy(false);
    }
  }

  if (builderOpen) {
    return (
      <ReleaseLetterBuilder
        depotId={depotId}
        depot={depot}
        settings={settings}
        parties={parties}
        candidates={candidatesQuery.data ?? []}
        initialDraft={editingDraft}
        initialContainerNos={prefillNos}
        onClose={() => {
          setBuilderOpen(false);
          setEditingDraft(null);
          setPrefillNos([]);
          void lettersQuery.refetch();
        }}
        onIssuedOrSaved={(_, issuedNo) => {
          if (issuedNo) {
            setNote(`Release Letter ${issuedNo} issued.`);
          }
          void lettersQuery.refetch();
        }}
      />
    );
  }

  return (
    <div className="space-y-4">
      {note && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs text-emerald-800">
          {note}
        </div>
      )}
      {errMsg && <ErrorBanner message={errMsg} />}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Issued / Active</div>
          <div className="font-mono-code mt-1 text-2xl font-bold text-[#0A1628] dark:text-white">
            {kpis.issued}
          </div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Partly Out</div>
          <div className="font-mono-code mt-1 text-2xl font-bold text-amber-700">{kpis.partly}</div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Completed</div>
          <div className="font-mono-code mt-1 text-2xl font-bold text-emerald-700">
            {kpis.completed}
          </div>
        </div>
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-3.5 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-[11px] font-medium text-slate-500">Drafts</div>
          <div className="font-mono-code mt-1 text-2xl font-bold text-slate-600">{kpis.drafts}</div>
        </div>
      </div>

      {/* Filters & New Button */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#E2DBD0] bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
        <div className="flex min-w-[200px] flex-1 items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 dark:border-slate-700 dark:bg-slate-800">
          <Search className="h-3.5 w-3.5 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Letter no, party, shipping line, container no…"
            className="w-full bg-transparent text-xs outline-none"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
        >
          <option value="">All Statuses</option>
          <option value="draft">Draft</option>
          <option value="issued">Issued</option>
          <option value="partly_out">Partly out</option>
          <option value="completed">Completed</option>
          <option value="cancelled">Cancelled</option>
        </select>
        <select
          value={lineFilter}
          onChange={(e) => setLineFilter(e.target.value)}
          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800"
        >
          <option value="">All Lines</option>
          {lineOptions.map((l) => (
            <option key={l.id} value={l.id}>
              {formatLineDisplayName(l)}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => {
            setEditingDraft(null);
            setPrefillNos([]);
            setBuilderOpen(true);
          }}
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#E88B2A] px-3.5 text-xs font-semibold text-[#0A1628]"
        >
          <FilePlus2 className="h-3.5 w-3.5" /> New Release Letter
        </button>
      </div>

      {/* Letters Table */}
      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        {filtered.length === 0 ? (
          <EmptyTableState
            title="No release letters yet"
            description="Create a release letter to generate an official A4 authorization PDF for empty containers in the yard."
            actionLabel="New Release Letter"
            onAction={() => {
              setEditingDraft(null);
              setPrefillNos([]);
              setBuilderOpen(true);
            }}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2 font-semibold">Letter No.</th>
                  <th className="px-3 py-2 font-semibold">Date (IST)</th>
                  <th className="px-3 py-2 font-semibold">To</th>
                  <th className="px-3 py-2 font-semibold">Release To</th>
                  <th className="px-3 py-2 font-semibold">Line</th>
                  <th className="px-3 py-2 font-semibold">Boxes</th>
                  <th className="px-3 py-2 font-semibold">Gated Out</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filtered.map((rl) => {
                  const total = rl.lines.length;
                  const outCnt = rl.lines.filter((l) => Boolean(l.visit?.out_at)).length;
                  const pct = total > 0 ? Math.round((outCnt / total) * 100) : 0;
                  const badge = statusBadge(rl.status, outCnt, total);
                  const filename = buildReleaseLetterFilename(rl.number, rl.release_to_name);
                  const waitingBoxes = rl.lines.filter((l) =>
                    isBoxWaitingAtGate({
                      outAt: l.visit?.out_at ?? null,
                      status: l.visit?.status ?? '',
                      slotCode: l.slot_code_printed,
                    })
                  );
                  const hasBadWaitingBox = waitingBoxes.length > 0 && rl.status !== 'cancelled' && rl.status !== 'completed';
                  const distinctLines = new Set(
                    rl.lines
                      .map((l) => l.container?.owner_party_id)
                      .filter((id): id is string => Boolean(id))
                  );
                  const lineLabel =
                    distinctLines.size > 1
                      ? 'Mixed'
                      : rl.letterhead_kind === 'line'
                        ? formatLineDisplayName(rl.line)
                        : rl.line
                          ? formatLineDisplayName(rl.line)
                          : 'Company';

                  return (
                    <tr key={rl.id} className="hover:bg-amber-50/30 dark:hover:bg-slate-800/40">
                      <td className="px-3 py-2">
                        <div className="font-mono-code font-bold text-[#0A1628] dark:text-white">
                          {rl.number ?? 'DRAFT'}
                        </div>
                        {rl.release_order?.number && (
                          <div className="font-mono-code text-[10px] text-slate-500">
                            RO: {rl.release_order.number}
                          </div>
                        )}
                      </td>
                      <td className="font-mono-code whitespace-nowrap px-3 py-2 text-slate-600 dark:text-slate-300">
                        {formatIstDdMmYyyy(rl.letter_date)}
                      </td>
                      <td className="max-w-[160px] truncate px-3 py-2 text-slate-600 dark:text-slate-300">
                        {rl.to_name || '—'}
                      </td>
                      <td className="max-w-[180px] truncate px-3 py-2 font-medium">
                        {rl.release_to_name || '—'}
                      </td>
                      <td className="px-3 py-2">{lineLabel}</td>
                      <td className="font-mono-code whitespace-nowrap px-3 py-2">
                        {formatBoxesTableSummary(rl.lines.map((l) => l.type_code_printed))}
                      </td>
                      <td className="px-3 py-2">
                        <div className="font-mono-code text-[11px]">
                          {outCnt} / {total}
                        </div>
                        <div className="mt-1 h-1.5 w-20 overflow-hidden rounded-full bg-slate-100">
                          <div className="h-full bg-[#2C7A72]" style={{ width: `${pct}%` }} />
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap items-center gap-1">
                          <span
                            className={`inline-flex items-center whitespace-nowrap rounded-md border px-2 py-0.5 text-[11px] font-semibold ${badge.cls}`}
                          >
                            {badge.label}
                          </span>
                          {hasBadWaitingBox && (
                            <span
                              title={`${waitingBoxes.length} box(es) on this letter are still waiting at Gate In`}
                              className="inline-flex items-center whitespace-nowrap rounded-md border border-red-300 bg-red-50 px-1.5 py-0.5 text-[10px] font-bold text-red-700"
                            >
                              Check boxes
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => setPreviewLetter(rl)}
                            className="rounded border border-[#E2DBD0] p-1.5 hover:border-[#E88B2A] dark:border-slate-700"
                            title="Preview"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                          <a
                            href={`/api/docs/release-letter/${encodeURIComponent(rl.id)}`}
                            target="_blank"
                            rel="noreferrer"
                            className="rounded border border-[#E2DBD0] p-1.5 hover:border-[#E88B2A] dark:border-slate-700"
                            title="Print Official PDF"
                          >
                            <Printer className="h-3.5 w-3.5" />
                          </a>
                          <a
                            href={`/api/docs/release-letter/${encodeURIComponent(rl.id)}?download=1`}
                            download={filename}
                            className="rounded border border-[#E2DBD0] p-1.5 hover:border-[#E88B2A] dark:border-slate-700"
                            title="Download PDF"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </a>
                          {rl.status === 'draft' && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingDraft(rl);
                                setPrefillNos([]);
                                setBuilderOpen(true);
                              }}
                              className="rounded border border-[#E2DBD0] p-1.5 hover:border-[#E88B2A] dark:border-slate-700"
                              title="Edit draft"
                            >
                              <Pencil className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {(rl.status === 'issued' || rl.status === 'partly_out') && (
                            <>
                              <button
                                type="button"
                                disabled={actionBusy}
                                onClick={() => void handleCopyLetter(rl)}
                                className="rounded border border-[#E2DBD0] p-1.5 hover:border-[#E88B2A] dark:border-slate-700"
                                title="Copy & revise (cancels original)"
                              >
                                <Copy className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setCancelTarget(rl);
                                  setCancelReason('');
                                }}
                                className="rounded border border-red-200 p-1.5 text-red-600 hover:bg-red-50"
                                title="Cancel letter"
                              >
                                <XCircle className="h-3.5 w-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Preview Modal */}
      {previewLetter && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-slate-900">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2DBD0] px-5 py-3 dark:border-slate-800">
              <div>
                <h3 className="font-mono-code text-sm font-bold">
                  {previewLetter.number ?? 'DRAFT'} · {previewLetter.release_to_name}
                </h3>
                {previewLetter.cancel_reason && (
                  <p className="text-[11px] text-red-600">
                    Cancelled: {previewLetter.cancel_reason}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={`/api/docs/release-letter/${encodeURIComponent(previewLetter.id)}`}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#0A1628] px-3 text-xs font-semibold text-white"
                >
                  <Printer className="h-3.5 w-3.5" /> Print PDF
                </a>
                <a
                  href={`/api/docs/release-letter/${encodeURIComponent(previewLetter.id)}?download=1`}
                  download={buildReleaseLetterFilename(
                    previewLetter.number,
                    previewLetter.release_to_name
                  )}
                  className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#E88B2A] px-3 text-xs font-semibold text-[#0A1628]"
                >
                  <Download className="h-3.5 w-3.5" /> Download PDF
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewLetter(null)}
                  className="rounded-lg p-1.5 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto bg-[#ECE7DD]/70 p-4 dark:bg-slate-950">
              <ReleaseLetterDocumentPreview
                data={{
                  number: previewLetter.number,
                  status: previewLetter.status,
                  letterheadKind: previewLetter.letterhead_kind,
                  companyName: depot.companyName,
                  depotName: depot.name,
                  depotCode: depot.code,
                  companyAddress: depot.address,
                  companyPhone: depot.phone,
                  companyEmail: depot.email,
                  companyGstin: depot.gstin,
                  lineName: previewLetter.line?.name ?? null,
                  lineShortName: previewLetter.line?.short_name ?? null,
                  lineAddress: previewLetter.line?.address ?? null,
                  linePhone: cleanOptionalText(previewLetter.line?.contacts?.[0]?.phone) || null,
                  lineEmail: cleanOptionalText(previewLetter.line?.contacts?.[0]?.email) || null,
                  lineGstin: previewLetter.line?.gstin ?? null,
                  printRefLine: settings.printRefLine,
                  toName: previewLetter.to_name,
                  toAddress: previewLetter.to_address,
                  releaseToName: previewLetter.release_to_name,
                  letterDate: previewLetter.letter_date,
                  validTill: previewLetter.valid_till,
                  subject: previewLetter.subject,
                  body: previewLetter.body,
                  closing: previewLetter.closing,
                  signatoryName: previewLetter.signatory_name,
                  signatoryDesignation: previewLetter.signatory_designation,
                  stampDataUrl:
                    previewLetter.letterhead_kind === 'company' ? settings.stampDataUrl : null,
                  signatureDataUrl:
                    previewLetter.letterhead_kind === 'company' ? settings.signatureDataUrl : null,
                  showLocation: previewLetter.show_location,
                  lines: previewLetter.lines.map((l) => ({
                    containerNo: l.container?.number ?? '',
                    typeCode: l.type_code_printed,
                    slotCode: l.slot_code_printed,
                    depotName: l.depot_name_printed,
                  })),
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Cancel Modal (reason required) */}
      {cancelTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md space-y-3 rounded-2xl bg-white p-5 text-xs shadow-2xl dark:bg-slate-900">
            <h3 className="font-display text-base font-bold text-[#0A1628] dark:text-white">
              Cancel {cancelTarget.number ?? 'Draft'}
            </h3>
            <p className="text-slate-600 dark:text-slate-300">
              Cancelling frees only the containers that have not yet gated out. Boxes already out stay recorded as Out.
            </p>
            <textarea
              rows={3}
              required
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Reason for cancellation (required)…"
              className="w-full rounded-lg border border-[#E2DBD0] p-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            />
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="rounded-lg border border-[#E2DBD0] px-3 py-1.5 font-semibold dark:border-slate-700"
              >
                Keep Letter
              </button>
              <button
                type="button"
                disabled={actionBusy || !cancelReason.trim()}
                onClick={() => void handleConfirmCancel()}
                className="rounded-lg bg-red-600 px-3.5 py-1.5 font-semibold text-white disabled:opacity-50"
              >
                {actionBusy ? 'Cancelling…' : 'Confirm Cancel'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
