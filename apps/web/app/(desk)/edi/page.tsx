'use client';

import { useState, type FormEvent } from 'react';
import { Network, RefreshCw } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { StatusChip } from '@/components/ui/status-chip';
import { useEdiData, useGateMasters } from '@/lib/data';
import { formatIstDateTime } from '@/lib/domain/dates';
import { syncSend } from '@/lib/sync';

export default function EdiPage() {
  const { activeDepotId } = useDepotSession();
  const ediQuery = useEdiData(activeDepotId);
  const mastersQuery = useGateMasters(activeDepotId);

  const [partyId, setPartyId] = useState('');
  const [format, setFormat] = useState<'CODECO' | 'COPARN' | 'CSV' | 'JSON'>('CODECO');
  const [transport, setTransport] = useState<'email' | 'sftp' | 'webhook'>('email');
  const [endpoint, setEndpoint] = useState('');
  const [active, setActive] = useState(true);
  const [note, setNote] = useState<string | null>(null);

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

  if (ediQuery.isLoading) return <PageSkeleton title="EDI Exchange" />;
  if (ediQuery.error) {
    return <ErrorBanner message="Unable to load EDI partners and messages." onRetry={() => void ediQuery.refetch()} />;
  }

  const partners = ediQuery.data?.partners ?? [];
  const messages = ediQuery.data?.messages ?? [];
  const parties = mastersQuery.data?.parties ?? [];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-2xl font-bold">EDI (CODECO / COPARN)</h1>
        <p className="text-xs text-slate-500">
          Configure shipping line EDI partners, monitor outbound &amp; inbound transmissions, and resend failed messages
        </p>
      </div>

      {note && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
          {note}
        </div>
      )}

      <form onSubmit={handleSavePartner} className="grid grid-cols-1 gap-2.5 rounded-xl border border-[#E2DBD0] bg-white p-4 sm:grid-cols-2 lg:grid-cols-6 dark:border-slate-800 dark:bg-slate-900">
        <select required value={partyId} onChange={(e) => setPartyId(e.target.value)} className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800">
          <option value="">Select shipping line</option>
          {parties.map((p) => (
            <option key={p.id} value={p.id}>{p.short_name ? `${p.short_name} — ${p.name}` : p.name}</option>
          ))}
        </select>
        <select value={format} onChange={(e) => setFormat(e.target.value as 'CODECO' | 'COPARN' | 'CSV' | 'JSON')} className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800">
          <option value="CODECO">CODECO (Gate In/Out)</option>
          <option value="COPARN">COPARN (Release)</option>
          <option value="CSV">CSV</option>
          <option value="JSON">JSON</option>
        </select>
        <select value={transport} onChange={(e) => setTransport(e.target.value as 'email' | 'sftp' | 'webhook')} className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800">
          <option value="email">email</option>
          <option value="sftp">sftp</option>
          <option value="webhook">webhook</option>
        </select>
        <input value={endpoint} onChange={(e) => setEndpoint(e.target.value)} placeholder="Target email / host / URL" className="h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
        <label className="flex h-10 items-center gap-2 rounded-lg border border-[#E2DBD0] px-3 text-xs dark:border-slate-700">
          <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
          Active
        </label>
        <button type="submit" className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#E88B2A] px-4 text-xs font-semibold text-[#0A1628]">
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
                    <td className="px-3 py-2 font-medium">{p.party?.short_name ?? p.party?.name ?? '—'}</td>
                    <td className="font-mono-code px-3 py-2 font-semibold">{p.format}</td>
                    <td className="font-mono-code px-3 py-2 uppercase">{p.transport}</td>
                    <td className="font-mono-code px-3 py-2 text-slate-500">{String(p.config?.target ?? '—')}</td>
                    <td className="px-3 py-2"><StatusChip status={p.active ? 'active' : 'cancelled'} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-[#E2DBD0] px-4 py-3 text-sm font-semibold dark:border-slate-800">
          EDI Messages ({messages.length})
        </div>
        {messages.length === 0 ? (
          <EmptyTableState title="No EDI transmissions yet" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2 font-semibold">Dir / Kind</th>
                  <th className="px-3 py-2 font-semibold">Line</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 font-semibold">Attempts</th>
                  <th className="px-3 py-2 font-semibold">Last Error</th>
                  <th className="px-3 py-2 font-semibold">Time (IST)</th>
                  <th className="px-3 py-2 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {messages.map((m) => (
                  <tr key={m.id}>
                    <td className="font-mono-code px-3 py-2 font-semibold uppercase">{m.direction} · {m.kind}</td>
                    <td className="px-3 py-2">{m.party?.short_name ?? m.party?.name ?? '—'}</td>
                    <td className="px-3 py-2"><StatusChip status={m.status} /></td>
                    <td className="font-mono-code px-3 py-2">{m.attempts}</td>
                    <td className="px-3 py-2 text-red-600">{m.last_error || '—'}</td>
                    <td className="font-mono-code px-3 py-2 text-slate-500">{formatIstDateTime(m.sent_at ?? m.created_at)}</td>
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        onClick={() => void handleResend(m.id)}
                        className="inline-flex items-center gap-1 rounded bg-[#0A1628] px-2.5 py-1 text-[11px] font-semibold text-white"
                      >
                        <RefreshCw className="h-3 w-3" /> Resend
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
