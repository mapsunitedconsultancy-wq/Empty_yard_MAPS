'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { Download, Eye, Network, RefreshCw, Settings2 } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { StatusChip } from '@/components/ui/status-chip';
import { useEdiData, useGateMasters } from '@/lib/data';
import { formatIstDateTime } from '@/lib/domain/dates';
import { syncSend } from '@/lib/sync';

function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number | null | undefined>>) {
  const esc = (v: string | number | null | undefined) => {
    const s = String(v ?? '');
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\r\n');
  const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function EdiPage() {
  const { activeDepotId } = useDepotSession();
  const ediQuery = useEdiData(activeDepotId);
  const mastersQuery = useGateMasters(activeDepotId);

  const [kindFilter, setKindFilter] = useState<string>('ALL');
  const [selectedId, setSelectedId] = useState<string>('');
  const [showPartners, setShowPartners] = useState(false);

  const [partyId, setPartyId] = useState('');
  const [format, setFormat] = useState<'CODECO' | 'COPARN' | 'CSV' | 'JSON'>('CODECO');
  const [transport, setTransport] = useState<'email' | 'sftp' | 'webhook'>('email');
  const [endpoint, setEndpoint] = useState('');
  const [active, setActive] = useState(true);
  const [note, setNote] = useState<string | null>(null);

  const partners = useMemo(() => ediQuery.data?.partners ?? [], [ediQuery.data?.partners]);
  const messages = useMemo(() => ediQuery.data?.messages ?? [], [ediQuery.data?.messages]);
  const parties = mastersQuery.data?.parties ?? [];

  const filterKinds = useMemo(() => {
    const unique = Array.from(new Set(messages.map((m) => m.kind.toUpperCase())));
    return ['ALL', ...unique];
  }, [messages]);

  const filtered = useMemo(
    () =>
      kindFilter === 'ALL'
        ? messages
        : messages.filter((m) => m.kind.toUpperCase() === kindFilter),
    [messages, kindFilter]
  );

  const selected = filtered.find((m) => m.id === selectedId) ?? filtered[0] ?? null;

  async function handleSavePartner(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !partyId) return;
    await syncSend(
      'edi.partner_update',
      {
        party_id: partyId,
        format,
        transport,
        config: endpoint.trim() ? { target: endpoint.trim() } : {},
        active,
      },
      { depotId: activeDepotId }
    );
    setEndpoint('');
    setNote('EDI partner configuration queued.');
  }

  async function handleResend(msgId: string) {
    if (!activeDepotId) return;
    await syncSend('edi.resend', { edi_message_id: msgId }, { depotId: activeDepotId });
    setNote('EDI message re-queued to edi_out worker.');
  }

  if (ediQuery.isLoading) return <PageSkeleton title="EDI Centre" />;
  if (ediQuery.error) {
    return (
      <ErrorBanner
        message="Unable to load EDI partners and messages."
        onRetry={() => void ediQuery.refetch()}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">
            EDI Centre (CODECO · COPARN · WESTIM · DESTIM)
          </h1>
          <p className="text-xs text-slate-500">
            Live EDIFACT &amp; partner gateway backed by Supabase · plain-English summary, resend &amp; CSV export
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowPartners((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900"
        >
          <Settings2 className="h-3.5 w-3.5" /> EDI Partners ({partners.length})
        </button>
      </div>

      {note && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
          {note}
        </div>
      )}

      {/* Filter Pills matching AI Studio EdiCentrePage */}
      <div className="flex flex-wrap gap-1.5">
        {filterKinds.map((tp) => {
          const count =
            tp === 'ALL'
              ? messages.length
              : messages.filter((m) => m.kind.toUpperCase() === tp).length;
          return (
            <button
              key={tp}
              type="button"
              onClick={() => setKindFilter(tp)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
                kindFilter === tp
                  ? 'border-[#0A1628] bg-[#0A1628] text-white'
                  : 'border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900'
              }`}
            >
              {tp === 'ALL' ? 'All' : tp} ({count})
            </button>
          );
        })}
      </div>

      {/* 12-Col Master / Detail Split */}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-12">
        <div className="overflow-x-auto rounded-xl border border-[#E2DBD0] bg-white lg:col-span-6 dark:border-slate-800 dark:bg-slate-900">
          {filtered.length === 0 ? (
            <EmptyTableState
              title="No EDI transmissions yet"
              description="Gate-In, Gate-Out, and M&R approvals automatically queue CODECO/WESTIM messages here."
            />
          ) : (
            <table className="w-full text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 dark:border-slate-700 dark:bg-slate-800">
                <tr>
                  <th className="p-2.5 text-left">Message</th>
                  <th className="p-2.5 text-left">Line</th>
                  <th className="p-2.5 text-left">Attempts</th>
                  <th className="p-2.5 text-left">Status</th>
                  <th className="p-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filtered.map((m) => (
                  <tr
                    key={m.id}
                    onClick={() => setSelectedId(m.id)}
                    className={`cursor-pointer ${
                      selected?.id === m.id
                        ? 'bg-amber-50/70 dark:bg-amber-950/30'
                        : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                    }`}
                  >
                    <td className="p-2.5">
                      <div className="font-mono-code font-semibold uppercase">
                        {m.direction} · {m.kind}
                      </div>
                      <div className="font-mono-code text-[10px] text-slate-500">
                        {m.id.slice(0, 8)} · {formatIstDateTime(m.created_at)}
                      </div>
                    </td>
                    <td className="p-2.5 font-semibold">
                      {m.party?.short_name ?? m.party?.name ?? '—'}
                    </td>
                    <td className="font-mono-code p-2.5">{m.attempts}</td>
                    <td className="p-2.5">
                      <StatusChip status={m.status} />
                    </td>
                    <td className="space-x-1 p-2.5 text-right" onClick={(ev) => ev.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => setSelectedId(m.id)}
                        className="rounded border border-slate-200 p-1 hover:border-[#E88B2A] dark:border-slate-700"
                        aria-label={`View ${m.id}`}
                      >
                        <Eye className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleResend(m.id)}
                        className="rounded border border-slate-200 p-1 hover:border-[#E88B2A] dark:border-slate-700"
                        aria-label={`Resend ${m.id}`}
                      >
                        <RefreshCw className="h-3 w-3" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {selected && (
          <div className="space-y-3 rounded-xl border border-[#E2DBD0] bg-white p-4 text-xs lg:col-span-6 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-center justify-between">
              <div className="font-mono-code text-sm font-bold uppercase">
                {selected.direction} · {selected.kind} ({selected.id.slice(0, 8)})
              </div>
              <button
                type="button"
                onClick={() => {
                  downloadCsv(
                    `EDI_${selected.kind}_${selected.id.slice(0, 8)}.csv`,
                    ['ID', 'Direction', 'Kind', 'Line', 'Status', 'Attempts', 'Created IST', 'Error'],
                    [
                      [
                        selected.id,
                        selected.direction,
                        selected.kind,
                        selected.party?.short_name ?? selected.party?.name ?? '—',
                        selected.status,
                        selected.attempts,
                        formatIstDateTime(selected.created_at),
                        selected.last_error ?? '',
                      ],
                    ]
                  );
                  setNote('EDI message summary exported as CSV.');
                }}
                className="inline-flex items-center gap-1 rounded border border-slate-300 px-2.5 py-1 font-semibold hover:border-[#E88B2A] dark:border-slate-700"
              >
                <Download className="h-3 w-3" /> Download CSV
              </button>
            </div>

            <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200">
              <div className="mb-0.5 font-semibold">Plain-Language Summary</div>
              <div>
                {selected.direction.toUpperCase()} {selected.kind} for{' '}
                <strong>{selected.party?.name ?? 'Shipping Line'}</strong> · Status:{' '}
                <strong>{selected.status}</strong> · Sent:{' '}
                {selected.sent_at ? formatIstDateTime(selected.sent_at) : 'Pending worker dispatch'}
                {selected.last_error ? ` · Error: ${selected.last_error}` : ''}
              </div>
            </div>

            <div>
              <div className="mb-1 font-semibold">Transmission Metadata</div>
              <pre className="font-mono-code overflow-x-auto rounded-lg bg-[#0A1628] p-3 text-[11px] leading-relaxed text-slate-100">
                {JSON.stringify(
                  {
                    message_id: selected.id,
                    direction: selected.direction,
                    kind: selected.kind,
                    line: selected.party?.short_name ?? selected.party?.name ?? null,
                    visit_id: selected.visit_id,
                    payload_path: selected.payload_path,
                    status: selected.status,
                    attempts: selected.attempts,
                    sent_at: selected.sent_at,
                    created_at: selected.created_at,
                  },
                  null,
                  2
                )}
              </pre>
            </div>
          </div>
        )}
      </div>

      {/* Collapsible Partner Configuration */}
      {showPartners && (
        <div className="space-y-4">
          <form
            onSubmit={handleSavePartner}
            className="grid grid-cols-1 gap-2.5 rounded-xl border border-[#E2DBD0] bg-white p-4 sm:grid-cols-2 lg:grid-cols-6 dark:border-slate-800 dark:bg-slate-900"
          >
            <select
              required
              value={partyId}
              onChange={(e) => setPartyId(e.target.value)}
              className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="">Select shipping line</option>
              {parties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.short_name ? `${p.short_name} — ${p.name}` : p.name}
                </option>
              ))}
            </select>
            <select
              value={format}
              onChange={(e) => setFormat(e.target.value as 'CODECO' | 'COPARN' | 'CSV' | 'JSON')}
              className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="CODECO">CODECO (Gate In/Out)</option>
              <option value="COPARN">COPARN (Release)</option>
              <option value="CSV">CSV</option>
              <option value="JSON">JSON</option>
            </select>
            <select
              value={transport}
              onChange={(e) => setTransport(e.target.value as 'email' | 'sftp' | 'webhook')}
              className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="email">email</option>
              <option value="sftp">sftp</option>
              <option value="webhook">webhook</option>
            </select>
            <input
              value={endpoint}
              onChange={(e) => setEndpoint(e.target.value)}
              placeholder="Target email / host / URL"
              className="h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            />
            <label className="flex h-10 items-center gap-2 rounded-lg border border-[#E2DBD0] px-3 text-xs dark:border-slate-700">
              <input
                type="checkbox"
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
              />
              Active
            </label>
            <button
              type="submit"
              className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#E88B2A] px-4 text-xs font-semibold text-[#0A1628]"
            >
              <Network className="h-3.5 w-3.5" /> Save Partner
            </button>
          </form>

          <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
            <div className="border-b border-[#E2DBD0] px-4 py-3 text-sm font-semibold dark:border-slate-800">
              Configured EDI Partners ({partners.length})
            </div>
            {partners.length === 0 ? (
              <EmptyTableState title="No EDI partners configured yet" />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Line</th>
                      <th className="px-3 py-2 font-semibold">Format</th>
                      <th className="px-3 py-2 font-semibold">Transport</th>
                      <th className="px-3 py-2 font-semibold">Target</th>
                      <th className="px-3 py-2 font-semibold">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {partners.map((p) => (
                      <tr key={p.id}>
                        <td className="px-3 py-2 font-medium">
                          {p.party?.short_name ?? p.party?.name ?? '—'}
                        </td>
                        <td className="font-mono-code px-3 py-2 font-semibold">{p.format}</td>
                        <td className="font-mono-code px-3 py-2 uppercase">{p.transport}</td>
                        <td className="font-mono-code px-3 py-2 text-slate-500">
                          {String(p.config?.target ?? '—')}
                        </td>
                        <td className="px-3 py-2">
                          <StatusChip status={p.active ? 'active' : 'cancelled'} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
