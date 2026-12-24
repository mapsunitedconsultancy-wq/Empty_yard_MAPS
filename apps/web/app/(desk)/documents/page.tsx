'use client';

import { useState, type FormEvent } from 'react';
import { Ban, ExternalLink } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { StatusChip } from '@/components/ui/status-chip';
import { useDocumentsData } from '@/lib/data';
import { formatIstDateTime } from '@/lib/domain/dates';
import { syncSend } from '@/lib/sync';

export default function DocumentsPage() {
  const { activeDepotId } = useDepotSession();
  const docsQuery = useDocumentsData(activeDepotId);

  const [typeFilter, setTypeFilter] = useState('all');
  const [voidTargetId, setVoidTargetId] = useState<string | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [note, setNote] = useState<string | null>(null);

  async function handleVoidSubmit(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !voidTargetId || !voidReason.trim()) return;
    await syncSend(
      'gatepass.void',
      { document_id: voidTargetId, reason: voidReason.trim() },
      { depotId: activeDepotId }
    );
    setVoidTargetId(null);
    setVoidReason('');
    setNote('Gate Pass void command queued with audit reason.');
  }

  if (docsQuery.isLoading) return <PageSkeleton title="Documents Register" />;
  if (docsQuery.error) {
    return <ErrorBanner message="Unable to load documents register." onRetry={() => void docsQuery.refetch()} />;
  }

  const allDocs = docsQuery.data ?? [];
  const docTypes = Array.from(new Set(allDocs.map((d) => d.doc_type))).sort();
  const rows = typeFilter === 'all' ? allDocs : allDocs.filter((d) => d.doc_type === typeFilter);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Documents Register</h1>
          <p className="text-xs text-slate-500">
            Separate Gate Passes, EIRs, Charges Statements, certificates, and voided document audit trail
          </p>
        </div>
        <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className="h-9 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-900">
          <option value="all">All document types ({allDocs.length})</option>
          {docTypes.map((t) => (
            <option key={t} value={t}>{t}</option>
          ))}
        </select>
      </div>

      {note && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
          {note}
        </div>
      )}

      {voidTargetId && (
        <form onSubmit={handleVoidSubmit} className="flex flex-wrap items-center gap-2.5 rounded-xl border border-red-300 bg-red-50 p-3 dark:border-red-900 dark:bg-red-950/30">
          <span className="text-xs font-semibold text-red-900 dark:text-red-200">Void Gate Pass Reason:</span>
          <input required value={voidReason} onChange={(e) => setVoidReason(e.target.value)} placeholder="Required reason" className="h-9 min-w-[220px] flex-1 rounded-lg border border-red-300 bg-white px-2.5 text-xs dark:border-red-800 dark:bg-slate-900" />
          <button type="submit" className="h-9 rounded-lg bg-red-700 px-3 text-xs font-semibold text-white">Confirm Void</button>
          <button type="button" onClick={() => { setVoidTargetId(null); setVoidReason(''); }} className="h-9 rounded-lg border border-red-300 px-3 text-xs text-red-800">Cancel</button>
        </form>
      )}

      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        {rows.length === 0 ? (
          <EmptyTableState title="No documents issued yet" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2 font-semibold">Number</th>
                  <th className="px-3 py-2 font-semibold">Type</th>
                  <th className="px-3 py-2 font-semibold">Ver / Reprints</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 font-semibold">Void Reason</th>
                  <th className="px-3 py-2 font-semibold">Created (IST)</th>
                  <th className="px-3 py-2 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.map((d) => {
                  const isGatePass =
                    d.doc_type === 'GP_IN' ||
                    d.doc_type === 'GP_OUT' ||
                    d.doc_type.startsWith('GATE_PASS');
                  return (
                    <tr key={d.id}>
                      <td className="font-mono-code px-3 py-2 font-semibold">{d.number}</td>
                      <td className="font-mono-code px-3 py-2">{d.doc_type}</td>
                      <td className="font-mono-code px-3 py-2">v{d.version} · {d.reprint_count}</td>
                      <td className="px-3 py-2"><StatusChip status={d.voided_at ? 'cancelled' : 'active'} /></td>
                      <td className="px-3 py-2 text-slate-500">{d.void_reason || '—'}</td>
                      <td className="font-mono-code px-3 py-2 text-slate-500">{formatIstDateTime(d.created_at)}</td>
                      <td className="px-3 py-2 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {isGatePass && !d.voided_at && (
                            <a
                              href={`/api/docs/gatepass/${encodeURIComponent(d.number)}?reprint=1`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded border border-[#E2DBD0] px-2 py-1 text-[11px] font-medium hover:border-[#E88B2A] dark:border-slate-700"
                            >
                              <ExternalLink className="h-3 w-3" /> Gate Pass PDF
                            </a>
                          )}
                          {d.doc_type.startsWith('EIR') && !d.voided_at && (
                            <a
                              href={`/api/docs/eir/${encodeURIComponent(d.number)}?reprint=1`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded border border-[#E2DBD0] px-2 py-1 text-[11px] font-medium hover:border-[#E88B2A] dark:border-slate-700"
                            >
                              <ExternalLink className="h-3 w-3" /> EIR PDF
                            </a>
                          )}
                          {d.doc_type === 'CHARGES_STATEMENT' && d.visit_id && (
                            <a
                              href={`/api/docs/charges-statement/${encodeURIComponent(d.visit_id)}?reprint=1`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded border border-[#E2DBD0] px-2 py-1 text-[11px] font-medium hover:border-[#E88B2A] dark:border-slate-700"
                            >
                              <ExternalLink className="h-3 w-3" /> CS PDF
                            </a>
                          )}
                          {d.signed_url && (
                            <a
                              href={d.signed_url}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 rounded border border-[#E2DBD0] px-2 py-1 text-[11px] font-medium hover:border-[#E88B2A] dark:border-slate-700"
                            >
                              <ExternalLink className="h-3 w-3" /> Stored File
                            </a>
                          )}
                          {isGatePass && !d.voided_at && (
                            <button
                              type="button"
                              onClick={() => { setVoidTargetId(d.id); setVoidReason(''); }}
                              className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-[11px] font-medium text-red-700"
                            >
                              <Ban className="h-3 w-3" /> Void
                            </button>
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
    </div>
  );
}
