'use client';

import React, { useMemo } from 'react';
import { Camera, Compass, Layers, Truck, Wrench, X } from 'lucide-react';
import type {
  SlotStackRow,
  YardAreaRow,
  YardBlockRow,
  YardFeatureRow,
  YardLayoutRow,
} from '@/lib/data/types';
import { resolveAreaSizeFt } from './yard-layout-svg';

interface PlanInfoPanelProps {
  layout: YardLayoutRow;
  blocks: YardBlockRow[];
  features: YardFeatureRow[];
  areas: YardAreaRow[];
  slots: SlotStackRow[];
  onClose: () => void;
  onFocusBlock: (blockCode: string) => void;
}

export const PlanInfoPanel: React.FC<PlanInfoPanelProps> = ({
  layout,
  blocks,
  features,
  areas,
  slots,
  onClose,
  onFocusBlock,
}) => {
  const cameras = useMemo(() => {
    return features
      .filter((f) => f.kind === 'camera')
      .map((f) => {
        const g = f.geom as Record<string, unknown>;
        return {
          id: String(g.id ?? f.name ?? ''),
          role: String(g.role ?? ''),
          fov: Number(g.fov_deg ?? 0),
          range: Number(g.range_m ?? 0),
        };
      });
  }, [features]);

  const routeNote = useMemo(() => {
    const r = features.find((f) => f.kind === 'route');
    const note = (r?.geom as { main_note?: unknown } | undefined)?.main_note;
    return typeof note === 'string' ? note : null;
  }, [features]);

  const mnrSpotsObj = useMemo(() => {
    const row = features.find((f) => f.kind === 'structure');
    return ((row?.geom as Record<string, unknown> | undefined)?.mnr_spots ?? {}) as Record<
      string,
      Record<string, unknown>
    >;
  }, [features]);

  const stats = useMemo(() => {
    const byBlock = new Map<string, { inYard: number; cap: number; sizeFt: number }>();
    let totalCap = 0;
    let totalTeuCap = 0;
    let cap20 = 0;
    let cap40 = 0;
    let slots20 = 0;
    let slots40 = 0;
    let inYard20 = 0;
    let inYard40 = 0;

    for (const b of blocks) {
      const tiers = b.max_tiers || layout.default_max_tiers || 2;
      const gSlots = b.bays_count * b.rows_count;
      const cap = gSlots * tiers;
      byBlock.set(b.code, { inYard: 0, cap, sizeFt: b.size_ft });
      totalCap += cap;
      totalTeuCap += b.size_ft >= 40 ? cap * 2 : cap;
      if (b.size_ft >= 40) {
        slots40 += gSlots;
        cap40 += cap;
      } else {
        slots20 += gSlots;
        cap20 += cap;
      }
    }

    for (const s of slots) {
      const row = byBlock.get(s.block_code);
      if (row) row.inYard += s.height;
      if (s.size_ft >= 40) inYard40 += s.height;
      else inYard20 += s.height;
    }

    const totalInYard = inYard20 + inYard40;
    const totalTeuInYard = inYard20 + inYard40 * 2;
    const blocks20 = blocks.filter((b) => b.size_ft < 40).map((b) => b.code).join(' ');
    const blocks40 = blocks.filter((b) => b.size_ft >= 40).map((b) => b.code).join(' ');

    return {
      byBlock,
      groundSlots: slots20 + slots40,
      slots20,
      slots40,
      cap20,
      cap40,
      totalCap,
      totalTeuCap,
      inYard20,
      inYard40,
      totalInYard,
      totalTeuInYard,
      blocks20,
      blocks40,
    };
  }, [blocks, slots, layout.default_max_tiers]);

  const fillPct = stats.totalCap > 0 ? Math.round((stats.totalInYard / stats.totalCap) * 100) : 0;

  return (
    <aside className="absolute bottom-0 right-0 top-0 z-40 flex w-[360px] max-w-[92vw] flex-col overflow-hidden border-l border-[#E3E5E9] bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#E3E5E9] px-4 py-3 dark:border-slate-800">
        <div className="min-w-0">
          <h3 className="truncate text-sm font-bold text-[#0A1628] dark:text-white">
            Plan info · v{layout.version}
          </h3>
          <p className="truncate text-[11px] text-slate-500">
            {layout.name}
            {layout.plot_w_m && layout.plot_l_m ? ` · ${layout.plot_w_m} m × ${layout.plot_l_m} m` : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          title="Close Plan info"
          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
        {/* Capacity */}
        <section className="space-y-2 rounded-xl border border-[#E3E5E9] bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/60">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100">
              <Layers className="h-3.5 w-3.5 text-[#E88B2A]" />
              <span>Capacity</span>
            </div>
            <span className="font-mono-code text-[11px] font-semibold text-slate-500">
              {fillPct}% full · max {layout.default_max_tiers}T
            </span>
          </div>
          <div className="flex items-baseline justify-between font-mono-code">
            <span className="text-lg font-bold text-[#0A1628] dark:text-white">
              {stats.totalCap} boxes · {stats.totalTeuCap} TEU
            </span>
            <span className="text-[11px] text-slate-500">{stats.groundSlots} slots</span>
          </div>
          <div className="grid grid-cols-2 gap-2 pt-1">
            <div className="rounded-lg border border-[#E3E5E9] bg-white p-2 dark:border-slate-700 dark:bg-slate-900">
              <div className="text-[11px] text-slate-500">In yard now</div>
              <div className="font-mono-code font-bold text-slate-900 dark:text-white">
                {stats.totalInYard} boxes · {stats.totalTeuInYard} TEU
              </div>
            </div>
            <div className="rounded-lg border border-[#E3E5E9] bg-white p-2 dark:border-slate-700 dark:bg-slate-900">
              <div className="text-[11px] text-slate-500">Free now</div>
              <div className="font-mono-code font-bold text-emerald-700 dark:text-emerald-400">
                {stats.totalCap - stats.totalInYard} boxes · {stats.totalTeuCap - stats.totalTeuInYard} TEU
              </div>
            </div>
          </div>
          <div className="space-y-1 pt-1 text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
            <div>
              <strong>20 ft:</strong> {stats.slots20} slots = {stats.cap20} boxes
              {stats.blocks20 ? ` · blocks ${stats.blocks20}` : ''}
              <span className="ml-1 font-mono-code text-slate-500">
                ({stats.inYard20} in / {stats.cap20 - stats.inYard20} free)
              </span>
            </div>
            <div>
              <strong>40 ft:</strong> {stats.slots40} slots = {stats.cap40} boxes ({stats.cap40 * 2} TEU)
              {stats.blocks40 ? ` · blocks ${stats.blocks40}` : ''}
              <span className="ml-1 font-mono-code text-slate-500">
                ({stats.inYard40} in / {stats.cap40 - stats.inYard40} free)
              </span>
            </div>
            {areas.length > 0 && (
              <div className="text-slate-500">
                Plus MNR:{' '}
                {areas
                  .map((a) => `${a.code} (${resolveAreaSizeFt(a, mnrSpotsObj)} ft)`)
                  .join(', ')}{' '}
                (not counted in storage capacity).
              </div>
            )}
          </div>
        </section>

        {/* Block schedule */}
        <section className="space-y-1.5">
          <div className="font-semibold text-slate-800 dark:text-slate-100">
            Block schedule (click row to zoom)
          </div>
          <div className="overflow-hidden rounded-xl border border-[#E3E5E9] dark:border-slate-700">
            <table className="w-full border-collapse text-[11px]">
              <thead className="bg-slate-50 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                <tr>
                  <th className="px-2 py-1.5 text-left font-semibold">Blk</th>
                  <th className="px-1 py-1.5 text-left font-semibold">Size</th>
                  <th className="px-1 py-1.5 text-left font-semibold">B×R×T</th>
                  <th className="px-1 py-1.5 text-right font-semibold">Cap</th>
                  <th className="px-1 py-1.5 text-right font-semibold">In</th>
                  <th className="px-2 py-1.5 text-right font-semibold">Free</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E3E5E9] dark:divide-slate-800">
                {blocks.map((b) => {
                  const st = stats.byBlock.get(b.code) ?? { inYard: 0, cap: 0, sizeFt: b.size_ft };
                  const free = Math.max(0, st.cap - st.inYard);
                  const pct = st.cap > 0 ? Math.min(100, Math.round((st.inYard / st.cap) * 100)) : 0;
                  return (
                    <tr
                      key={b.id}
                      onClick={() => onFocusBlock(b.code)}
                      title={`Block ${b.code} · ${b.use_note || b.purpose} · ${b.served_from}`}
                      className="cursor-pointer transition-colors hover:bg-amber-50 dark:hover:bg-amber-950/30"
                    >
                      <td className="px-2 py-1.5 font-mono-code font-bold text-[#0A1628] dark:text-white">
                        {b.code}
                      </td>
                      <td className="px-1 py-1.5 font-mono-code">{b.size_ft}&apos;</td>
                      <td className="px-1 py-1.5 font-mono-code text-slate-500">
                        {b.bays_count}×{b.rows_count}×{b.max_tiers || layout.default_max_tiers}
                      </td>
                      <td className="px-1 py-1.5 text-right font-mono-code">{st.cap}</td>
                      <td className="px-1 py-1.5 text-right font-mono-code font-semibold">
                        <div>{st.inYard}</div>
                        <div className="mt-0.5 h-1 w-10 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700 ml-auto">
                          <div className="h-full rounded-full bg-[#E88B2A]" style={{ width: `${pct}%` }} />
                        </div>
                      </td>
                      <td className="px-2 py-1.5 text-right font-mono-code text-emerald-700 dark:text-emerald-400">
                        {free}
                      </td>
                    </tr>
                  );
                })}
                <tr className="bg-slate-50 font-bold dark:bg-slate-800">
                  <td className="px-2 py-1.5" colSpan={3}>
                    Total
                  </td>
                  <td className="px-1 py-1.5 text-right font-mono-code">{stats.totalCap}</td>
                  <td className="px-1 py-1.5 text-right font-mono-code">{stats.totalInYard}</td>
                  <td className="px-2 py-1.5 text-right font-mono-code text-emerald-700 dark:text-emerald-400">
                    {stats.totalCap - stats.totalInYard}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        {/* Location ID explainer */}
        <section className="space-y-1.5 rounded-xl border border-[#E3E5E9] bg-slate-50 p-3 dark:border-slate-700 dark:bg-slate-800/60">
          <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100">
            <Compass className="h-3.5 w-3.5 text-[#E88B2A]" />
            <span>Location ID</span>
          </div>
          <div className="font-mono-code text-base font-bold text-[#0A1628] dark:text-[#E88B2A]">
            A-03-02-2
          </div>
          <div className="text-[11px] text-slate-600 dark:text-slate-300">
            Block A · Bay 03 · Row 02 · Tier 2. Bay 01 starts at the north (NS) or west (EW) end. Row 01 is always closest to the aisle worked by the ECH.
          </div>
        </section>

        {/* Lift machine */}
        <section className="space-y-1 rounded-xl border border-[#E3E5E9] p-3 dark:border-slate-700">
          <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100">
            <Wrench className="h-3.5 w-3.5 text-[#E88B2A]" />
            <span>Lift machine</span>
          </div>
          <div className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
            9–10 t ECH, side-lift spreader (Kalmar DCG90 class), 1 unit + 1 on hire.
            <br />
            Right-angle aisle: <strong className="font-mono-code">10.85 m</strong> for 20 ft,{' '}
            <strong className="font-mono-code">14.33 m</strong> for 40 ft.
          </div>
        </section>

        {/* Truck flow */}
        <section className="space-y-1 rounded-xl border border-[#E3E5E9] p-3 dark:border-slate-700">
          <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100">
            <Truck className="h-3.5 w-3.5 text-[#2F6FDB]" />
            <span>Truck flow</span>
          </div>
          <div className="text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
            {routeNote ??
              'One-way loop: Gate IN → Survey & Photo Bay → Aisle 1 (north) → North road (east) → Aisle 2 (south) → South road (west) → Gate OUT.'}
            <br />
            <strong>No truck parking inside:</strong> trucks wait outside on the approach road.
          </div>
        </section>

        {/* Legend */}
        <section className="space-y-1.5 rounded-xl border border-[#E3E5E9] p-3 dark:border-slate-700">
          <div className="font-semibold text-slate-800 dark:text-slate-100">Legend</div>
          <div className="grid grid-cols-2 gap-1.5 text-[11px] text-slate-600 dark:text-slate-300">
            <div className="flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-xs bg-[#9AA0A8]" /> Available
            </div>
            <div className="flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-xs bg-[#3E5C8A]" /> Allocated
            </div>
            <div className="flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-xs bg-[#2C7A72]" /> Survey / Wash
            </div>
            <div className="flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-xs bg-[#A9483E]" /> M&amp;R / Damaged
            </div>
            <div className="flex items-center gap-1.5">
              <span className="h-3 w-3 rounded-xs bg-[#D99A2B]" /> Hold / Pending
            </div>
            <div className="flex items-center gap-1.5">
              <span className="h-0.5 w-3 bg-[#2563EB]" /> Truck loop
            </div>
            <div className="flex items-center gap-1.5">
              <span className="h-0.5 w-3 border-t-2 border-dashed border-[#CA8A04]" /> Block outline
            </div>
            <div className="flex items-center gap-1.5">
              <span className="h-0.5 w-3 border-t-2 border-dashed border-[#0F172A]" /> ECH route
            </div>
          </div>
        </section>

        {/* Cameras */}
        {cameras.length > 0 && (
          <section className="space-y-1.5">
            <div className="flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100">
              <Camera className="h-3.5 w-3.5 text-purple-600" />
              <span>Cameras ({cameras.length})</span>
            </div>
            <div className="grid grid-cols-2 gap-1 text-[11px]">
              {cameras.map((cam) => (
                <div
                  key={cam.id}
                  title={`${cam.role} · FOV ${cam.fov}° · Range ${cam.range} m`}
                  className="truncate rounded-md border border-purple-200 bg-purple-50 px-2 py-1 dark:border-purple-800 dark:bg-purple-950/30"
                >
                  <span className="mr-1 font-mono-code font-bold text-purple-700 dark:text-purple-300">
                    {cam.id}
                  </span>
                  <span className="text-slate-700 dark:text-slate-300">{cam.role}</span>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    </aside>
  );
};
