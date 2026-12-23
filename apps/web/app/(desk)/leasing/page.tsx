'use client';

import { useState, type FormEvent } from 'react';
import { Plus, XCircle } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { StatusChip } from '@/components/ui/status-chip';
import { useGateMasters, useLeasingAuthorities } from '@/lib/data';
import { syncSend } from '@/lib/sync';

export default function LeasingPage() {
  const { activeDepotId } = useDepotSession();
  const authQuery = useLeasingAuthorities(activeDepotId);
  const mastersQuery = useGateMasters(activeDepotId);

  const [kind, setKind] = useState<'off_hire' | 'on_hire'>('off_hire');
  const [number, setNumber] = useState('');
  const [lessorId, setLessorId] = useState('');
  const [sizeType, setSizeType] = useState('20');
  const [qty, setQty] = useState(1);
  const [validTill, setValidTill] = useState('');
  const [note, setNote] = useState<string | null>(null);

  const parties = mastersQuery.data?.parties ?? [];

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !number.trim() || !lessorId || !validTill) return;
    await syncSend(
      'leasing.authority_create',
      { kind, number: number.trim().toUpperCase(), lessor_id: lessorId, size_type: sizeType, qty, valid_till: validTill },
      { depotId: activeDepotId }
    );
    setNumber('');
    setNote('Leasing authority saved on device.');
  }

  async function handleCancel(id: string) {
    if (!activeDepotId) return;
    await syncSend('leasing.authority_cancel', { authority_id: id }, { depotId: activeDepotId });
    setNote('Cancellation queued.');
  }

  if (authQuery.isLoading) return <PageSkeleton title="Off-hire & On-hire" />;
  if (authQuery.error) {
    return (
      <ErrorBanner
        message="Unable to load leasing authorities."
        onRetry={() => void authQuery.refetch()}
      />
    );
  }

  const rows = authQuery.data ?? [];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-2xl font-bold">Off-hire &amp; On-hire Authorities</h1>
        <p className="text-xs text-slate-500">Manage lessor turn-in (off-hire) and pickup (on-hire) limits</p>
      </div>

      {note && <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">{note}</div>}

      <form onSubmit={handleCreate} className="grid grid-cols-1 gap-2.5 rounded-xl border border-[#E2DBD0] bg-white p-4 sm:grid-cols-2 lg:grid-cols-6 dark:border-slate-800 dark:bg-slate-900">
        <select value={kind} onChange={(e) => setKind(e.target.value as 'off_hire' | 'on_hire')} className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-800">
          <option value="off_hire">Off-hire</option>
          <option value="on_hire">On-hire</option>
        </select>
        <input required value={number} onChange={(e) => setNumber(e.target.value)} placeholder="Authority no" className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
        <select required value={lessorId} onChange={(e) => setLessorId(e.target.value)} className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-800">
          <option value="">Lessor / Line</option>
          {parties.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        <div className="flex gap-2">
          <select value={sizeType} onChange={(e) => setSizeType(e.target.value)} className="h-10 flex-1 rounded-lg border border-[#E2DBD0] bg-white px-2 text-xs dark:border-slate-700 dark:bg-slate-800">
            <option value="20">20&apos;</option>
            <option value="40">40&apos;</option>
          </select>
          <input type="number" min={1} value={qty} onChange={(e) => setQty(Number(e.target.value) || 1)} className="font-mono-code h-10 w-16 rounded-lg border border-[#E2DBD0] px-2 text-xs dark:border-slate-700 dark:bg-slate-800" />
        </div>
        <input required type="date" value={validTill} onChange={(e) => setValidTill(e.target.value)} className="h-10 rounded-lg border border-[#E2DBD0] px-2 text-xs dark:border-slate-700 dark:bg-slate-800" />
        <button type="submit" className="inline-flex h-10 items-center justify-center gap-1 rounded-lg bg-[#E88B2A] px-3 text-xs font-semibold text-[#0A1628]">
          <Plus className="h-3.5 w-3.5" /> Add
        </button>
      </form>

      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        {rows.length === 0 ? (
          <EmptyTableState title="No leasing authorities yet" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2 font-semibold">Number</th>
                  <th className="px-3 py-2 font-semibold">Kind</th>
                  <th className="px-3 py-2 font-semibold">Lessor</th>
                  <th className="px-3 py-2 font-semibold">Size / Used</th>
                  <th className="px-3 py-2 font-semibold">Valid Till</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.map((r) => (
                  <tr key={r.id}>
                    <td className="font-mono-code px-3 py-2 font-semibold">{r.number}</td>
                    <td className="px-3 py-2 capitalize">{r.kind.replace('_', '-')}</td>
                    <td className="px-3 py-2">{r.lessor?.name ?? '—'}</td>
                    <td className="font-mono-code px-3 py-2">{r.size_type}&apos; · {r.used}/{r.qty}</td>
                    <td className="font-mono-code px-3 py-2">{r.valid_till}</td>
                    <td className="px-3 py-2"><StatusChip status={r.status} /></td>
                    <td className="px-3 py-2 text-right">
                      {r.status === 'open' && (
                        <button type="button" onClick={() => void handleCancel(r.id)} className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-[11px] text-red-700">
                          <XCircle className="h-3 w-3" /> Cancel
                        </button>
                      )}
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
