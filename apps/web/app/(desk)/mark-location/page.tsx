'use client';

import { useState } from 'react';
import { CheckCircle2, MapPin } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { LocationChip } from '@/components/ui/location-chip';
import { useDailyStock } from '@/lib/data';
import { formatContainerNo } from '@/lib/domain/iso6346';
import { syncSend } from '@/lib/sync';

export default function MarkLocationPage() {
  const { activeDepotId } = useDepotSession();
  const stockQuery = useDailyStock(activeDepotId);
  const [note, setNote] = useState<string | null>(null);

  async function handleVerify(visitId: string, containerNo: string) {
    if (!activeDepotId) return;
    await syncSend('yard.mark_location', { visit_id: visitId }, { depotId: activeDepotId });
    setNote(`Verified ${formatContainerNo(containerNo)} location on device — syncing.`);
  }

  async function handleResolve(visitId: string, action: 'accept' | 'revert') {
    if (!activeDepotId) return;
    await syncSend('yard.mismatch_resolve', { visit_id: visitId, action }, { depotId: activeDepotId });
    setNote(`Mismatch resolution (${action}) queued.`);
  }

  if (stockQuery.isLoading) return <PageSkeleton title="Mark Location" />;
  if (stockQuery.error) {
    return (
      <ErrorBanner
        message="Unable to load yard stock for location verification."
        onRetry={() => void stockQuery.refetch()}
      />
    );
  }

  const placed = (stockQuery.data ?? []).filter((r) => Boolean(r.slot_code));

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-2xl font-bold">Mark Location &amp; Verification</h1>
        <p className="text-xs text-slate-500">
          Confirm physical slot positions in the yard and resolve any mismatch flags
        </p>
      </div>

      {note && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
          {note}
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        {placed.length === 0 ? (
          <EmptyTableState
            title="No placed containers to verify"
            description="Containers placed via Yard Shift or Handler Tablet appear here."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2 font-semibold">Container</th>
                  <th className="px-3 py-2 font-semibold">Current Slot</th>
                  <th className="px-3 py-2 font-semibold">Line</th>
                  <th className="px-3 py-2 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {placed.slice(0, 50).map((row) => (
                  <tr key={row.visit_id} className="hover:bg-amber-50/40 dark:hover:bg-slate-800/40">
                    <td className="font-mono-code px-3 py-2 font-semibold">
                      {formatContainerNo(row.container_no)}
                    </td>
                    <td className="px-3 py-2">
                      <LocationChip slotCode={row.slot_code} tier={row.tier} />
                    </td>
                    <td className="px-3 py-2">{row.owner_name ?? '—'}</td>
                    <td className="px-3 py-2 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleVerify(row.visit_id, row.container_no)}
                          className="inline-flex items-center gap-1 rounded-md bg-[#E88B2A] px-2.5 py-1 text-[11px] font-semibold text-[#0A1628]"
                        >
                          <CheckCircle2 className="h-3 w-3" /> Verify
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleResolve(row.visit_id, 'accept')}
                          className="inline-flex items-center gap-1 rounded-md border border-[#E2DBD0] bg-white px-2 py-1 text-[11px] hover:border-[#0A1628]"
                        >
                          <MapPin className="h-3 w-3" /> Resolve
                        </button>
                      </div>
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
