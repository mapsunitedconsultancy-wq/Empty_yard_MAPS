'use client';

import { useState, type FormEvent } from 'react';
import { CalendarPlus, Send, XCircle } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { StatusChip } from '@/components/ui/status-chip';
import { usePortalData } from '@/lib/data';
import { APPOINTMENT_SLOTS } from '@/lib/domain/appointments';
import { formatIstDateTime } from '@/lib/domain/dates';
import { formatContainerNo, normalizeContainerNo, validateIsoContainer } from '@/lib/domain/iso6346';
import { formatInrFromPaise } from '@/lib/domain/money';
import { drain, getSyncDb, syncSend } from '@/lib/sync';

export default function TransporterPortalPage() {
  const { activeDepotId, activeMembership } = useDepotSession();
  const q = usePortalData(activeDepotId);

  const [direction, setDirection] = useState<'in' | 'out'>('in');
  const [hourSlot, setHourSlot] = useState('');
  const [containerNo, setContainerNo] = useState('');
  const [truckNo, setTruckNo] = useState('');
  const [driverName, setDriverName] = useState('');
  const [slotWindow, setSlotWindow] = useState<string>(APPOINTMENT_SLOTS[0]);
  const [partyId, setPartyId] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  if (!activeDepotId) {
    return (
      <EmptyTableState
        title="Sign in to open the Transporter / CHA Portal"
        description="Submit pre-advices, book hourly gate appointments, and check your account statement."
      />
    );
  }
  if (q.error) {
    return <ErrorBanner message="Unable to load portal data." onRetry={() => void q.refetch()} />;
  }
  if (q.isLoading || !q.data) return <PageSkeleton title="Transporter & CHA Portal" />;

  const d = q.data;

  async function handleBookAppointment(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !hourSlot) return;
    const clean = containerNo.trim() ? normalizeContainerNo(containerNo) : '';
    if (clean && !validateIsoContainer(clean).valid) {
      setErrMsg('Container number failed ISO 6346 check digit.');
      return;
    }
    setErrMsg(null);
    await syncSend(
      'appointment.book',
      {
        direction,
        hour_slot: new Date(hourSlot).toISOString(),
        ...(clean ? { container_no: clean } : {}),
        ...(truckNo.trim() ? { truck_no: truckNo.trim() } : {}),
        ...(partyId ? { party_id: partyId } : {}),
      },
      { depotId: activeDepotId }
    );
    setContainerNo('');
    setTruckNo('');
    setNote('Gate appointment booking queued (capacity checked per hour).');
  }

  async function handleCancelAppt(id: string) {
    if (!activeDepotId) return;
    await syncSend('appointment.cancel', { appointment_id: id }, { depotId: activeDepotId });
    setNote('Appointment cancellation queued.');
  }

  async function handleCreatePreAdvice(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId) return;
    const clean = containerNo.trim() ? normalizeContainerNo(containerNo) : '';
    if (direction === 'in' && !clean) {
      setErrMsg('Container number is required for an Empty Return pre-advice.');
      return;
    }
    if (clean && !validateIsoContainer(clean).valid) {
      setErrMsg(validateIsoContainer(clean).message);
      return;
    }
    setErrMsg(null);
    setNote(null);
    const cmdId = await syncSend(
      'preadvice.create',
      {
        kind: direction === 'in' ? 'return' : 'pickup',
        container_no: clean || null,
        truck_no: truckNo.trim() || null,
        driver_name: driverName.trim() || null,
        slot_window: slotWindow,
        ...(partyId ? { party_id: partyId } : {}),
      },
      { depotId: activeDepotId }
    );
    void drain();
    await new Promise((r) => setTimeout(r, 400));
    const row = await getSyncDb().outbox.get(cmdId);
    if (row?.state === 'needs_attention' || row?.state === 'rejected') {
      setErrMsg(row.last_error ?? 'Pre-advice was rejected.');
      return;
    }
    setContainerNo('');
    setTruckNo('');
    setDriverName('');
    setNote('Pre-advice submitted.');
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-2xl font-bold">Transporter &amp; CHA Portal</h1>
        <p className="text-xs text-slate-500">
          {activeMembership?.depot?.name ?? 'Depot'} · Book hourly gate slots, submit pre-advices, and inspect ledger statements
        </p>
      </div>

      {note && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
          {note}
        </div>
      )}
      {errMsg && <ErrorBanner message={errMsg} />}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <form onSubmit={handleBookAppointment} className="space-y-3 rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-sm font-semibold">Book Gate Appointment</div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <select value={direction} onChange={(e) => setDirection(e.target.value as 'in' | 'out')} className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800">
              <option value="in">Gate In (Empty Return)</option>
              <option value="out">Gate Out (Pick up)</option>
            </select>
            <input required type="datetime-local" value={hourSlot} onChange={(e) => setHourSlot(e.target.value)} className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
            <input value={containerNo} onChange={(e) => setContainerNo(e.target.value.toUpperCase())} placeholder="Container no (optional)" className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs uppercase dark:border-slate-700 dark:bg-slate-800" />
            <input value={truckNo} onChange={(e) => setTruckNo(e.target.value.toUpperCase())} placeholder="Truck no (e.g. XX00XX0000)" className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs uppercase dark:border-slate-700 dark:bg-slate-800" />
            <select value={partyId} onChange={(e) => setPartyId(e.target.value)} className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs sm:col-span-2 dark:border-slate-700 dark:bg-slate-800">
              <option value="">Party (optional — auto-scoped for portal users)</option>
              {d.parties.map((p) => (
                <option key={p.id} value={p.id}>{p.short_name ?? p.name} ({p.kind})</option>
              ))}
            </select>
          </div>
          <button type="submit" className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-[#E88B2A] px-4 text-xs font-semibold text-[#0A1628]">
            <CalendarPlus className="h-3.5 w-3.5" /> Book Slot
          </button>
        </form>

        <form onSubmit={handleCreatePreAdvice} className="space-y-3 rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
          <div className="text-sm font-semibold">Quick Pre-Advice</div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <select value={direction} onChange={(e) => setDirection(e.target.value as 'in' | 'out')} className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800">
              <option value="in">Gate In (Empty Return)</option>
              <option value="out">Gate Out (Pick up)</option>
            </select>
            <select value={slotWindow} onChange={(e) => setSlotWindow(e.target.value)} className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800">
              {APPOINTMENT_SLOTS.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </select>
            <input required={direction === 'in'} value={containerNo} onChange={(e) => setContainerNo(e.target.value.toUpperCase())} placeholder={direction === 'in' ? 'Container no (e.g. ABCD1234567)' : 'Container no (optional)'} className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs uppercase sm:col-span-2 dark:border-slate-700 dark:bg-slate-800" />
            <input value={truckNo} onChange={(e) => setTruckNo(e.target.value.toUpperCase())} placeholder="Truck no" className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs uppercase dark:border-slate-700 dark:bg-slate-800" />
            <input value={driverName} onChange={(e) => setDriverName(e.target.value)} placeholder="Driver name" className="h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800" />
          </div>
          <button type="submit" className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-[#0A1628] px-4 text-xs font-semibold text-white">
            <Send className="h-3.5 w-3.5" /> Submit Pre-Advice
          </button>
        </form>
      </div>

      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-[#E2DBD0] px-4 py-3 text-sm font-semibold dark:border-slate-800">
          Gate Appointments ({d.appointments.length})
        </div>
        {d.appointments.length === 0 ? (
          <EmptyTableState title="No appointments booked" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2 font-semibold">Hour Slot (IST)</th>
                  <th className="px-3 py-2 font-semibold">Dir</th>
                  <th className="px-3 py-2 font-semibold">Container</th>
                  <th className="px-3 py-2 font-semibold">Truck</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                  <th className="px-3 py-2 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {d.appointments.map((a) => (
                  <tr key={a.id}>
                    <td className="font-mono-code px-3 py-2">{formatIstDateTime(a.hour_slot)}</td>
                    <td className="px-3 py-2 uppercase">{a.direction}</td>
                    <td className="font-mono-code px-3 py-2">{a.container_no ? formatContainerNo(a.container_no) : '—'}</td>
                    <td className="font-mono-code px-3 py-2">{a.truck_no ?? '—'}</td>
                    <td className="px-3 py-2"><StatusChip status={a.status} /></td>
                    <td className="px-3 py-2 text-right">
                      {a.status === 'booked' && (
                        <button type="button" onClick={() => void handleCancelAppt(a.id)} className="inline-flex items-center gap-1 rounded border border-red-200 px-2 py-1 text-[11px] text-red-700">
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

      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-[#E2DBD0] px-4 py-3 text-sm font-semibold dark:border-slate-800">
          Account Ledger ({d.ledger.length})
        </div>
        {d.ledger.length === 0 ? (
          <EmptyTableState title="No ledger entries yet" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2 font-semibold">Date (IST)</th>
                  <th className="px-3 py-2 font-semibold">Type</th>
                  <th className="px-3 py-2 font-semibold">Ref</th>
                  <th className="px-3 py-2 text-right font-semibold">Debit</th>
                  <th className="px-3 py-2 text-right font-semibold">Credit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {d.ledger.map((l, idx) => (
                  <tr key={`${l.ref_no ?? 'entry'}-${idx}`}>
                    <td className="font-mono-code px-3 py-2 text-slate-500">{formatIstDateTime(l.entry_at)}</td>
                    <td className="px-3 py-2 uppercase">{l.entry_kind}</td>
                    <td className="font-mono-code px-3 py-2">{l.ref_no ?? '—'}</td>
                    <td className="font-mono-code px-3 py-2 text-right tabular-nums">{l.debit_paise > 0 ? formatInrFromPaise(l.debit_paise) : '—'}</td>
                    <td className="font-mono-code px-3 py-2 text-right tabular-nums text-emerald-700 dark:text-emerald-300">{l.credit_paise > 0 ? formatInrFromPaise(l.credit_paise) : '—'}</td>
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
