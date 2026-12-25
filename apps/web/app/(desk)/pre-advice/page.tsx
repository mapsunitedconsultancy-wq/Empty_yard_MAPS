'use client';

import { useMemo, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  Loader2,
  Plus,
  Search,
  Truck,
  XCircle,
} from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { StatusChip } from '@/components/ui/status-chip';
import {
  useGateMasters,
  useGateQueue,
  usePreAdvices,
  useReleaseOrders,
  type PreAdviceRow,
} from '@/lib/data';
import { APPOINTMENT_SLOTS } from '@/lib/domain/appointments';
import { formatIstDateTime } from '@/lib/domain/dates';
import { formatContainerNo, normalizeTruckNo, validateIsoContainer } from '@/lib/domain/iso6346';
import { drain, getSyncDb, syncSend, type OutboxRow } from '@/lib/sync';

async function waitForOutboxResult(id: string, timeoutMs = 12_000): Promise<OutboxRow | null> {
  const deadline = Date.now() + timeoutMs;
  const db = getSyncDb();
  while (Date.now() < deadline) {
    const row = await db.outbox.get(id);
    if (
      row &&
      (row.state === 'applied' || row.state === 'needs_attention' || row.state === 'rejected')
    ) {
      return row;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  return (await db.outbox.get(id)) ?? null;
}

export default function PreAdvicePage() {
  const queryClient = useQueryClient();
  const { activeDepotId, activeMembership } = useDepotSession();
  const paQuery = usePreAdvices(activeDepotId);
  const queueQuery = useGateQueue(activeDepotId);
  const mastersQuery = useGateMasters(activeDepotId);
  const roQuery = useReleaseOrders(activeDepotId);

  const [dirFilter, setDirFilter] = useState<'all' | 'return' | 'pickup'>('all');
  const [search, setSearch] = useState('');
  const [panel, setPanel] = useState<'none' | 'return' | 'pickup'>('none');

  // Gate-In (Empty Return) Pre-Advice fields
  const [containerNo, setContainerNo] = useState('');
  const [isoCode, setIsoCode] = useState('22G1');
  const [truckNo, setTruckNo] = useState('');
  const [driverName, setDriverName] = useState('');
  const [driverMobile, setDriverMobile] = useState('');
  const [lineId, setLineId] = useState('');
  const [partyId, setPartyId] = useState('');
  const [returnRef, setReturnRef] = useState('');
  const [returnSlotWin, setReturnSlotWin] = useState<string>(APPOINTMENT_SLOTS[0]);

  // Gate-Out (30-min Slot Booking) fields
  const [roId, setRoId] = useState('');
  const [outTruck, setOutTruck] = useState('');
  const [outContainer, setOutContainer] = useState('');
  const [outDriverName, setOutDriverName] = useState('');
  const [outDriverMobile, setOutDriverMobile] = useState('');
  const [outSlotWin, setOutSlotWin] = useState<string>(APPOINTMENT_SLOTS[3]);

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const iso = validateIsoContainer(containerNo);
  const outIso = outContainer.trim() ? validateIsoContainer(outContainer) : null;
  const lines = useMemo(
    () => (mastersQuery.data?.parties ?? []).filter((p) => p.kind === 'line'),
    [mastersQuery.data?.parties]
  );
  const otherParties = useMemo(
    () => (mastersQuery.data?.parties ?? []).filter((p) => p.kind !== 'line'),
    [mastersQuery.data?.parties]
  );
  const containerTypes = useMemo(
    () => mastersQuery.data?.containerTypes ?? [],
    [mastersQuery.data?.containerTypes]
  );
  const openReleaseOrders = useMemo(
    () =>
      (roQuery.data ?? []).filter((r) => r.status === 'open' || r.status === 'partial'),
    [roQuery.data]
  );

  const queueThreshold = Number(
    (activeMembership?.depot?.settings as { quick_survey_queue_threshold?: number } | undefined)
      ?.quick_survey_queue_threshold ?? 4
  );

  const queue = useMemo(() => queueQuery.data ?? [], [queueQuery.data]);
  const rows = useMemo(() => paQuery.data ?? [], [paQuery.data]);

  const filtered = useMemo(() => {
    const q = search.trim().toUpperCase();
    return rows.filter((r) => {
      if (dirFilter !== 'all' && r.kind !== dirFilter) return false;
      if (!q) return true;
      const hay = [
        r.container_no ?? '',
        r.truck_no ?? '',
        r.driver_name ?? '',
        r.line?.short_name ?? '',
        r.line?.name ?? '',
        r.party?.short_name ?? '',
        r.party?.name ?? '',
        r.ro_number ?? '',
        r.return_ref ?? '',
        r.slot_window ?? '',
      ]
        .join(' ')
        .toUpperCase();
      return hay.includes(q);
    });
  }, [rows, dirFilter, search]);

  async function refreshLists() {
    if (!activeDepotId) return;
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['pre-advices', activeDepotId] }),
      queryClient.invalidateQueries({ queryKey: ['gate-queue', activeDepotId] }),
      queryClient.invalidateQueries({ queryKey: ['pending-surveyor-visits', activeDepotId] }),
    ]);
  }

  async function handleCreateReturn(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || busyKey) return;
    setMsg(null);
    if (!iso.valid) {
      setMsg({ kind: 'err', text: iso.message });
      return;
    }

    setBusyKey('create-return');
    try {
      const cmdId = await syncSend(
        'preadvice.create',
        {
          kind: 'return',
          container_no: iso.normalized,
          iso_code: isoCode || null,
          truck_no: truckNo.trim() ? normalizeTruckNo(truckNo) : null,
          driver_name: driverName.trim() || null,
          driver_mobile: driverMobile.trim() || null,
          line_id: lineId || null,
          party_id: partyId || null,
          return_ref: returnRef.trim() || null,
          slot_window: returnSlotWin || null,
        },
        { depotId: activeDepotId }
      );
      void drain();

      const res = await waitForOutboxResult(cmdId);
      if (res?.state === 'needs_attention' || res?.state === 'rejected') {
        setMsg({
          kind: 'err',
          text: res.last_error ?? 'Could not save Gate-In pre-advice.',
        });
        return;
      }

      setContainerNo('');
      setTruckNo('');
      setDriverName('');
      setDriverMobile('');
      setReturnRef('');
      setPanel('none');
      setMsg({
        kind: 'ok',
        text:
          res?.state === 'applied'
            ? `Empty Return pre-advice saved for ${formatContainerNo(iso.normalized)} (${returnSlotWin}).`
            : `Pre-advice queued offline (${cmdId.slice(0, 8)}…) — syncing.`,
      });
      await refreshLists();
    } finally {
      setBusyKey(null);
    }
  }

  async function handleBookGateOutSlot(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || busyKey) return;
    setMsg(null);

    const selectedRoId = roId || openReleaseOrders[0]?.id || '';
    const selectedRo = openReleaseOrders.find((r) => r.id === selectedRoId) ?? null;
    if (!selectedRo && !outContainer.trim()) {
      setMsg({
        kind: 'err',
        text: 'Select a Release Order or enter a container number to book a Gate-Out slot.',
      });
      return;
    }
    if (outIso && !outIso.valid) {
      setMsg({ kind: 'err', text: outIso.message });
      return;
    }
    if (!outTruck.trim()) {
      setMsg({ kind: 'err', text: 'Truck number is required to book a 30-min Gate-Out slot.' });
      return;
    }

    setBusyKey('create-pickup');
    try {
      const cleanTruck = normalizeTruckNo(outTruck);
      const cmdId = await syncSend(
        'preadvice.create',
        {
          kind: 'pickup',
          container_no: outIso?.valid ? outIso.normalized : null,
          truck_no: cleanTruck,
          driver_name: outDriverName.trim() || null,
          driver_mobile: outDriverMobile.trim() || null,
          release_order_id: selectedRo?.id ?? null,
          line_id: selectedRo?.line_id ?? null,
          party_id: selectedRo?.exporter_id ?? null,
          return_ref: selectedRo?.number ?? null,
          slot_window: outSlotWin,
        },
        { depotId: activeDepotId }
      );
      void drain();

      const res = await waitForOutboxResult(cmdId);
      if (res?.state === 'needs_attention' || res?.state === 'rejected') {
        setMsg({
          kind: 'err',
          text: res.last_error ?? 'Could not book 30-min Gate-Out slot.',
        });
        return;
      }

      setOutTruck('');
      setOutContainer('');
      setOutDriverName('');
      setOutDriverMobile('');
      setPanel('none');
      setMsg({
        kind: 'ok',
        text:
          res?.state === 'applied'
            ? `30-min slot booked: ${cleanTruck} at ${outSlotWin}${selectedRo ? ` (${selectedRo.number})` : ''}.`
            : `Slot booking queued offline (${cmdId.slice(0, 8)}…) — syncing.`,
      });
      await refreshLists();
    } finally {
      setBusyKey(null);
    }
  }

  async function handleMarkArrived(pa: PreAdviceRow) {
    if (!activeDepotId || busyKey || !pa.container_no) return;
    setMsg(null);
    setBusyKey(`arrive-${pa.id}`);
    try {
      const cmdId = await syncSend(
        'gate.truck_arrived',
        {
          container_no: pa.container_no,
          iso_code: pa.iso_code || '22G1',
          owner_party_id: pa.line_id || null,
          truck_no: pa.truck_no || null,
          driver_name: pa.driver_name || '',
          driver_mobile: pa.driver_mobile || null,
          pre_advice_id: pa.id,
          gate: 'Gate 1',
          lane: 'Lane 1',
        },
        { depotId: activeDepotId }
      );
      void drain();

      const res = await waitForOutboxResult(cmdId);
      if (res?.state === 'needs_attention' || res?.state === 'rejected') {
        setMsg({
          kind: 'err',
          text: res.last_error ?? 'Could not mark truck as arrived.',
        });
        return;
      }

      setMsg({
        kind: 'ok',
        text: `${pa.truck_no || formatContainerNo(pa.container_no)} added to Survey Lane queue — ready for Desk or Surveyor phone.`,
      });
      await refreshLists();
    } finally {
      setBusyKey(null);
    }
  }

  async function handleCancel(id: string) {
    if (!activeDepotId || busyKey) return;
    setMsg(null);
    setBusyKey(`cancel-${id}`);
    try {
      const cmdId = await syncSend('preadvice.cancel', { id }, { depotId: activeDepotId });
      void drain();
      const res = await waitForOutboxResult(cmdId);
      if (res?.state === 'needs_attention' || res?.state === 'rejected') {
        setMsg({
          kind: 'err',
          text: res.last_error ?? 'Could not cancel pre-advice.',
        });
        return;
      }
      setMsg({ kind: 'ok', text: 'Pre-advice cancelled.' });
      await refreshLists();
    } finally {
      setBusyKey(null);
    }
  }

  if (paQuery.isLoading) return <PageSkeleton title="Pre-Advice & Gate Queue" />;
  if (paQuery.error) {
    return (
      <ErrorBanner
        message="Could not load pre-advices."
        onRetry={() => void paQuery.refetch()}
      />
    );
  }

  const returnPendingCount = rows.filter((r) => r.status === 'pending' && r.kind === 'return').length;
  const pickupPendingCount = rows.filter((r) => r.status === 'pending' && r.kind === 'pickup').length;

  return (
    <div className="space-y-4">
      {/* Header matching AI Studio PreAdvicePage */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold">Pre-Advice &amp; Gate Queue</h1>
          <p className="text-xs text-slate-500">
            Expected empty returns, 30-minute gate-out truck appointment slots, and live survey lane queue
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              setMsg(null);
              setPanel((p) => (p === 'return' ? 'none' : 'return'));
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900"
          >
            <Plus className="h-3.5 w-3.5" /> Add Gate-In Pre-Advice
          </button>
          <button
            type="button"
            onClick={() => {
              setMsg(null);
              setPanel((p) => (p === 'pickup' ? 'none' : 'pickup'));
            }}
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold hover:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-900"
          >
            + Book 30-Min Gate-Out Slot
          </button>
          <Link
            href="/gate-in"
            className="rounded-lg bg-[#E88B2A] px-3.5 py-2 text-xs font-semibold text-[#0A1628] hover:opacity-95"
          >
            Open Gate-In Desk
          </Link>
        </div>
      </div>

      {/* Feedback Banner */}
      {msg && (
        <div
          className={`flex items-center gap-2 rounded-xl border p-3 text-xs ${
            msg.kind === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-200'
              : 'border-red-200 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/30 dark:text-red-200'
          }`}
        >
          {msg.kind === 'ok' ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          ) : (
            <AlertTriangle className="h-4 w-4 shrink-0" />
          )}
          <span>{msg.text}</span>
        </div>
      )}

      {/* Book 30-Min Gate-Out Slot Form (exact AI Studio flow) */}
      {panel === 'pickup' && (
        <form
          onSubmit={handleBookGateOutSlot}
          className="space-y-3 rounded-xl border border-[#E88B2A] bg-white p-4 text-xs dark:bg-slate-900"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">Book 30-Min Gate-Out Appointment Slot</h2>
            <button
              type="button"
              onClick={() => setPanel('none')}
              className="text-slate-400 hover:text-slate-600"
            >
              Close
            </button>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="mb-1 block text-slate-500">Release Order *</label>
              <select
                value={roId || openReleaseOrders[0]?.id || ''}
                onChange={(e) => setRoId(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 dark:border-slate-700 dark:bg-slate-800"
              >
                {openReleaseOrders.length === 0 ? (
                  <option value="">No open Release Orders</option>
                ) : (
                  openReleaseOrders.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.number} {r.booking_no ? `(${r.booking_no})` : ''}
                    </option>
                  ))
                )}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-slate-500">Truck No. *</label>
              <input
                required
                value={outTruck}
                onChange={(e) => setOutTruck(e.target.value.toUpperCase())}
                placeholder="e.g. XX-00-XX-0000"
                className="font-mono-code h-10 w-full rounded-lg border border-slate-300 bg-transparent px-2.5 dark:border-slate-700"
              />
            </div>
            <div>
              <label className="mb-1 block text-slate-500">30-Min Slot Window</label>
              <select
                value={outSlotWin}
                onChange={(e) => setOutSlotWin(e.target.value)}
                className="font-mono-code h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 dark:border-slate-700 dark:bg-slate-800"
              >
                {APPOINTMENT_SLOTS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-slate-500">Container No. (optional)</label>
              <input
                value={outContainer}
                onChange={(e) => setOutContainer(e.target.value.toUpperCase())}
                placeholder="Assign at gate"
                className="font-mono-code h-10 w-full rounded-lg border border-slate-300 bg-transparent px-2.5 dark:border-slate-700"
              />
              {outIso && outContainer.trim().length >= 10 && (
                <p className={`mt-0.5 text-[10px] ${outIso.valid ? 'text-emerald-700' : 'text-red-600'}`}>
                  {outIso.message}
                </p>
              )}
            </div>
            <div>
              <label className="mb-1 block text-slate-500">Driver Name</label>
              <input
                value={outDriverName}
                onChange={(e) => setOutDriverName(e.target.value)}
                placeholder="Appointed Driver"
                className="h-10 w-full rounded-lg border border-slate-300 bg-transparent px-2.5 dark:border-slate-700"
              />
            </div>
            <div>
              <label className="mb-1 block text-slate-500">Driver Mobile</label>
              <input
                value={outDriverMobile}
                onChange={(e) => setOutDriverMobile(e.target.value)}
                placeholder="+91 98250 11882"
                className="font-mono-code h-10 w-full rounded-lg border border-slate-300 bg-transparent px-2.5 dark:border-slate-700"
              />
            </div>
            <div className="flex items-end sm:col-span-2">
              <button
                type="submit"
                disabled={busyKey === 'create-pickup'}
                className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-[#0A1628] px-4 font-semibold text-white hover:opacity-95 disabled:opacity-50 dark:bg-[#E88B2A] dark:text-[#0A1628]"
              >
                {busyKey === 'create-pickup' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Confirm Appointment
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Add Gate-In (Empty Return) Pre-Advice Form */}
      {panel === 'return' && (
        <form
          onSubmit={handleCreateReturn}
          className="space-y-3 rounded-xl border border-[#0A1628]/40 bg-white p-4 text-xs dark:border-slate-700 dark:bg-slate-900"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">Add Expected Empty Return (Gate-In Pre-Advice)</h2>
            <button
              type="button"
              onClick={() => setPanel('none')}
              className="text-slate-400 hover:text-slate-600"
            >
              Close
            </button>
          </div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label className="mb-1 block text-slate-500">Container No. *</label>
              <input
                required
                value={containerNo}
                onChange={(e) => setContainerNo(e.target.value.toUpperCase())}
                placeholder="MSCU4829104"
                className="font-mono-code h-10 w-full rounded-lg border border-slate-300 bg-transparent px-2.5 dark:border-slate-700"
              />
              {containerNo.length >= 10 && (
                <p className={`mt-0.5 text-[10px] ${iso.valid ? 'text-emerald-700' : 'text-red-600'}`}>
                  {iso.message}
                </p>
              )}
            </div>
            <div>
              <label className="mb-1 block text-slate-500">ISO Type</label>
              <select
                value={isoCode}
                onChange={(e) => setIsoCode(e.target.value)}
                className="font-mono-code h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 dark:border-slate-700 dark:bg-slate-800"
              >
                {containerTypes.length > 0 ? (
                  containerTypes.map((ct) => (
                    <option key={ct.iso_code} value={ct.iso_code}>
                      {ct.iso_code} ({ct.size_ft}&apos; {ct.type_group})
                    </option>
                  ))
                ) : (
                  <>
                    <option value="22G1">22G1 (20&apos; GP)</option>
                    <option value="45G1">45G1 (40&apos; HC)</option>
                    <option value="45R1">45R1 (40&apos; RF)</option>
                  </>
                )}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-slate-500">Truck No.</label>
              <input
                value={truckNo}
                onChange={(e) => setTruckNo(e.target.value.toUpperCase())}
                placeholder="e.g. XX00XX0000"
                className="font-mono-code h-10 w-full rounded-lg border border-slate-300 bg-transparent px-2.5 dark:border-slate-700"
              />
            </div>
            <div>
              <label className="mb-1 block text-slate-500">Slot Window</label>
              <select
                value={returnSlotWin}
                onChange={(e) => setReturnSlotWin(e.target.value)}
                className="font-mono-code h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 dark:border-slate-700 dark:bg-slate-800"
              >
                {APPOINTMENT_SLOTS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-slate-500">Shipping Line</label>
              <select
                value={lineId}
                onChange={(e) => setLineId(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="">Optional</option>
                {lines.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-slate-500">Driver Name</label>
              <input
                value={driverName}
                onChange={(e) => setDriverName(e.target.value)}
                placeholder="Driver name"
                className="h-10 w-full rounded-lg border border-slate-300 bg-transparent px-2.5 dark:border-slate-700"
              />
            </div>
            <div>
              <label className="mb-1 block text-slate-500">Driver Mobile</label>
              <input
                value={driverMobile}
                onChange={(e) => setDriverMobile(e.target.value)}
                placeholder="9825011223"
                className="font-mono-code h-10 w-full rounded-lg border border-slate-300 bg-transparent px-2.5 dark:border-slate-700"
              />
            </div>
            <div>
              <label className="mb-1 block text-slate-500">Return Ref / BL / DO</label>
              <input
                value={returnRef}
                onChange={(e) => setReturnRef(e.target.value.toUpperCase())}
                placeholder="DO-MSC-2612-101"
                className="font-mono-code h-10 w-full rounded-lg border border-slate-300 bg-transparent px-2.5 dark:border-slate-700"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block text-slate-500">Importer / Transporter</label>
              <select
                value={partyId}
                onChange={(e) => setPartyId(e.target.value)}
                className="h-10 w-full rounded-lg border border-slate-300 bg-white px-2.5 dark:border-slate-700 dark:bg-slate-800"
              >
                <option value="">Optional</option>
                {otherParties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-end sm:col-span-2">
              <button
                type="submit"
                disabled={busyKey === 'create-return'}
                className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-[#0A1628] px-4 font-semibold text-white hover:opacity-95 disabled:opacity-50 dark:bg-[#E88B2A] dark:text-[#0A1628]"
              >
                {busyKey === 'create-return' ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Plus className="h-3.5 w-3.5" />
                )}
                Save Pre-Advice
              </button>
            </div>
          </div>
        </form>
      )}

      {/* Live Survey Lane Queue */}
      <div className="rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="inline-flex items-center gap-2 text-sm font-semibold">
            <CalendarClock className="h-4 w-4 text-[#E88B2A]" />
            Waiting at Survey Lane ({queue.length})
          </h2>
          {queue.length >= queueThreshold && (
            <span className="rounded-md border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
              Queue busy ({queue.length} waiting) — Quick Survey recommended
            </span>
          )}
        </div>
        {queue.length === 0 ? (
          <p className="py-3 text-center text-xs text-slate-400">
            No trucks currently waiting for survey. Click <strong>Arrive</strong> on any pending Gate-In pre-advice below to push it here for Desk or Surveyor mobile.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {queue.map((q) => (
              <div
                key={q.visit_id}
                className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-[#F9F7F3] p-3 text-xs dark:border-slate-700 dark:bg-slate-800/60"
              >
                <div className="min-w-0">
                  <div className="font-mono-code font-bold">{formatContainerNo(q.container_no)}</div>
                  <div className="truncate text-[11px] text-slate-500">
                    {q.in_truck || '—'} · {q.line_name ?? '—'} · {q.wait_minutes ?? 0}m wait
                  </div>
                </div>
                <Link
                  href={`/gate-in?visit=${encodeURIComponent(q.visit_id)}`}
                  className="shrink-0 rounded-lg bg-[#0A1628] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:opacity-90"
                >
                  Open
                </Link>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Direction Filter Tabs + Search (AI Studio parity) */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-2">
          {(
            [
              { key: 'all', label: `All (${rows.length})` },
              { key: 'return', label: `Gate-In (${returnPendingCount} expected)` },
              { key: 'pickup', label: `Gate-Out (${pickupPendingCount} booked)` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setDirFilter(tab.key)}
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium ${
                dirFilter === tab.key
                  ? 'border-[#0A1628] bg-[#0A1628] text-white'
                  : 'border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search truck, container, RO…"
            className="h-9 w-full rounded-lg border border-[#E2DBD0] bg-white pl-8 pr-3 text-xs outline-none focus:border-[#0A1628] dark:border-slate-700 dark:bg-slate-900"
          />
        </div>
      </div>

      {/* Pre-Advice & Appointment Table (AI Studio columns + real actions) */}
      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        {filtered.length === 0 ? (
          <EmptyTableState
            title="No pre-advices match"
            description="Add an expected Empty Return or book a 30-min Gate-Out slot above."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="p-2.5 font-semibold">Direction</th>
                  <th className="p-2.5 font-semibold">Truck</th>
                  <th className="p-2.5 font-semibold">Container</th>
                  <th className="p-2.5 font-semibold">Line / Type</th>
                  <th className="p-2.5 font-semibold">Party / Ref</th>
                  <th className="p-2.5 font-semibold">Slot Window</th>
                  <th className="p-2.5 font-semibold">Status</th>
                  <th className="p-2.5 font-semibold">Created (IST)</th>
                  <th className="p-2.5 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filtered.map((r) => {
                  const isReturn = r.kind === 'return';
                  const statusLabel =
                    r.status === 'pending'
                      ? 'Expected'
                      : r.status === 'used'
                        ? 'Arrived'
                        : 'Cancelled';
                  return (
                    <tr key={r.id} className="hover:bg-amber-50/40 dark:hover:bg-slate-800/40">
                      <td className="p-2.5 font-semibold">
                        <span
                          className={`inline-flex items-center rounded px-2 py-0.5 text-[11px] font-semibold ${
                            isReturn
                              ? 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300'
                              : 'bg-sky-50 text-sky-800 dark:bg-sky-950/40 dark:text-sky-300'
                          }`}
                        >
                          {isReturn ? 'Gate-In' : 'Gate-Out'}
                        </span>
                      </td>
                      <td className="font-mono-code p-2.5 font-medium">{r.truck_no ?? '—'}</td>
                      <td className="font-mono-code p-2.5 font-semibold">
                        {r.container_no ? (
                          formatContainerNo(r.container_no)
                        ) : (
                          <span className="font-sans font-normal text-slate-400">Assign at gate</span>
                        )}
                      </td>
                      <td className="p-2.5">
                        {r.line?.short_name ?? r.line?.name ?? '—'}
                        {r.iso_code ? ` · ${r.iso_code}` : ''}
                      </td>
                      <td className="p-2.5">
                        <div>{r.party?.short_name ?? r.party?.name ?? '—'}</div>
                        {(r.ro_number || r.return_ref) && (
                          <div className="font-mono-code text-[10px] text-slate-500">
                            {r.ro_number || r.return_ref}
                          </div>
                        )}
                      </td>
                      <td className="font-mono-code p-2.5 text-slate-600 dark:text-slate-300">
                        {r.slot_window ?? '—'}
                      </td>
                      <td className="p-2.5">
                        <StatusChip status={r.status === 'pending' ? 'Waiting' : r.status === 'used' ? 'Available' : 'Cancelled'} />
                        <span className="sr-only">{statusLabel}</span>
                      </td>
                      <td className="font-mono-code p-2.5 text-slate-500">
                        {formatIstDateTime(r.created_at)}
                      </td>
                      <td className="p-2.5 text-right">
                        {r.status === 'pending' ? (
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            {isReturn && r.container_no && (
                              <button
                                type="button"
                                disabled={busyKey === `arrive-${r.id}`}
                                onClick={() => void handleMarkArrived(r)}
                                className="inline-flex items-center gap-1 rounded-md border border-[#0A1628]/30 bg-white px-2 py-1 text-[11px] font-semibold text-[#0A1628] hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-100"
                              >
                                {busyKey === `arrive-${r.id}` ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Truck className="h-3 w-3" />
                                )}
                                Arrive
                              </button>
                            )}
                            {isReturn ? (
                              <Link
                                href={`/gate-in?preadvice=${encodeURIComponent(r.id)}`}
                                className="rounded-md bg-[#E88B2A] px-2.5 py-1 text-[11px] font-semibold text-[#0A1628] hover:opacity-95"
                              >
                                Use
                              </Link>
                            ) : (
                              <Link
                                href={`/gate-out?preadvice=${encodeURIComponent(r.id)}`}
                                className="rounded-md bg-[#0A1628] px-2.5 py-1 text-[11px] font-semibold text-white hover:opacity-90"
                              >
                                Process
                              </Link>
                            )}
                            <button
                              type="button"
                              disabled={busyKey === `cancel-${r.id}`}
                              onClick={() => void handleCancel(r.id)}
                              className="inline-flex items-center gap-1 rounded-md border border-red-200 px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                            >
                              <XCircle className="h-3 w-3" /> Cancel
                            </button>
                          </div>
                        ) : r.used_visit_id ? (
                          <Link
                            href={`/containers/${encodeURIComponent(r.used_visit_id)}`}
                            className="text-[11px] font-semibold text-[#B5630F] hover:underline"
                          >
                            View Visit
                          </Link>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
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
