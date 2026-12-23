'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { Calculator, Link2, Plus } from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { StatusChip } from '@/components/ui/status-chip';
import { useContracts, useGateMasters, useTariffsData } from '@/lib/data';
import { formatIstDate, istDateKey } from '@/lib/domain/dates';
import { formatInrFromPaise } from '@/lib/domain/money';
import { syncSend } from '@/lib/sync';

function parseRupeesToPaise(raw: string): number | null {
  const cleaned = raw.trim().replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  const [rupeesPart = '0', paisePart = ''] = cleaned.split('.');
  return Number(rupeesPart) * 100 + Number(paisePart.padEnd(2, '0'));
}

type TariffKind = 'cash' | 'contract' | 'party';
type RateUnit = 'per_box' | 'per_day' | 'per_teu' | 'per_hour' | 'per_move';
type BillTo = 'line' | 'party' | 'transporter';
type PartyRelation = 'line' | 'consignee_of_line' | 'exporter' | 'transporter';

export default function TariffMasterPage() {
  const { activeDepotId } = useDepotSession();
  const tariffsQuery = useTariffsData(activeDepotId);
  const mastersQuery = useGateMasters(activeDepotId);
  const contractsQuery = useContracts(activeDepotId);

  const [tariffName, setTariffName] = useState('');
  const [tariffKind, setTariffKind] = useState<TariffKind>('cash');
  const [tariffPartyId, setTariffPartyId] = useState('');
  const [tariffContractId, setTariffContractId] = useState('');

  const [rateTariffId, setRateTariffId] = useState('');
  const [chargeCode, setChargeCode] = useState('LOLO_IN');
  const [sizeType, setSizeType] = useState('22G1');
  const [slabFrom, setSlabFrom] = useState('1');
  const [slabTo, setSlabTo] = useState('');
  const [rateRupees, setRateRupees] = useState('');
  const [unit, setUnit] = useState<RateUnit>('per_box');
  const [sac, setSac] = useState('996719');
  const [gstPct, setGstPct] = useState('18');
  const [billTo, setBillTo] = useState<BillTo>('line');
  const [validFrom, setValidFrom] = useState(() => istDateKey());

  const [linkPartyId, setLinkPartyId] = useState('');
  const [linkRelation, setLinkRelation] = useState<PartyRelation>('line');
  const [linkForLineId, setLinkForLineId] = useState('');
  const [linkTariffId, setLinkTariffId] = useState('');
  const [linkPriority, setLinkPriority] = useState('100');

  const [note, setNote] = useState<string | null>(null);
  const [errMsg, setErrMsg] = useState<string | null>(null);

  const tariffs = useMemo(() => tariffsQuery.data?.tariffs ?? [], [tariffsQuery.data]);
  const rates = useMemo(() => tariffsQuery.data?.rates ?? [], [tariffsQuery.data]);
  const links = useMemo(() => tariffsQuery.data?.links ?? [], [tariffsQuery.data]);
  const parties = mastersQuery.data?.parties ?? [];
  const contracts = contractsQuery.data ?? [];

  const tariffNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of tariffs) map.set(t.id, t.name);
    return map;
  }, [tariffs]);

  async function handleCreateTariff(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !tariffName.trim()) return;
    setErrMsg(null);
    await syncSend(
      'tariff.create',
      {
        name: tariffName.trim(),
        kind: tariffKind,
        ...(tariffPartyId ? { party_id: tariffPartyId } : {}),
        ...(tariffContractId ? { contract_id: tariffContractId } : {}),
      },
      { depotId: activeDepotId }
    );
    setTariffName('');
    setNote('Tariff creation queued on device.');
  }

  async function handleAddRate(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !rateTariffId) return;
    const ratePaise = parseRupeesToPaise(rateRupees);
    if (ratePaise === null || ratePaise < 0) {
      setErrMsg('Enter a valid non-negative rate in rupees (e.g. 950.00).');
      return;
    }
    setErrMsg(null);
    await syncSend(
      'tariff.add_rate',
      {
        tariff_id: rateTariffId,
        charge_code: chargeCode.trim().toUpperCase(),
        size_type: sizeType.trim().toUpperCase(),
        slab_from_day: Number(slabFrom) || 1,
        ...(slabTo.trim() ? { slab_to_day: Number(slabTo) } : {}),
        rate_paise: ratePaise,
        unit,
        sac: sac.trim() || '996719',
        gst_pct: Number(gstPct) || 18,
        bill_to: billTo,
        valid_from: validFrom,
      },
      { depotId: activeDepotId }
    );
    setRateRupees('');
    setSlabTo('');
    setNote('Versioned tariff rate appended (existing rates remain immutable for audit).');
  }

  async function handleLinkParty(e: FormEvent) {
    e.preventDefault();
    if (!activeDepotId || !linkPartyId || !linkTariffId) return;
    setErrMsg(null);
    await syncSend(
      'tariff.link_party',
      {
        party_id: linkPartyId,
        relation: linkRelation,
        ...(linkForLineId ? { for_line_id: linkForLineId } : {}),
        tariff_id: linkTariffId,
        priority: Number(linkPriority) || 100,
      },
      { depotId: activeDepotId }
    );
    setNote('Party tariff link queued.');
  }

  if (tariffsQuery.isLoading) return <PageSkeleton title="Tariff Master" />;
  if (tariffsQuery.error) {
    return (
      <ErrorBanner
        message="Unable to load tariff master."
        onRetry={() => void tariffsQuery.refetch()}
      />
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-2xl font-bold">Tariff Master</h1>
        <p className="text-xs text-slate-500">
          Manage cash, contract, and party tariffs with append-only versioned rates (bigint paise) and priority-based party links
        </p>
      </div>

      {note && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
          {note}
        </div>
      )}
      {errMsg && <ErrorBanner message={errMsg} />}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <form
          onSubmit={handleCreateTariff}
          className="space-y-3 rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="text-sm font-semibold">Create Tariff</div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <input
              required
              value={tariffName}
              onChange={(e) => setTariffName(e.target.value)}
              placeholder="Tariff name (e.g. Standard Cash 2026)"
              className="h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs sm:col-span-2 dark:border-slate-700 dark:bg-slate-800"
            />
            <select
              value={tariffKind}
              onChange={(e) => setTariffKind(e.target.value as TariffKind)}
              className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="cash">Cash tariff</option>
              <option value="contract">Contract tariff</option>
              <option value="party">Party-specific tariff</option>
            </select>
            <select
              value={tariffPartyId}
              onChange={(e) => setTariffPartyId(e.target.value)}
              className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="">Party (optional)</option>
              {parties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.short_name ? `${p.short_name} — ${p.name}` : p.name}
                </option>
              ))}
            </select>
            <select
              value={tariffContractId}
              onChange={(e) => setTariffContractId(e.target.value)}
              className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs sm:col-span-2 dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="">Contract (optional)</option>
              {contracts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} ({c.party?.short_name ?? c.party?.name ?? 'Party'})
                </option>
              ))}
            </select>
          </div>
          <button
            type="submit"
            className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-[#0A1628] px-4 text-xs font-semibold text-white hover:opacity-95"
          >
            <Calculator className="h-3.5 w-3.5" />
            Create Tariff
          </button>
        </form>

        <form
          onSubmit={handleLinkParty}
          className="space-y-3 rounded-xl border border-[#E2DBD0] bg-white p-4 dark:border-slate-800 dark:bg-slate-900"
        >
          <div className="text-sm font-semibold">Link Party to Tariff</div>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <select
              required
              value={linkPartyId}
              onChange={(e) => setLinkPartyId(e.target.value)}
              className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="">Select party</option>
              {parties.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.short_name ? `${p.short_name} — ${p.name}` : p.name}
                </option>
              ))}
            </select>
            <select
              value={linkRelation}
              onChange={(e) => setLinkRelation(e.target.value as PartyRelation)}
              className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="line">Shipping Line</option>
              <option value="consignee_of_line">Consignee of Line</option>
              <option value="exporter">Exporter</option>
              <option value="transporter">Transporter</option>
            </select>
            <select
              required
              value={linkTariffId}
              onChange={(e) => setLinkTariffId(e.target.value)}
              className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="">Select tariff</option>
              {tariffs.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name} ({t.kind})
                </option>
              ))}
            </select>
            <input
              type="number"
              value={linkPriority}
              onChange={(e) => setLinkPriority(e.target.value)}
              placeholder="Priority (lower wins)"
              className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
            />
            <select
              value={linkForLineId}
              onChange={(e) => setLinkForLineId(e.target.value)}
              className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs sm:col-span-2 dark:border-slate-700 dark:bg-slate-800"
            >
              <option value="">For shipping line (optional, used for consignees)</option>
              {parties
                .filter((p) => p.kind === 'line')
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.short_name ? `${p.short_name} — ${p.name}` : p.name}
                  </option>
                ))}
            </select>
          </div>
          <button
            type="submit"
            className="inline-flex h-10 w-full items-center justify-center gap-1.5 rounded-lg bg-[#0A1628] px-4 text-xs font-semibold text-white hover:opacity-95"
          >
            <Link2 className="h-3.5 w-3.5" />
            Link Party
          </button>
        </form>
      </div>

      <form
        onSubmit={handleAddRate}
        className="grid grid-cols-1 gap-2.5 rounded-xl border border-[#E2DBD0] bg-white p-4 sm:grid-cols-2 lg:grid-cols-6 dark:border-slate-800 dark:bg-slate-900"
      >
        <div className="text-sm font-semibold sm:col-span-2 lg:col-span-6">
          Add Versioned Tariff Rate (Primary Action)
        </div>
        <select
          required
          value={rateTariffId}
          onChange={(e) => setRateTariffId(e.target.value)}
          className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs lg:col-span-2 dark:border-slate-700 dark:bg-slate-800"
        >
          <option value="">Select tariff</option>
          {tariffs.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name} ({t.kind})
            </option>
          ))}
        </select>
        <input
          required
          value={chargeCode}
          onChange={(e) => setChargeCode(e.target.value)}
          placeholder="Charge code (LOLO_IN)"
          className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs uppercase dark:border-slate-700 dark:bg-slate-800"
        />
        <input
          required
          value={sizeType}
          onChange={(e) => setSizeType(e.target.value)}
          placeholder="Size/Type (22G1, 45G1, ALL)"
          className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs uppercase dark:border-slate-700 dark:bg-slate-800"
        />
        <div className="grid grid-cols-2 gap-1.5">
          <input
            type="number"
            min={1}
            value={slabFrom}
            onChange={(e) => setSlabFrom(e.target.value)}
            placeholder="From day"
            className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2 text-xs dark:border-slate-700 dark:bg-slate-800"
          />
          <input
            type="number"
            min={1}
            value={slabTo}
            onChange={(e) => setSlabTo(e.target.value)}
            placeholder="To day"
            className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2 text-xs dark:border-slate-700 dark:bg-slate-800"
          />
        </div>
        <input
          required
          type="text"
          inputMode="decimal"
          value={rateRupees}
          onChange={(e) => setRateRupees(e.target.value)}
          placeholder="Rate (₹)"
          className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
        />
        <select
          value={unit}
          onChange={(e) => setUnit(e.target.value as RateUnit)}
          className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
        >
          <option value="per_box">per_box</option>
          <option value="per_day">per_day</option>
          <option value="per_teu">per_teu</option>
          <option value="per_hour">per_hour</option>
          <option value="per_move">per_move</option>
        </select>
        <input
          value={sac}
          onChange={(e) => setSac(e.target.value)}
          placeholder="SAC"
          className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
        />
        <input
          type="number"
          min={0}
          max={28}
          step="0.5"
          value={gstPct}
          onChange={(e) => setGstPct(e.target.value)}
          placeholder="GST %"
          className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
        />
        <select
          value={billTo}
          onChange={(e) => setBillTo(e.target.value as BillTo)}
          className="h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
        >
          <option value="line">Bill to: line</option>
          <option value="party">Bill to: party</option>
          <option value="transporter">Bill to: transporter</option>
        </select>
        <input
          required
          type="date"
          value={validFrom}
          onChange={(e) => setValidFrom(e.target.value)}
          aria-label="Valid from"
          className="font-mono-code h-10 rounded-lg border border-[#E2DBD0] bg-white px-2.5 text-xs dark:border-slate-700 dark:bg-slate-800"
        />
        <button
          type="submit"
          className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-[#E88B2A] px-4 text-xs font-semibold text-[#0A1628] hover:bg-[#d67d20]"
        >
          <Plus className="h-3.5 w-3.5" />
          Add Rate
        </button>
      </form>

      <div className="overflow-hidden rounded-xl border border-[#E2DBD0] bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="border-b border-[#E2DBD0] px-4 py-3 text-sm font-semibold dark:border-slate-800">
          Tariffs ({tariffs.length})
        </div>
        {tariffs.length === 0 ? (
          <EmptyTableState title="No tariffs configured yet" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2 font-semibold">Name</th>
                  <th className="px-3 py-2 font-semibold">Kind</th>
                  <th className="px-3 py-2 font-semibold">Party</th>
                  <th className="px-3 py-2 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {tariffs.map((t) => (
                  <tr key={t.id}>
                    <td className="px-3 py-2 font-medium">{t.name}</td>
                    <td className="px-3 py-2 uppercase">{t.kind}</td>
                    <td className="px-3 py-2 text-slate-600 dark:text-slate-300">
                      {t.party?.name ?? 'All'}
                    </td>
                    <td className="px-3 py-2">
                      <StatusChip status={t.active ? 'active' : 'cancelled'} />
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
          Tariff Rates ({rates.length})
        </div>
        {rates.length === 0 ? (
          <EmptyTableState title="No tariff rates added yet" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2 font-semibold">Tariff</th>
                  <th className="px-3 py-2 font-semibold">Charge</th>
                  <th className="px-3 py-2 font-semibold">Size/Type</th>
                  <th className="px-3 py-2 font-semibold">Slab (Days)</th>
                  <th className="px-3 py-2 text-right font-semibold">Rate</th>
                  <th className="px-3 py-2 font-semibold">Unit</th>
                  <th className="px-3 py-2 font-semibold">SAC / GST</th>
                  <th className="px-3 py-2 font-semibold">Bill To</th>
                  <th className="px-3 py-2 font-semibold">Valid From</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {rates.map((r) => (
                  <tr key={r.id}>
                    <td className="px-3 py-2 font-medium">
                      {tariffNameById.get(r.tariff_id) ?? r.tariff_id.slice(0, 8)}
                    </td>
                    <td className="font-mono-code px-3 py-2 font-semibold">{r.charge_code}</td>
                    <td className="font-mono-code px-3 py-2">{r.size_type}</td>
                    <td className="font-mono-code px-3 py-2">
                      {r.slab_from_day}–{r.slab_to_day ?? '∞'}
                    </td>
                    <td className="font-mono-code px-3 py-2 text-right font-semibold tabular-nums">
                      {formatInrFromPaise(r.rate_paise)}
                    </td>
                    <td className="font-mono-code px-3 py-2">{r.unit}</td>
                    <td className="font-mono-code px-3 py-2">
                      {r.sac} · {r.gst_pct}%
                    </td>
                    <td className="px-3 py-2 uppercase">{r.bill_to}</td>
                    <td className="font-mono-code px-3 py-2 text-slate-500">
                      {formatIstDate(r.valid_from)}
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
          Party Tariff Links ({links.length})
        </div>
        {links.length === 0 ? (
          <EmptyTableState title="No party tariff links yet" />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#E2DBD0] bg-slate-50 dark:border-slate-800 dark:bg-slate-800/70">
                <tr>
                  <th className="px-3 py-2 font-semibold">Party</th>
                  <th className="px-3 py-2 font-semibold">Relation</th>
                  <th className="px-3 py-2 font-semibold">Tariff</th>
                  <th className="px-3 py-2 text-right font-semibold">Priority</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {links.map((lk) => (
                  <tr key={lk.id}>
                    <td className="px-3 py-2 font-medium">{lk.party?.name ?? '—'}</td>
                    <td className="font-mono-code px-3 py-2">{lk.relation}</td>
                    <td className="px-3 py-2">{lk.tariff?.name ?? '—'}</td>
                    <td className="font-mono-code px-3 py-2 text-right tabular-nums">
                      {lk.priority}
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
