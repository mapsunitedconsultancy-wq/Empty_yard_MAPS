'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { BellRing } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { StatusChip } from '@/components/ui/status-chip';
import { useCommunicationsData } from '@/lib/data';
import { formatIstDateTime } from '@/lib/domain/dates';
import { syncSend } from '@/lib/sync';

export default function CommunicationsPage() {
  const { activeDepotId } = useDepotSession();
  const commQuery = useCommunicationsData(activeDepotId);

  const [emailEnabled, setEmailEnabled] = useState(true);
  const [whatsappEnabled, setWhatsappEnabled] = useState(false);
  const [sendEirOnGateIn, setSendEirOnGateIn] = useState(true);
  const [alertOverduePhotos, setAlertOverduePhotos] = useState(true);
  const [note, setNote] = useState<string | null>(null);

  useEffect(() => {
    const cfg = commQuery.data?.notificationSettings;
    if (!cfg) return;
    if (typeof cfg.email_enabled === 'boolean') setEmailEnabled(cfg.email_enabled);
    if (typeof cfg.whatsapp_enabled === 'boolean') setWhatsappEnabled(cfg.whatsapp_enabled);
    if (typeof cfg.send_eir_on_gate_in === 'boolean') setSendEirOnGateIn(cfg.send_eir_on_gate_in);
    if (typeof cfg.alert_overdue_photos === 'boolean') setAlertOverduePhotos(cfg.alert_overdue_photos);
  }, [commQuery.data?.notificationSettings]);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId) return;
    await syncSend(
      'notification.settings_update',
      {
        email_enabled: emailEnabled,
        whatsapp_enabled: whatsappEnabled,
        send_eir_on_gate_in: sendEirOnGateIn,
        alert_overdue_photos: alertOverduePhotos,
      },
      { depotId: activeDepotId }
    );
    setNote('Notification settings queued.');
  }

  if (commQuery.isLoading) return <PageSkeleton title="Communications & Alerts" />;
  if (commQuery.error) {
    return <ErrorBanner message="Unable to load communications log." onRetry={() => void commQuery.refetch()} />;
  }

  const rows = commQuery.data?.notifications ?? [];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-2xl font-bold">Communications &amp; Alerts</h1>
        <p className="text-xs text-slate-500">
          Depot notification rules and outbound email / WhatsApp / in-app delivery queue
        </p>
      </div>

      {note && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
          {note}
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-3 rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="text-sm font-semibold">Notification Rules</div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          <label className="flex items-center gap-2 rounded-lg border border-[#E2DBD0] p-2.5 text-xs dark:border-slate-700">
            <input type="checkbox" checked={emailEnabled} onChange={(e) => setEmailEnabled(e.target.checked)} />
            Email alerts enabled
          </label>
          <label className="flex items-center gap-2 rounded-lg border border-[#E2DBD0] p-2.5 text-xs dark:border-slate-700">
            <input type="checkbox" checked={whatsappEnabled} onChange={(e) => setWhatsappEnabled(e.target.checked)} />
            WhatsApp alerts enabled
          </label>
          <label className="flex items-center gap-2 rounded-lg border border-[#E2DBD0] p-2.5 text-xs dark:border-slate-700">
            <input type="checkbox" checked={sendEirOnGateIn} onChange={(e) => setSendEirOnGateIn(e.target.checked)} />
            Auto-send EIR on Gate In
          </label>
          <label className="flex items-center gap-2 rounded-lg border border-[#E2DBD0] p-2.5 text-xs dark:border-slate-700">
            <input type="checkbox" checked={alertOverduePhotos} onChange={(e) => setAlertOverduePhotos(e.target.checked)} />
            Alert on overdue Quick Survey photos
          </label>
        </div>
        <button type="submit" className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#E88B2A] px-4 text-xs font-semibold text-[#0A1628]">
          <BellRing className="h-3.5 w-3.5" /> Save Notification Rules
        </button>
      </form>

      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-[#E2DBD0] px-4 py-3 text-sm font-semibold dark:border-slate-800">
          Notification Queue ({rows.length})
        </div>
        {rows.length === 0 ? (
          <EmptyTableState title="No notifications logged yet" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2 font-semibold">Channel</th>
                  <th className="px-3 py-2 font-semibold">Recipient</th>
                  <th className="px-3 py-2 font-semibold">Template</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 font-semibold">Attempts</th>
                  <th className="px-3 py-2 font-semibold">Error</th>
                  <th className="px-3 py-2 font-semibold">Time (IST)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rows.map((n) => (
                  <tr key={n.id}>
                    <td className="font-mono-code px-3 py-2 uppercase">{n.channel}</td>
                    <td className="px-3 py-2">{n.recipient}</td>
                    <td className="font-mono-code px-3 py-2">{n.template_code}</td>
                    <td className="px-3 py-2"><StatusChip status={n.status} /></td>
                    <td className="font-mono-code px-3 py-2">{n.attempts}</td>
                    <td className="px-3 py-2 text-red-600">{n.last_error || '—'}</td>
                    <td className="font-mono-code px-3 py-2 text-slate-500">{formatIstDateTime(n.sent_at ?? n.created_at)}</td>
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
