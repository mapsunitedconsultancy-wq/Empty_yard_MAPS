'use client';

import React, { useMemo } from 'react';
import type {
  DailyStockRow,
  SlotStackRow,
  YardAreaRow,
  YardBlockRow,
  YardFeatureRow,
  YardLayoutRow,
} from '@/lib/data/types';
import {
  DEFAULT_PLOT_L,
  DEFAULT_PLOT_W,
  ScreenBox,
  boxContainedIn,
  boxesOverlap,
  buildRoundedPolylinePath,
  getViewBounds,
  polylineToView,
  rectToView,
  round2,
  toView,
} from '@/lib/domain/yard-view';
import {
  ColorByMode,
  getBlockColor,
  getSlotFillColor,
  shadeHex,
} from '@/lib/domain/map-colors';

export type { ColorByMode };

export interface MapLayerFlags {
  blockBadges: boolean;
  roadNames: boolean;
  oneWayArrows: boolean;
  truckRoute: boolean;
  dimensions: boolean;
  cameras: boolean;
  lightsFire: boolean;
  slotIds: boolean;
}

export const DEFAULT_MAP_LAYERS: MapLayerFlags = {
  blockBadges: true,
  roadNames: true,
  oneWayArrows: true,
  truckRoute: false,
  dimensions: false,
  cameras: false,
  lightsFire: false,
  slotIds: false,
};

export interface EchRouteOverlay {
  points: [number, number][];
  distanceMetres: number;
  etaMinutes: number;
}

export interface YardLayoutSvgProps {
  layout: YardLayoutRow;
  blocks: YardBlockRow[];
  features: YardFeatureRow[];
  areas: YardAreaRow[];
  slots: SlotStackRow[];
  stockByVisitId?: Map<string, DailyStockRow>;
  overdueVisitIds?: Set<string>;
  colorBy: ColorByMode;
  layers: MapLayerFlags;
  flipped?: boolean;
  effScale?: number;
  zoomPct?: number;
  selectedSlotCode?: string | null;
  selectedAreaCode?: string | null;
  selectedBlockCode?: string | null;
  highlightedSlotCodes?: Set<string>;
  matchingSlotCodes?: Set<string> | null;
  hoveredSlotCode?: string | null;
  echRoute?: EchRouteOverlay | null;
  measurePoints?: [number, number][];
  measureCursor?: [number, number] | null;
  mini?: boolean;
  /** Render its own outer <svg> (used for Dashboard preview & standalone embeds). */
  standaloneSvg?: boolean;
  onSelectSlot?: (slot: SlotStackRow) => void;
  onSelectArea?: (area: YardAreaRow) => void;
  onSelectBlock?: (blockCode: string) => void;
  onHoverTip?: (tip: string | null) => void;
}

interface RawRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  label?: string;
}

interface RawRoad extends RawRect {
  name: string;
  width: number;
  rule: string;
}

interface RawBoom {
  lane: string;
  x0: number;
  x1: number;
  y: number;
}

interface RawCamera {
  id: string;
  x: number;
  y: number;
  facing_deg: number;
  fov_deg: number;
  range_m: number;
  role: string;
}

interface ViewRectRef {
  x: number;
  y: number;
  w: number;
  h: number;
}

function asRect(val: unknown): RawRect | null {
  if (!val || typeof val !== 'object') return null;
  const o = val as Record<string, unknown>;
  const x0 = Number(o.x0);
  const y0 = Number(o.y0);
  const x1 = Number(o.x1);
  const y1 = Number(o.y1);
  if ([x0, y0, x1, y1].some((n) => !Number.isFinite(n))) return null;
  return {
    x0,
    y0,
    x1,
    y1,
    label: typeof o.label === 'string' ? o.label : undefined,
  };
}

function shortRoadLabel(name: string): string {
  if (name === 'K/L ECH lane') return 'K/L lane';
  if (name === 'Lane behind J') return 'Lane J';
  if (name.startsWith('Central lane')) return 'Central lane';
  return name;
}

function getCameraConePathView(
  vx: number,
  vy: number,
  worldAngleDeg: number,
  fovDeg: number,
  rangeM: number,
  flipped: boolean,
  plotW: number,
  plotL: number
): string {
  const rad = (worldAngleDeg * Math.PI) / 180;
  const o = toView(0, 0, flipped, plotW, plotL);
  const d = toView(Math.cos(rad), Math.sin(rad), flipped, plotW, plotL);
  const viewAngle = Math.atan2(d.Y - o.Y, d.X - o.X);
  const half = ((fovDeg / 2) * Math.PI) / 180;
  const x1 = round2(vx + Math.cos(viewAngle - half) * rangeM);
  const y1 = round2(vy + Math.sin(viewAngle - half) * rangeM);
  const x2 = round2(vx + Math.cos(viewAngle + half) * rangeM);
  const y2 = round2(vy + Math.sin(viewAngle + half) * rangeM);
  const largeArc = fovDeg > 180 ? 1 : 0;
  return `M ${vx} ${vy} L ${x1} ${y1} A ${rangeM} ${rangeM} 0 ${largeArc} 1 ${x2} ${y2} Z`;
}

function screenBoxAt(cx: number, cy: number, wPx: number, hPx: number, effScale: number): ScreenBox {
  const sx = cx * effScale;
  const sy = cy * effScale;
  return {
    x1: sx - wPx / 2,
    y1: sy - hPx / 2,
    x2: sx + wPx / 2,
    y2: sy + hPx / 2,
  };
}

function rectToScreenBox(rx: number, ry: number, rw: number, rh: number, effScale: number): ScreenBox {
  return {
    x1: rx * effScale,
    y1: ry * effScale,
    x2: (rx + rw) * effScale,
    y2: (ry + rh) * effScale,
  };
}

function chevronPoints(vx: number, vy: number, dx: number, dy: number, sizePx: number, cs: number): string {
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const px = -uy;
  const py = ux;
  const hs = (sizePx * cs) / 2;
  const tipX = round2(vx + ux * hs * 0.7);
  const tipY = round2(vy + uy * hs * 0.7);
  const leftX = round2(vx - ux * hs * 0.6 + px * hs * 0.85);
  const leftY = round2(vy - uy * hs * 0.6 + py * hs * 0.85);
  const rightX = round2(vx - ux * hs * 0.6 - px * hs * 0.85);
  const rightY = round2(vy - uy * hs * 0.6 - py * hs * 0.85);
  return `${leftX},${leftY} ${tipX},${tipY} ${rightX},${rightY}`;
}

export function resolveAreaSizeFt(
  area: YardAreaRow,
  mnrSpotsObj?: Record<string, Record<string, unknown>>
): number {
  if (typeof area.size_ft === 'number' && area.size_ft > 0) return area.size_ft;
  const raw = mnrSpotsObj?.[area.code];
  const fromJson = raw ? Number(raw.size_ft ?? raw.ft) : NaN;
  if (Number.isFinite(fromJson) && fromJson > 0) return fromJson;
  const w = Math.abs(Number(area.x1 ?? 0) - Number(area.x0 ?? 0));
  const h = Math.abs(Number(area.y1 ?? 0) - Number(area.y0 ?? 0));
  return w > 8 || h > 8 ? 40 : 20;
}

/**
 * Exact Remix AI Studio CAD Yard SVG Renderer — 100% live Postgres data-driven.
 * Falls back cleanly to an auto-grid layout for non-CAD draft layouts (null x/y/plot dims).
 */
export const YardLayoutSvg: React.FC<YardLayoutSvgProps> = React.memo(function YardLayoutSvg({
  layout,
  blocks,
  features,
  areas,
  slots,
  stockByVisitId,
  overdueVisitIds,
  colorBy,
  layers,
  flipped = false,
  effScale = 6,
  zoomPct = 100,
  selectedSlotCode = null,
  selectedAreaCode = null,
  selectedBlockCode = null,
  highlightedSlotCodes,
  matchingSlotCodes = null,
  hoveredSlotCode = null,
  echRoute = null,
  measurePoints,
  measureCursor = null,
  mini = false,
  standaloneSvg = false,
  onSelectSlot,
  onSelectArea,
  onSelectBlock,
  onHoverTip,
}) {
  const hasMetreCoords = useMemo(
    () =>
      Boolean(layout.plot_w_m && layout.plot_l_m) &&
      slots.some((s) => s.x !== null && s.y !== null && s.w !== null && s.l !== null),
    [layout, slots]
  );

  const plotW = hasMetreCoords ? Number(layout.plot_w_m ?? DEFAULT_PLOT_W) : DEFAULT_PLOT_W;
  const plotL = hasMetreCoords ? Number(layout.plot_l_m ?? DEFAULT_PLOT_L) : DEFAULT_PLOT_L;

  const safeScale = Math.max(0.5, effScale);
  const cs = 1 / safeScale;

  const expandBadges = !mini && zoomPct >= 150;
  const showTierDots = !mini && zoomPct >= 150;
  const showSlotId = !mini && (layers.slotIds || zoomPct >= 200);
  const showLast4 = !mini && zoomPct >= 200 && zoomPct < 390;
  const showFullNo = !mini && zoomPct >= 390;
  const showBayRowLabels = !mini && zoomPct >= 200;
  const showSurveyLabel = !mini && zoomPct >= 200;

  // Parse all yard_features dynamically
  const roads = useMemo<RawRoad[]>(() => {
    return features
      .filter((f) => f.kind === 'road')
      .map((f) => {
        const r = asRect(f.geom);
        if (!r) return null;
        const width = Number(f.props?.width ?? Math.min(Math.abs(r.x1 - r.x0), Math.abs(r.y1 - r.y0)));
        const rule = typeof f.props?.rule === 'string' ? f.props.rule : '';
        return {
          ...r,
          name: f.name,
          width: Number.isFinite(width) ? width : 0,
          rule,
        };
      })
      .filter((x): x is RawRoad => x !== null);
  }, [features]);

  const pavedRoads = useMemo(
    () =>
      roads
        .filter((r) => !r.name.toLowerCase().startsWith('approach road'))
        .map((r) => ({
          ...r,
          vr: rectToView(r.x0, r.y0, r.x1, r.y1, flipped, plotW, plotL),
        })),
    [roads, flipped, plotW, plotL]
  );

  const structures = useMemo(() => {
    const row = features.find((f) => f.kind === 'structure');
    return (row?.geom ?? {}) as Record<string, unknown>;
  }, [features]);

  const mnrSpotsObj = useMemo(
    () => (structures.mnr_spots as Record<string, Record<string, unknown>> | undefined) ?? {},
    [structures]
  );

  const routeMain = useMemo<[number, number][]>(() => {
    const row = features.find((f) => f.kind === 'route');
    const raw = (row?.geom as { main?: unknown } | undefined)?.main;
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((p): p is number[] => Array.isArray(p) && p.length >= 2)
      .map((p) => [Number(p[0]), Number(p[1])]);
  }, [features]);

  const cameras = useMemo<RawCamera[]>(() => {
    return features
      .filter((f) => f.kind === 'camera')
      .map((f) => {
        const g = f.geom as Record<string, unknown>;
        return {
          id: String(g.id ?? f.name ?? 'C'),
          x: Number(g.x ?? 0),
          y: Number(g.y ?? 0),
          facing_deg: Number(g.facing_deg ?? 0),
          fov_deg: Number(g.fov_deg ?? 60),
          range_m: Number(g.range_m ?? 12),
          role: String(g.role ?? ''),
        };
      });
  }, [features]);

  const lightMasts = useMemo(() => {
    return features
      .filter((f) => f.kind === 'light')
      .map((f) => {
        const g = f.geom as Record<string, unknown>;
        return { x: Number(g.x ?? 0), y: Number(g.y ?? 0) };
      });
  }, [features]);

  const firePoints = useMemo(() => {
    return features
      .filter((f) => f.kind === 'fire')
      .map((f) => {
        const g = f.geom as Record<string, unknown>;
        return { x: Number(g.x ?? 0), y: Number(g.y ?? 0) };
      });
  }, [features]);

  const booms = useMemo<RawBoom[]>(() => {
    const raw = structures.booms;
    if (!Array.isArray(raw)) return [];
    return raw
      .map((b) => {
        const o = b as Record<string, unknown>;
        return {
          lane: String(o.lane ?? ''),
          x0: Number(o.x0 ?? 0),
          x1: Number(o.x1 ?? 0),
          y: Number(o.y ?? 0),
        };
      })
      .filter((b) => Number.isFinite(b.x0) && Number.isFinite(b.x1) && Number.isFinite(b.y));
  }, [structures]);

  const blockStats = useMemo(() => {
    const stats = new Map<string, { boxes: number; cap: number; freeGround: number }>();
    for (const b of blocks) {
      stats.set(b.code, {
        boxes: 0,
        cap: b.bays_count * b.rows_count * (b.max_tiers || layout.default_max_tiers || 2),
        freeGround: 0,
      });
    }
    for (const s of slots) {
      const st = stats.get(s.block_code);
      if (!st) continue;
      st.boxes += s.height;
      if (s.height === 0 && !s.blocked_reason) st.freeGround += 1;
    }
    return stats;
  }, [blocks, slots, layout.default_max_tiers]);

  // Structure rects (all derived from DB JSON)
  const gateRect = asRect(structures.gate);
  const inLaneRoad = roads.find((r) => r.name.toUpperCase() === 'IN LANE');
  const outLaneRoad = roads.find((r) => r.name.toUpperCase() === 'OUT LANE');
  const gateStubMinX = gateRect?.x0 ?? inLaneRoad?.x0 ?? 29.5;
  const gateStubMaxX = gateRect?.x1 ?? outLaneRoad?.x1 ?? 42.5;
  const gateLineY = Number((structures.gate as { y?: unknown } | undefined)?.y ?? plotL);

  const plotRect = rectToView(0, 0, plotW, plotL, flipped, plotW, plotL);
  const gateStubRect = rectToView(
    gateStubMinX,
    gateLineY,
    gateStubMaxX,
    gateLineY + 4.0,
    flipped,
    plotW,
    plotL
  );

  const officeRect = asRect(structures.admin_office);
  const staffRect = asRect(structures.staff_cars);
  const mnrRect = asRect(structures.mnr);
  const mnrWorkRect = asRect(structures.mnr_workshop);
  const mnrPaintRect = asRect(structures.mnr_paint);
  const echRect = asRect(structures.ech_park);
  const gateCabinRect = asRect(structures.gate_cabin);
  const islandRect = asRect(structures.island);
  const surveyRect = asRect(structures.survey_bay);
  const gantryRect = asRect(structures.survey_gantry);
  const gateOutCheckRect = asRect(structures.gate_out_check);
  const amenityRect = asRect(structures.amenity_strip);

  const zebraCrossings = useMemo<RawRect[]>(() => {
    const raw = structures.zebra_crossings;
    if (!Array.isArray(raw)) return [];
    return raw.map((z) => asRect(z)).filter((x): x is RawRect => x !== null);
  }, [structures]);

  const staffWalkway = useMemo<[number, number][]>(() => {
    const raw = structures.staff_walkway;
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((p): p is number[] => Array.isArray(p) && p.length >= 2)
      .map((p) => [Number(p[0]), Number(p[1])]);
  }, [structures]);

  // Road centrelines derived directly from paved roads + gate lanes
  const roadCentrelines = useMemo(() => {
    const segs: { x1: number; y1: number; x2: number; y2: number }[] = [];
    for (const r of pavedRoads) {
      const nm = r.name.toLowerCase();
      if (nm.startsWith('central lane')) continue;
      const rw = Math.abs(r.x1 - r.x0);
      const rh = Math.abs(r.y1 - r.y0);
      const isGateLane = nm === 'in lane' || nm === 'out lane';
      const a =
        rw >= rh
          ? toView(r.x0, (r.y0 + r.y1) / 2, flipped, plotW, plotL)
          : toView((r.x0 + r.x1) / 2, r.y0, flipped, plotW, plotL);
      const b =
        rw >= rh
          ? toView(r.x1, (r.y0 + r.y1) / 2, flipped, plotW, plotL)
          : toView((r.x0 + r.x1) / 2, isGateLane ? r.y1 + 4 : r.y1, flipped, plotW, plotL);
      segs.push({ x1: a.X, y1: a.Y, x2: b.X, y2: b.Y });
    }
    return segs;
  }, [pavedRoads, flipped, plotW, plotL]);

  // One-way chevrons derived dynamically from road props.rule text
  const oneWayArrows = useMemo(() => {
    if (!layers.oneWayArrows) return [];
    const list: { vx: number; vy: number; vdx: number; vdy: number }[] = [];
    for (const r of pavedRoads) {
      const rule = r.rule.toLowerCase();
      const nm = r.name.toLowerCase();
      let dx = 0;
      let dy = 0;
      if (rule.includes('one-way east')) dx = 1;
      else if (rule.includes('one-way west')) dx = -1;
      else if (rule.includes('one-way north') || nm === 'in lane') dy = -1;
      else if (rule.includes('one-way south') || nm === 'out lane') dy = 1;
      else continue;

      const isGateLane = nm === 'in lane' || nm === 'out lane';
      const cx = (r.x0 + r.x1) / 2;
      const cy = (r.y0 + r.y1) / 2;

      if (isGateLane) {
        const p = toView(cx, gateLineY + 1.6, flipped, plotW, plotL);
        const q = toView(cx + dx, gateLineY + 1.6 + dy, flipped, plotW, plotL);
        list.push({ vx: p.X, vy: p.Y, vdx: q.X - p.X, vdy: q.Y - p.Y });
      } else if (dx !== 0) {
        const len = r.x1 - r.x0;
        const count = Math.max(2, Math.floor(len / 26));
        for (let i = 1; i <= count; i++) {
          const x = r.x0 + (len * i) / (count + 1);
          const p = toView(x, cy, flipped, plotW, plotL);
          const q = toView(x + dx, cy, flipped, plotW, plotL);
          list.push({ vx: p.X, vy: p.Y, vdx: q.X - p.X, vdy: q.Y - p.Y });
        }
      } else {
        const len = r.y1 - r.y0;
        const count = Math.max(2, Math.floor(len / 28));
        for (let i = 1; i <= count; i++) {
          const y = r.y0 + (len * i) / (count + 1);
          const p = toView(cx, y, flipped, plotW, plotL);
          const q = toView(cx, y + dy, flipped, plotW, plotL);
          list.push({ vx: p.X, vy: p.Y, vdx: q.X - p.X, vdy: q.Y - p.Y });
        }
      }
    }
    return list;
  }, [pavedRoads, layers.oneWayArrows, flipped, plotW, plotL, gateLineY]);

  // Truck route rounded path
  const truckRoutePath = useMemo(() => {
    if (routeMain.length < 2) return '';
    const clipped: [number, number][] = routeMain.map(([x, y]) => [x, Math.min(gateLineY + 3.5, y)]);
    const vpts = polylineToView(clipped, flipped, plotW, plotL);
    return buildRoundedPolylinePath(vpts, [4, 7, 6, 6, 10, 10, 7, 7, 6]);
  }, [routeMain, gateLineY, flipped, plotW, plotL]);

  // Staff cars (3 shapes inside staff_cars rect)
  const carRects = useMemo(() => {
    if (!staffRect) return [];
    const cw = 1.75;
    const cl = 3.8;
    const gap = (staffRect.x1 - staffRect.x0 - 3 * cw) / 4;
    const out: ViewRectRef[] = [];
    for (let i = 0; i < 3; i++) {
      const cx0 = staffRect.x0 + gap + i * (cw + gap);
      const cy0 = staffRect.y0 + 1.8;
      out.push(rectToView(cx0, cy0, cx0 + cw, cy0 + cl, flipped, plotW, plotL));
    }
    return out;
  }, [staffRect, flipped, plotW, plotL]);

  // ECH-01 park position
  const ech01Pt = useMemo(() => {
    if (!echRect) return null;
    return toView((echRect.x0 + echRect.x1) / 2, (echRect.y0 + echRect.y1) / 2, flipped, plotW, plotL);
  }, [echRect, flipped, plotW, plotL]);

  // IN / OUT centres
  const inLaneCx = inLaneRoad ? (inLaneRoad.x0 + inLaneRoad.x1) / 2 : 32.125;
  const outLaneCx = outLaneRoad ? (outLaneRoad.x0 + outLaneRoad.x1) / 2 : 39.875;

  const gateDirArrows = useMemo(() => {
    const inA = toView(inLaneCx, gateLineY - 9.4, flipped, plotW, plotL);
    const inB = toView(inLaneCx, gateLineY - 12.0, flipped, plotW, plotL);
    const outA = toView(outLaneCx, gateLineY - 12.0, flipped, plotW, plotL);
    const outB = toView(outLaneCx, gateLineY - 9.4, flipped, plotW, plotL);
    return {
      inPos: toView(inLaneCx, gateLineY - 10.7, flipped, plotW, plotL),
      inDx: inB.X - inA.X,
      inDy: inB.Y - inA.Y,
      outPos: toView(outLaneCx, gateLineY - 10.7, flipped, plotW, plotL),
      outDx: outB.X - outA.X,
      outDy: outB.Y - outA.Y,
    };
  }, [inLaneCx, outLaneCx, gateLineY, flipped, plotW, plotL]);

  // Collision-avoidance upright horizontal label pass
  const labelPlan = useMemo(() => {
    const placedBoxes: ScreenBox[] = [];
    const blockScreenRects: ScreenBox[] = blocks
      .filter((b) => b.x0 !== null && b.y0 !== null && b.x1 !== null && b.y1 !== null)
      .map((b) => {
        const r = rectToView(Number(b.x0), Number(b.y0), Number(b.x1), Number(b.y1), flipped, plotW, plotL);
        return rectToScreenBox(r.x, r.y, r.w, r.h, safeScale);
      });

    const plotScreen = rectToScreenBox(plotRect.x, plotRect.y, plotRect.w, plotRect.h, safeScale);
    const hitsPlaced = (box: ScreenBox, pad = 2) => placedBoxes.some((p) => boxesOverlap(box, p, pad));
    const hitsAnyBlock = (box: ScreenBox, pad = 1.5) => blockScreenRects.some((b) => boxesOverlap(box, b, pad));

    // 1. IN / OUT labels
    const inPt = toView(inLaneCx, gateLineY - 5.0, flipped, plotW, plotL);
    const outPt = toView(outLaneCx, gateLineY - 5.0, flipped, plotW, plotL);
    placedBoxes.push(screenBoxAt(inPt.X, inPt.Y, 34, 18, safeScale));
    placedBoxes.push(screenBoxAt(outPt.X, outPt.Y, 40, 18, safeScale));

    // 2. Block badges
    const badges: {
      blockCode: string;
      cx: number;
      cy: number;
      wPx: number;
      hPx: number;
      text: string;
    }[] = [];

    if (layers.blockBadges && hasMetreCoords) {
      for (const b of blocks) {
        if (b.x0 === null || b.y0 === null || b.x1 === null || b.y1 === null) continue;
        const bx0 = Number(b.x0);
        const by0 = Number(b.y0);
        const bx1 = Number(b.x1);
        const by1 = Number(b.y1);
        const st = blockStats.get(b.code) ?? { boxes: 0, cap: 0, freeGround: 0 };
        const text = expandBadges ? `${b.code} · ${st.boxes}/${st.cap}` : b.code;
        const wPx = expandBadges ? Math.max(52, text.length * 6.8 + 14) : mini ? 14 : 18;
        const hPx = expandBadges ? 18 : mini ? 14 : 18;
        const vr = rectToView(bx0, by0, bx1, by1, flipped, plotW, plotL);
        const padM = (hPx / 2 + 2.5) * cs;

        const midX = vr.x + vr.w / 2;
        const midY = vr.y + vr.h / 2;
        const roadMidWorld =
          b.aisle_side === 'E'
            ? toView(bx1, (by0 + by1) / 2, flipped, plotW, plotL)
            : b.aisle_side === 'W'
              ? toView(bx0, (by0 + by1) / 2, flipped, plotW, plotL)
              : b.aisle_side === 'N'
                ? toView((bx0 + bx1) / 2, by0, flipped, plotW, plotL)
                : toView((bx0 + bx1) / 2, by1, flipped, plotW, plotL);

        const dx = roadMidWorld.X - midX;
        const dy = roadMidWorld.Y - midY;
        const len = Math.hypot(dx, dy) || 1;
        const ox = dx / len;
        const oy = dy / len;

        const pushEdge = (px: number, py: number, ux: number, uy: number) => ({
          cx: round2(px + ux * (Math.abs(ux) > 0.5 ? (wPx / 2 + 2.5) * cs : padM)),
          cy: round2(py + uy * (Math.abs(uy) > 0.5 ? padM : (hPx / 2 + 2.5) * cs)),
        });

        const candidates: { cx: number; cy: number }[] = [
          pushEdge(roadMidWorld.X, roadMidWorld.Y, ox, oy),
          ...(Math.abs(oy) > 0.5
            ? [
                pushEdge(vr.x + vr.w * 0.22, roadMidWorld.Y, 0, oy),
                pushEdge(vr.x + vr.w * 0.78, roadMidWorld.Y, 0, oy),
              ]
            : [
                pushEdge(roadMidWorld.X, vr.y + vr.h * 0.22, ox, 0),
                pushEdge(roadMidWorld.X, vr.y + vr.h * 0.78, ox, 0),
              ]),
          pushEdge(midX, vr.y, 0, -1),
          pushEdge(midX, vr.y + vr.h, 0, 1),
          pushEdge(vr.x, midY, -1, 0),
          pushEdge(vr.x + vr.w, midY, 1, 0),
        ];

        let chosen: { cx: number; cy: number; box: ScreenBox } | null = null;
        for (const cand of candidates) {
          const box = screenBoxAt(cand.cx, cand.cy, wPx, hPx, safeScale);
          if (!boxContainedIn(box, plotScreen, -4)) continue;
          if (!hitsPlaced(box, 1.5) && !hitsAnyBlock(box, 0.5)) {
            chosen = { cx: cand.cx, cy: cand.cy, box };
            break;
          }
        }
        if (!chosen) {
          const fallbackCands = [
            candidates[0]!,
            { cx: round2(vr.x + (wPx / 2 + 2) * cs), cy: round2(midY) },
            { cx: round2(vr.x + vr.w - (wPx / 2 + 2) * cs), cy: round2(midY) },
            { cx: round2(midX), cy: round2(midY) },
          ];
          for (const cand of fallbackCands) {
            const box = screenBoxAt(cand.cx, cand.cy, wPx, hPx, safeScale);
            if (!hitsPlaced(box, 1)) {
              chosen = { cx: cand.cx, cy: cand.cy, box };
              break;
            }
          }
        }
        if (chosen) {
          placedBoxes.push(chosen.box);
          badges.push({ blockCode: b.code, cx: chosen.cx, cy: chosen.cy, wPx, hPx, text });
        }
      }
    }

    // 3. Road names (horizontal only)
    const roadLabels: { key: string; text: string; cx: number; cy: number }[] = [];
    if (layers.roadNames && !mini) {
      for (const r of pavedRoads) {
        const nm = r.name.toLowerCase();
        if (nm === 'in lane' || nm === 'out lane' || nm === 'ramp' || nm.startsWith('central lane')) {
          continue;
        }
        const label = shortRoadLabel(r.name);
        const wPx = label.length * 6.4 + 6;
        const hPx = 14;
        const roadScreen = rectToScreenBox(r.vr.x, r.vr.y, r.vr.w, r.vr.h, safeScale);
        const baseX = r.vr.x + r.vr.w / 2;
        const baseY = r.vr.y + r.vr.h / 2;
        const isHoriz = r.vr.w >= r.vr.h;
        const offsets = isHoriz ? [0, -10, 10, -20, 20] : [0, -10, 10, -18, 18];
        for (const off of offsets) {
          const cx = isHoriz ? baseX + off : baseX;
          const cy = isHoriz ? baseY : baseY + off;
          const box = screenBoxAt(cx, cy, wPx, hPx, safeScale);
          if (!boxContainedIn(box, roadScreen, 4)) continue;
          if (!hitsPlaced(box, 2) && !hitsAnyBlock(box, 1)) {
            placedBoxes.push(box);
            roadLabels.push({ key: r.name, text: label, cx: round2(cx), cy: round2(cy) });
            break;
          }
        }
      }
    }

    // 4. Area labels (Office, MNR, ECH, Survey bay at 200%+)
    const areaLabels: { key: string; text: string; cx: number; cy: number; color: string }[] = [];
    if (!mini) {
      const cands: Array<{ key: string; text: string; cx: number; cy: number; color: string; vr: ViewRectRef }> = [];
      if (officeRect) {
        const vr = rectToView(officeRect.x0, officeRect.y0, officeRect.x1, officeRect.y1, flipped, plotW, plotL);
        cands.push({ key: 'office', text: 'Office', cx: round2(vr.x + vr.w / 2), cy: round2(vr.y + vr.h / 2), color: '#FFFFFF', vr });
      }
      if (mnrRect) {
        const vr = rectToView(mnrRect.x0, mnrRect.y0, mnrRect.x1, mnrRect.y1, flipped, plotW, plotL);
        cands.push({ key: 'mnr', text: 'MNR', cx: round2(vr.x + vr.w / 2), cy: round2(vr.y + vr.h * 0.42), color: '#991B1B', vr });
      }
      if (echRect) {
        const vr = rectToView(echRect.x0, echRect.y0, echRect.x1, echRect.y1, flipped, plotW, plotL);
        cands.push({ key: 'ech', text: 'ECH', cx: round2(vr.x + vr.w / 2), cy: round2(vr.y + vr.h / 2), color: '#9A3412', vr });
      }
      if (surveyRect && showSurveyLabel) {
        const vr = rectToView(surveyRect.x0, surveyRect.y0, surveyRect.x1, surveyRect.y1, flipped, plotW, plotL);
        cands.push({ key: 'survey', text: 'Survey bay', cx: round2(vr.x + vr.w * 0.42), cy: round2(vr.y + vr.h / 2), color: '#92400E', vr });
      }
      for (const a of cands) {
        const wPx = a.text.length * 6.5 + 4;
        const hPx = 14;
        const box = screenBoxAt(a.cx, a.cy, wPx, hPx, safeScale);
        const containerScreen = rectToScreenBox(a.vr.x, a.vr.y, a.vr.w, a.vr.h, safeScale);
        if (a.key === 'office' && !boxContainedIn(box, containerScreen, 1)) continue;
        if (!hitsPlaced(box, 1.5)) {
          placedBoxes.push(box);
          areaLabels.push({ key: a.key, text: a.text, cx: a.cx, cy: a.cy, color: a.color });
        }
      }
    }

    // 5. Bay & row labels (B01.., R01.., strictly 200%+)
    const bayRowLabels: { key: string; text: string; cx: number; cy: number }[] = [];
    if (showBayRowLabels && hasMetreCoords) {
      for (const b of blocks) {
        for (let bay = 1; bay <= b.bays_count; bay++) {
          const firstSlot = slots.find((s) => s.block_code === b.code && s.bay_no === bay && s.row_no === 1);
          if (!firstSlot || firstSlot.x === null || firstSlot.y === null || firstSlot.w === null || firstSlot.l === null) continue;
          const sx = Number(firstSlot.x);
          const sy = Number(firstSlot.y);
          const sw = Number(firstSlot.w);
          const sl = Number(firstSlot.l);
          const label = `B${String(bay).padStart(2, '0')}`;
          const offM = 1.6;
          const p =
            b.aisle_side === 'E'
              ? toView(sx + sw + offM, sy + sl / 2, flipped, plotW, plotL)
              : b.aisle_side === 'W'
                ? toView(sx - offM, sy + sl / 2, flipped, plotW, plotL)
                : b.aisle_side === 'N'
                  ? toView(sx + sw / 2, sy - offM, flipped, plotW, plotL)
                  : toView(sx + sw / 2, sy + sl + offM, flipped, plotW, plotL);
          const box = screenBoxAt(p.X, p.Y, 22, 12, safeScale);
          if (!hitsPlaced(box, 1) && !hitsAnyBlock(box, 0.5)) {
            placedBoxes.push(box);
            bayRowLabels.push({ key: `${b.code}-B${bay}`, text: label, cx: p.X, cy: p.Y });
          }
        }
        for (let row = 1; row <= b.rows_count; row++) {
          const slot = slots.find((s) => s.block_code === b.code && s.bay_no === 1 && s.row_no === row);
          if (!slot || slot.x === null || slot.y === null || slot.w === null || slot.l === null) continue;
          const sx = Number(slot.x);
          const sy = Number(slot.y);
          const sw = Number(slot.w);
          const sl = Number(slot.l);
          const label = `R${String(row).padStart(2, '0')}`;
          const offM = 1.3;
          const p =
            b.lie === 'NS'
              ? toView(sx + sw / 2, sy - offM, flipped, plotW, plotL)
              : toView(sx - offM, sy + sl / 2, flipped, plotW, plotL);
          const box = screenBoxAt(p.X, p.Y, 20, 11, safeScale);
          if (!hitsPlaced(box, 1) && !hitsAnyBlock(box, 0.5)) {
            placedBoxes.push(box);
            bayRowLabels.push({ key: `${b.code}-R${row}`, text: label, cx: p.X, cy: p.Y });
          }
        }
      }
    }

    return { inPt, outPt, badges, roadLabels, areaLabels, bayRowLabels };
  }, [
    blocks,
    slots,
    pavedRoads,
    blockStats,
    flipped,
    plotW,
    plotL,
    plotRect,
    safeScale,
    cs,
    layers.blockBadges,
    layers.roadNames,
    expandBadges,
    mini,
    hasMetreCoords,
    inLaneCx,
    outLaneCx,
    gateLineY,
    officeRect,
    mnrRect,
    echRect,
    surveyRect,
    showBayRowLabels,
    showSurveyLabel,
  ]);

  // ECH haul route in view coords
  const echRoutePath = useMemo(() => {
    if (!echRoute || echRoute.points.length < 2) return null;
    const vpts = polylineToView(echRoute.points, flipped, plotW, plotL);
    return vpts.map(([px, py], i) => `${i === 0 ? 'M' : 'L'} ${px} ${py}`).join(' ');
  }, [echRoute, flipped, plotW, plotL]);

  // Measure overlay
  const measureViewPts = useMemo(() => {
    if (!measurePoints || measurePoints.length === 0) return [];
    return measurePoints.map(([x, y]) => toView(x, y, flipped, plotW, plotL));
  }, [measurePoints, flipped, plotW, plotL]);

  const measureCursorView = useMemo(() => {
    if (!measureCursor) return null;
    return toView(measureCursor[0], measureCursor[1], flipped, plotW, plotL);
  }, [measureCursor, flipped, plotW, plotL]);

  const measureDistM = useMemo(() => {
    if (!measurePoints || measurePoints.length === 0) return null;
    if (measurePoints.length >= 2) {
      return Math.hypot(measurePoints[1]![0] - measurePoints[0]![0], measurePoints[1]![1] - measurePoints[0]![1]);
    }
    if (measureCursor) {
      return Math.hypot(measureCursor[0] - measurePoints[0]![0], measureCursor[1] - measurePoints[0]![1]);
    }
    return null;
  }, [measurePoints, measureCursor]);

  const uniqueId = `${flipped ? 'fl' : 'df'}-${mini ? 'm' : 'f'}`;

  // Fallback auto-grid for non-CAD draft layouts
  const autoGrid = useMemo(() => {
    if (hasMetreCoords) return null;
    const gap = 8;
    const cellW = 5;
    const cellH = 3.2;
    let curX = 4;
    let curY = 8;
    let maxW = 80;
    let maxH = 50;
    const blockBoxes: Array<{ block: YardBlockRow; x: number; y: number; w: number; h: number }> = [];
    const slotRects = new Map<string, { x: number; y: number; w: number; h: number }>();

    for (const blk of blocks) {
      const bw = blk.bays_count * cellW + 1;
      const bh = blk.rows_count * cellH + 1;
      if (curX + bw > 140 && curX > 4) {
        curX = 4;
        curY = maxH + gap;
      }
      blockBoxes.push({ block: blk, x: curX, y: curY, w: bw, h: bh });
      for (const sl of slots) {
        if (sl.block_code !== blk.code) continue;
        slotRects.set(sl.code, {
          x: curX + 0.5 + (sl.bay_no - 1) * cellW,
          y: curY + 0.5 + (sl.row_no - 1) * cellH,
          w: cellW - 0.5,
          h: cellH - 0.5,
        });
      }
      curX += bw + gap;
      maxW = Math.max(maxW, curX);
      maxH = Math.max(maxH, curY + bh + gap);
    }
    return { width: maxW, height: maxH, blockBoxes, slotRects };
  }, [hasMetreCoords, blocks, slots]);

  const bounds = getViewBounds(flipped, plotW, plotL);

  const innerContent = !hasMetreCoords && autoGrid ? (
    <g fontFamily="Inter, ui-sans-serif, system-ui, sans-serif">
      <rect x={0} y={0} width={autoGrid.width} height={autoGrid.height} fill="#EDEAE3" stroke="#475569" strokeWidth={0.5} />
      {autoGrid.blockBoxes.map(({ block, x, y, w, h }) => (
        <g key={block.id}>
          <rect
            x={x}
            y={y}
            width={w}
            height={h}
            fill="rgba(255,255,255,0.28)"
            stroke="#CA8A04"
            strokeWidth={0.4}
            strokeDasharray="1.2 0.8"
            className="cursor-pointer"
            onClick={(e) => {
              e.stopPropagation();
              onSelectBlock?.(block.code);
            }}
          />
          <text x={x + w / 2} y={y - 1.5} textAnchor="middle" fontSize={2.4} fontWeight={700} fill="#0A1628">
            Block {block.code} ({block.size_ft}&apos;)
          </text>
        </g>
      ))}
      {slots.map((s) => {
        const r = autoGrid.slotRects.get(s.code);
        if (!r) return null;
        const top = s.tiers[s.tiers.length - 1];
        const stock = top ? stockByVisitId?.get(top.visit_id) : undefined;
        const fill = s.blocked_reason
          ? '#FEE2E2'
          : top
            ? getSlotFillColor(
                {
                  status: top.status,
                  line: top.line ?? stock?.owner_name,
                  grade: top.grade,
                  dwellDays: stock?.dwell_days_ist,
                  sizeType: stock?.type_group ?? stock?.iso_code,
                  sizeFt: s.size_ft,
                  stackHeight: s.height,
                  maxTiers: s.max_tiers,
                  photoStatus: top.photo_status,
                  isPhotoOverdue: overdueVisitIds?.has(top.visit_id),
                },
                colorBy
              )
            : '#F8FAFC';
        const isSel = selectedSlotCode === s.code;
        return (
          <rect
            key={s.slot_id}
            x={r.x}
            y={r.y}
            width={r.w}
            height={r.h}
            fill={fill}
            stroke={isSel ? '#E88B2A' : '#CBD5E1'}
            strokeWidth={isSel ? 0.55 : 0.18}
            className="cursor-pointer"
            onClick={(e) => {
              e.stopPropagation();
              onSelectSlot?.(s);
            }}
            onMouseEnter={() =>
              onHoverTip?.(
                top ? `${s.code} (${s.height}/${s.max_tiers}) · ${top.container_no} · ${top.status}` : `${s.code} · Empty`
              )
            }
            onMouseLeave={() => onHoverTip?.(null)}
          />
        );
      })}
    </g>
  ) : (
    <g fontFamily="Inter, ui-sans-serif, system-ui, sans-serif">
      <defs>
        <pattern
          id={`eyp-blocked-${uniqueId}`}
          width={Math.max(1.2, 6 * cs)}
          height={Math.max(1.2, 6 * cs)}
          patternUnits="userSpaceOnUse"
          patternTransform="rotate(45)"
        >
          <line x1="0" y1="0" x2="0" y2={Math.max(1.2, 6 * cs)} stroke="#DC2626" strokeWidth={Math.max(0.2, 1.5 * cs)} strokeOpacity={0.55} />
        </pattern>
        <marker
          id={`tr-arrow-${uniqueId}`}
          viewBox="0 0 8 8"
          refX="6"
          refY="4"
          markerWidth="5"
          markerHeight="5"
          orient="auto"
        >
          <path d="M 1 1 L 7 4 L 1 7 Z" fill="#2563EB" />
        </marker>
        <marker
          id={`rt-arrow-${uniqueId}`}
          viewBox="0 0 8 8"
          refX="6"
          refY="4"
          markerWidth="5"
          markerHeight="5"
          orient="auto"
        >
          <path d="M 1 1 L 7 4 L 1 7 Z" fill="#0F172A" />
        </marker>
      </defs>

      {/* LAYER 1: Plot background, 4 m gate stub, paved roads */}
      <rect
        x={plotRect.x}
        y={plotRect.y}
        width={plotRect.w}
        height={plotRect.h}
        fill="#EDEAE3"
        shapeRendering="crispEdges"
      />

      <rect
        x={gateStubRect.x}
        y={gateStubRect.y}
        width={gateStubRect.w}
        height={gateStubRect.h}
        fill="#D7D2C7"
        stroke="#C2BCAE"
        strokeWidth={1 * cs}
        shapeRendering="crispEdges"
        onMouseEnter={() => onHoverTip?.(`Gate approach stub (outside plot) · ${(gateStubMaxX - gateStubMinX).toFixed(1)} m wide`)}
        onMouseLeave={() => onHoverTip?.(null)}
      />

      {pavedRoads.map((r) => (
        <rect
          key={r.name}
          x={r.vr.x}
          y={r.vr.y}
          width={r.vr.w}
          height={r.vr.h}
          fill="#CFCAC0"
          shapeRendering="crispEdges"
          onMouseEnter={() => onHoverTip?.(`${shortRoadLabel(r.name)} · ${r.width.toFixed(2)} m${r.rule ? ` · ${r.rule}` : ''}`)}
          onMouseLeave={() => onHoverTip?.(null)}
        />
      ))}

      {/* Dashed white road centrelines */}
      <g pointerEvents="none">
        {roadCentrelines.map((s, i) => (
          <line
            key={i}
            x1={s.x1}
            y1={s.y1}
            x2={s.x2}
            y2={s.y2}
            stroke="rgba(255,255,255,0.68)"
            strokeWidth={1 * cs}
            strokeDasharray={`${5 * cs} ${5 * cs}`}
          />
        ))}
      </g>

      {/* Zebra crossings */}
      {!mini &&
        zebraCrossings.map((z, i) => {
          const zvr = rectToView(z.x0, z.y0, z.x1, z.y1, flipped, plotW, plotL);
          return (
            <rect
              key={`zb-${i}`}
              x={zvr.x}
              y={zvr.y}
              width={zvr.w}
              height={zvr.h}
              fill="rgba(255,255,255,0.28)"
              stroke="rgba(255,255,255,0.55)"
              strokeWidth={0.5 * cs}
              strokeDasharray={`${2 * cs} ${2 * cs}`}
              pointerEvents="none"
            />
          );
        })}

      {/* One-way white chevrons */}
      {layers.oneWayArrows && (
        <g pointerEvents="none">
          {oneWayArrows.map((a, i) => (
            <polyline
              key={i}
              points={chevronPoints(a.vx, a.vy, a.vdx, a.vdy, 12, cs)}
              fill="none"
              stroke="#FFFFFF"
              strokeOpacity={0.55}
              strokeWidth={1.6 * cs}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          ))}
        </g>
      )}

      {/* Perimeter boundary wall */}
      <rect
        x={plotRect.x}
        y={plotRect.y}
        width={plotRect.w}
        height={plotRect.h}
        fill="none"
        stroke="#475569"
        strokeWidth={1.6 * cs}
        shapeRendering="crispEdges"
        pointerEvents="none"
      />

      {/* LAYER 2: Operational shapes */}
      {amenityRect && (() => {
        const vr = rectToView(amenityRect.x0, amenityRect.y0, amenityRect.x1, amenityRect.y1, flipped, plotW, plotL);
        return (
          <rect
            x={vr.x}
            y={vr.y}
            width={vr.w}
            height={vr.h}
            fill="#E2DDD3"
            stroke="#B8B2A6"
            strokeWidth={0.8 * cs}
            shapeRendering="crispEdges"
            onMouseEnter={() => onHoverTip?.('Amenity strip: Driver rest & WC · Electrical / DG · Water · Assembly point')}
            onMouseLeave={() => onHoverTip?.(null)}
          />
        );
      })()}

      {surveyRect && (() => {
        const vr = rectToView(surveyRect.x0, surveyRect.y0, surveyRect.x1, surveyRect.y1, flipped, plotW, plotL);
        return (
          <rect
            x={vr.x}
            y={vr.y}
            width={vr.w}
            height={vr.h}
            fill="rgba(245, 158, 11, 0.08)"
            stroke="#D97706"
            strokeWidth={1 * cs}
            strokeDasharray={`${4 * cs} ${3 * cs}`}
            shapeRendering="crispEdges"
            onMouseEnter={() => onHoverTip?.(surveyRect.label ?? 'Survey & Photo Bay · Gate-In truck stop')}
            onMouseLeave={() => onHoverTip?.(null)}
          />
        );
      })()}

      {gantryRect && (() => {
        const vr = rectToView(gantryRect.x0, gantryRect.y0, gantryRect.x1, gantryRect.y1, flipped, plotW, plotL);
        return (
          <rect
            x={vr.x}
            y={vr.y}
            width={vr.w}
            height={vr.h}
            fill="#B45309"
            fillOpacity={0.75}
            pointerEvents="none"
          />
        );
      })()}

      {gateOutCheckRect && (() => {
        const vr = rectToView(gateOutCheckRect.x0, gateOutCheckRect.y0, gateOutCheckRect.x1, gateOutCheckRect.y1, flipped, plotW, plotL);
        return (
          <rect
            x={vr.x}
            y={vr.y}
            width={vr.w}
            height={vr.h}
            fill="rgba(37, 99, 235, 0.06)"
            stroke="#3B82F6"
            strokeWidth={0.9 * cs}
            strokeDasharray={`${4 * cs} ${3 * cs}`}
            shapeRendering="crispEdges"
            onMouseEnter={() => onHoverTip?.(gateOutCheckRect.label ?? 'Gate-Out Check · EIR · Seal check · Driver gate pass')}
            onMouseLeave={() => onHoverTip?.(null)}
          />
        );
      })()}

      {islandRect && (() => {
        const vr = rectToView(islandRect.x0, islandRect.y0, islandRect.x1, islandRect.y1, flipped, plotW, plotL);
        return (
          <rect
            x={vr.x}
            y={vr.y}
            width={vr.w}
            height={vr.h}
            fill="#94A3B8"
            stroke="#475569"
            strokeWidth={0.8 * cs}
            shapeRendering="crispEdges"
            onMouseEnter={() => onHoverTip?.(islandRect.label ?? 'Gate divider island · 2.5 m wide')}
            onMouseLeave={() => onHoverTip?.(null)}
          />
        );
      })()}

      {gateCabinRect && (() => {
        const vr = rectToView(gateCabinRect.x0, gateCabinRect.y0, gateCabinRect.x1, gateCabinRect.y1, flipped, plotW, plotL);
        return (
          <rect
            x={vr.x}
            y={vr.y}
            width={vr.w}
            height={vr.h}
            fill="#334155"
            stroke="#0F172A"
            strokeWidth={0.8 * cs}
            shapeRendering="crispEdges"
            onMouseEnter={() => onHoverTip?.('Gate Cabin · Security & gate clerk desk (IN + OUT)')}
            onMouseLeave={() => onHoverTip?.(null)}
          />
        );
      })()}

      {/* Staff walkway */}
      {!mini && staffWalkway.length >= 2 && (
        <polyline
          points={polylineToView(staffWalkway, flipped, plotW, plotL).map(([px, py]) => `${px},${py}`).join(' ')}
          fill="none"
          stroke="#64748B"
          strokeOpacity={0.35}
          strokeWidth={0.9 * cs}
          strokeDasharray={`${3 * cs} ${2.5 * cs}`}
          pointerEvents="none"
        />
      )}

      {/* Gate booms */}
      {booms.map((b) => {
        const p1 = toView(b.x0, b.y, flipped, plotW, plotL);
        const p2 = toView(b.x1, b.y, flipped, plotW, plotL);
        return (
          <line
            key={b.lane}
            x1={p1.X}
            y1={p1.Y}
            x2={p2.X}
            y2={p2.Y}
            stroke="#DC2626"
            strokeWidth={1.6 * cs}
            strokeLinecap="round"
            pointerEvents="none"
          />
        );
      })}

      {/* Admin office */}
      {officeRect && (() => {
        const vr = rectToView(officeRect.x0, officeRect.y0, officeRect.x1, officeRect.y1, flipped, plotW, plotL);
        return (
          <rect
            x={vr.x}
            y={vr.y}
            width={vr.w}
            height={vr.h}
            fill="#475569"
            stroke="#1E293B"
            strokeWidth={1 * cs}
            shapeRendering="crispEdges"
            onMouseEnter={() => onHoverTip?.(officeRect.label ?? 'Admin Office · Accounts, docs & manager desk')}
            onMouseLeave={() => onHoverTip?.(null)}
          />
        );
      })()}

      {/* Staff parking + 3 car shapes */}
      {staffRect && (() => {
        const vr = rectToView(staffRect.x0, staffRect.y0, staffRect.x1, staffRect.y1, flipped, plotW, plotL);
        return (
          <>
            <rect
              x={vr.x}
              y={vr.y}
              width={vr.w}
              height={vr.h}
              fill="#DED9CF"
              stroke="#B5AFA2"
              strokeWidth={0.7 * cs}
              shapeRendering="crispEdges"
              onMouseEnter={() => onHoverTip?.(staffRect.label ?? 'Staff parking (3 cars)')}
              onMouseLeave={() => onHoverTip?.(null)}
            />
            {carRects.map((cr, idx) => (
              <rect
                key={idx}
                x={cr.x}
                y={cr.y}
                width={cr.w}
                height={cr.h}
                rx={0.35}
                fill="#64748B"
                stroke="#334155"
                strokeWidth={0.5 * cs}
                pointerEvents="none"
              />
            ))}
          </>
        );
      })()}

      {/* ECH Park + ECH-01 icon */}
      {echRect && ech01Pt && (() => {
        const vr = rectToView(echRect.x0, echRect.y0, echRect.x1, echRect.y1, flipped, plotW, plotL);
        return (
          <>
            <rect
              x={vr.x}
              y={vr.y}
              width={vr.w}
              height={vr.h}
              fill="rgba(232, 139, 42, 0.14)"
              stroke="#EA580C"
              strokeWidth={1 * cs}
              strokeDasharray={`${4 * cs} ${3 * cs}`}
              shapeRendering="crispEdges"
              onMouseEnter={() => onHoverTip?.(echRect.label ?? 'ECH Park + diesel point · ECH-01')}
              onMouseLeave={() => onHoverTip?.(null)}
            />
            <g
              transform={`translate(${ech01Pt.X}, ${ech01Pt.Y})`}
              onMouseEnter={() => onHoverTip?.('ECH-01 · 9–10 t empty container handler')}
              onMouseLeave={() => onHoverTip?.(null)}
            >
              <rect x={-1.6} y={-0.95} width={3.2} height={1.9} rx={0.25} fill="#E88B2A" stroke="#0A1628" strokeWidth={0.7 * cs} />
              <rect x={-1.9} y={-0.65} width={0.4} height={1.3} fill="#0A1628" />
            </g>
          </>
        );
      })()}

      {/* MNR Repair Area + Workshop + Paint booth */}
      {mnrRect && (() => {
        const vr = rectToView(mnrRect.x0, mnrRect.y0, mnrRect.x1, mnrRect.y1, flipped, plotW, plotL);
        return (
          <rect
            x={vr.x}
            y={vr.y}
            width={vr.w}
            height={vr.h}
            fill="rgba(220, 38, 38, 0.06)"
            stroke="#DC2626"
            strokeWidth={1 * cs}
            shapeRendering="crispEdges"
            onMouseEnter={() => onHoverTip?.(mnrRect.label ?? 'M&R Repair Area · Workshop & paint booth')}
            onMouseLeave={() => onHoverTip?.(null)}
          />
        );
      })()}

      {mnrWorkRect && (() => {
        const vr = rectToView(mnrWorkRect.x0, mnrWorkRect.y0, mnrWorkRect.x1, mnrWorkRect.y1, flipped, plotW, plotL);
        return (
          <rect
            x={vr.x}
            y={vr.y}
            width={vr.w}
            height={vr.h}
            fill="#E5E7EB"
            stroke="#9CA3AF"
            strokeWidth={0.7 * cs}
            shapeRendering="crispEdges"
            onMouseEnter={() => onHoverTip?.(mnrWorkRect.label ?? 'M&R Workshop / spare store')}
            onMouseLeave={() => onHoverTip?.(null)}
          />
        );
      })()}

      {mnrPaintRect && (() => {
        const vr = rectToView(mnrPaintRect.x0, mnrPaintRect.y0, mnrPaintRect.x1, mnrPaintRect.y1, flipped, plotW, plotL);
        return (
          <rect
            x={vr.x}
            y={vr.y}
            width={vr.w}
            height={vr.h}
            fill="#E5E7EB"
            stroke="#9CA3AF"
            strokeWidth={0.7 * cs}
            shapeRendering="crispEdges"
            onMouseEnter={() => onHoverTip?.(mnrPaintRect.label ?? 'M&R Paint booth & compressor')}
            onMouseLeave={() => onHoverTip?.(null)}
          />
        );
      })()}

      {/* MNR Repair Spots (areas table) */}
      {areas.map((a) => {
        if (a.x0 === null || a.y0 === null || a.x1 === null || a.y1 === null) return null;
        const svr = rectToView(Number(a.x0), Number(a.y0), Number(a.x1), Number(a.y1), flipped, plotW, plotL);
        const ft = resolveAreaSizeFt(a, mnrSpotsObj);
        const isSel = selectedAreaCode === a.code;
        return (
          <g
            key={a.id}
            className="cursor-pointer"
            onClick={(e) => {
              e.stopPropagation();
              onSelectArea?.(a);
            }}
            onMouseEnter={() => onHoverTip?.(`MNR ${a.code} (${ft} ft repair spot) · ${a.name}`)}
            onMouseLeave={() => onHoverTip?.(null)}
          >
            <rect
              x={svr.x}
              y={svr.y}
              width={svr.w}
              height={svr.h}
              fill="rgba(220, 38, 38, 0.08)"
              stroke={isSel ? '#E88B2A' : '#DC2626'}
              strokeWidth={(isSel ? 2.2 : 0.9) * cs}
              strokeDasharray={`${3 * cs} ${2 * cs}`}
              shapeRendering="crispEdges"
            />
            {!mini && zoomPct >= 140 && (
              <text
                x={round2(svr.x + svr.w / 2)}
                y={round2(svr.y + svr.h / 2)}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={9 * cs}
                fontWeight={700}
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                fill="#991B1B"
                pointerEvents="none"
              >
                {a.code}
              </text>
            )}
          </g>
        );
      })}

      {/* LAYER 3: Optional blue rounded truck route */}
      {layers.truckRoute && !mini && truckRoutePath && (
        <path
          d={truckRoutePath}
          fill="none"
          stroke="#2563EB"
          strokeWidth={2 * cs}
          strokeOpacity={0.8}
          strokeDasharray={`${8 * cs} ${5 * cs}`}
          markerMid={`url(#tr-arrow-${uniqueId})`}
          markerEnd={`url(#tr-arrow-${uniqueId})`}
          pointerEvents="none"
        />
      )}

      {/* LAYER 4: Block yellow dashed outlines */}
      {blocks.map((b) => {
        if (b.x0 === null || b.y0 === null || b.x1 === null || b.y1 === null) return null;
        const vr = rectToView(Number(b.x0), Number(b.y0), Number(b.x1), Number(b.y1), flipped, plotW, plotL);
        const isSelBlock = selectedBlockCode === b.code;
        const st = blockStats.get(b.code) ?? { boxes: 0, cap: 0, freeGround: 0 };
        return (
          <rect
            key={b.id}
            x={vr.x}
            y={vr.y}
            width={vr.w}
            height={vr.h}
            fill="rgba(255,255,255,0.22)"
            stroke={isSelBlock ? '#E88B2A' : '#CA8A04'}
            strokeWidth={(isSelBlock ? 2 : 1) * cs}
            strokeDasharray={isSelBlock ? undefined : `${3 * cs} ${2 * cs}`}
            shapeRendering="crispEdges"
            className="cursor-pointer"
            onClick={(e) => {
              e.stopPropagation();
              onSelectBlock?.(b.code);
            }}
            onMouseEnter={() =>
              onHoverTip?.(
                `Block ${b.code} (${b.size_ft} ft) · ${st.boxes}/${st.cap} boxes (${st.freeGround} free ground) · ${b.served_from}${b.use_note ? ` · ${b.use_note}` : ''}`
              )
            }
            onMouseLeave={() => onHoverTip?.(null)}
          />
        );
      })}

      {/* LAYER 5: Slots & crisp 3D container stacks */}
      {slots.map((s) => {
        if (s.x === null || s.y === null || s.w === null || s.l === null) return null;
        const vr = rectToView(
          Number(s.x),
          Number(s.y),
          Number(s.x) + Number(s.w),
          Number(s.y) + Number(s.l),
          flipped,
          plotW,
          plotL
        );
        const count = s.height;
        const topBox = count > 0 ? s.tiers[count - 1] : undefined;
        const stock = topBox ? stockByVisitId?.get(topBox.visit_id) : undefined;
        const isSelected = selectedSlotCode === s.code;
        const isHovered = hoveredSlotCode === s.code;
        const isLocated = Boolean(highlightedSlotCodes?.has(s.code));
        const dimmed = matchingSlotCodes !== null && !matchingSlotCodes.has(s.code);
        const isReserved = count === 0 && s.reserved_tiers.length > 0;

        const baseFill = s.blocked_reason
          ? '#FEE2E2'
          : topBox
            ? getSlotFillColor(
                {
                  status: topBox.status,
                  line: topBox.line ?? stock?.owner_name,
                  grade: topBox.grade,
                  dwellDays: stock?.dwell_days_ist,
                  sizeType: stock?.type_group ?? stock?.iso_code,
                  sizeFt: s.size_ft,
                  stackHeight: count,
                  maxTiers: s.max_tiers,
                  photoStatus: topBox.photo_status,
                  isPhotoOverdue: overdueVisitIds?.has(topBox.visit_id),
                },
                colorBy
              )
            : isReserved
              ? 'rgba(254, 243, 199, 0.85)'
              : 'rgba(255,255,255,0.55)';

        const topFaceOffset = count >= 2 ? Math.max(0.32, Math.min(0.75, 2.2 * cs * Math.min(2, count - 1))) : 0;

        return (
          <g
            key={s.slot_id}
            opacity={dimmed ? 0.22 : 1}
            className="cursor-pointer"
            onClick={(e) => {
              e.stopPropagation();
              onSelectSlot?.(s);
            }}
            onMouseEnter={() => {
              if (s.blocked_reason) {
                onHoverTip?.(`${s.code} · BLOCKED (${s.blocked_reason})`);
              } else if (topBox) {
                const dwellStr = stock ? ` · ${stock.dwell_days_ist}d` : '';
                const lineStr = topBox.line ?? stock?.owner_name ?? '';
                onHoverTip?.(
                  `${s.code} (${count}/${s.max_tiers}) · ${topBox.container_no}${lineStr ? ` · ${lineStr}` : ''} · ${topBox.status}${dwellStr}`
                );
              } else if (isReserved) {
                onHoverTip?.(`${s.code} · Reserved (${s.size_ft} ft)`);
              } else {
                onHoverTip?.(`${s.code} · Empty (${s.size_ft} ft)`);
              }
            }}
            onMouseLeave={() => onHoverTip?.(null)}
          >
            {/* Ground footprint */}
            <rect
              x={vr.x}
              y={vr.y}
              width={vr.w}
              height={vr.h}
              fill={count > 0 ? shadeHex(baseFill, -24) : baseFill}
              stroke={s.blocked_reason ? '#DC2626' : count > 0 ? shadeHex(baseFill, -38) : isReserved ? '#D97706' : '#CBD5E1'}
              strokeWidth={(s.blocked_reason ? 0.9 : 0.6) * cs}
              shapeRendering="crispEdges"
            />

            {/* Blocked diagonal hatch */}
            {s.blocked_reason && (
              <rect
                x={vr.x}
                y={vr.y}
                width={vr.w}
                height={vr.h}
                fill={`url(#eyp-blocked-${uniqueId})`}
                pointerEvents="none"
              />
            )}

            {/* 3D top face shifted up-left for Tier 2+ */}
            {count >= 2 && (
              <rect
                x={round2(vr.x - topFaceOffset)}
                y={round2(vr.y - topFaceOffset)}
                width={vr.w}
                height={vr.h}
                fill={baseFill}
                stroke="#FFFFFF"
                strokeWidth={0.55 * cs}
                shapeRendering="crispEdges"
              />
            )}

            {/* Single tier face */}
            {count === 1 && (
              <rect
                x={vr.x}
                y={vr.y}
                width={vr.w}
                height={vr.h}
                fill={baseFill}
                stroke={shadeHex(baseFill, -30)}
                strokeWidth={0.6 * cs}
                shapeRendering="crispEdges"
              />
            )}

            {/* Selection / Locator / Hover ring */}
            {(isSelected || isLocated || isHovered) && (
              <rect
                x={round2(vr.x - topFaceOffset - 0.5)}
                y={round2(vr.y - topFaceOffset - 0.5)}
                width={round2(vr.w + topFaceOffset + 1)}
                height={round2(vr.h + topFaceOffset + 1)}
                fill="none"
                stroke={isSelected || isLocated ? '#E88B2A' : '#0A1628'}
                strokeWidth={(isSelected || isLocated ? 2.4 : 1.4) * cs}
                pointerEvents="none"
              />
            )}

            {/* Progressive zoom labels inside stacks */}
            {showTierDots && count > 0 && !showLast4 && !showFullNo && (
              <text
                x={round2(vr.x + vr.w / 2 - topFaceOffset / 2)}
                y={round2(vr.y + vr.h / 2 - topFaceOffset / 2)}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={9 * cs}
                fontWeight={700}
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                fill={colorBy === 'Dwell' && (stock?.dwell_days_ist ?? 0) <= 7 ? '#0F172A' : '#FFFFFF'}
                pointerEvents="none"
              >
                {count}
              </text>
            )}

            {(showLast4 || showFullNo) && topBox && (
              <text
                x={round2(vr.x + vr.w / 2 - topFaceOffset / 2)}
                y={round2(vr.y + vr.h / 2 - topFaceOffset / 2)}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={(showFullNo ? 8.5 : 9) * cs}
                fontWeight={700}
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                fill={colorBy === 'Dwell' && (stock?.dwell_days_ist ?? 0) <= 7 ? '#0F172A' : '#FFFFFF'}
                pointerEvents="none"
              >
                {showFullNo ? topBox.container_no : topBox.container_no.slice(-4)}
              </text>
            )}

            {showSlotId && count === 0 && !s.blocked_reason && (
              <text
                x={round2(vr.x + vr.w / 2)}
                y={round2(vr.y + vr.h / 2)}
                textAnchor="middle"
                dominantBaseline="central"
                fontSize={7.5 * cs}
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                fill="#64748B"
                pointerEvents="none"
              >
                {s.code}
              </text>
            )}
          </g>
        );
      })}

      {/* LAYER 6: ECH haul route */}
      {echRoutePath && (
        <path
          d={echRoutePath}
          fill="none"
          stroke="#0F172A"
          strokeWidth={2.2 * cs}
          strokeDasharray={`${5 * cs} ${3 * cs}`}
          markerEnd={`url(#rt-arrow-${uniqueId})`}
          pointerEvents="none"
        />
      )}

      {/* LAYER 7: Cameras FOV cones */}
      {layers.cameras && !mini && (
        <g pointerEvents="none">
          {cameras.map((cam) => {
            const p = toView(cam.x, cam.y, flipped, plotW, plotL);
            return (
              <g key={cam.id}>
                <path
                  d={getCameraConePathView(p.X, p.Y, cam.facing_deg, cam.fov_deg, cam.range_m, flipped, plotW, plotL)}
                  fill="rgba(37, 99, 235, 0.11)"
                  stroke="rgba(37, 99, 235, 0.35)"
                  strokeWidth={0.7 * cs}
                />
                <circle cx={p.X} cy={p.Y} r={2.8 * cs} fill="#1D4ED8" stroke="#FFFFFF" strokeWidth={0.8 * cs} />
              </g>
            );
          })}
        </g>
      )}

      {/* LAYER 8: Light masts & fire points */}
      {layers.lightsFire && !mini && (
        <g pointerEvents="none">
          {lightMasts.map((lm, i) => {
            const p = toView(lm.x, lm.y, flipped, plotW, plotL);
            return (
              <circle
                key={`lm-${i}`}
                cx={p.X}
                cy={p.Y}
                r={3.5 * cs}
                fill="#FACC15"
                stroke="#713F12"
                strokeWidth={0.9 * cs}
              />
            );
          })}
          {firePoints.map((fp, i) => {
            const p = toView(fp.x, fp.y, flipped, plotW, plotL);
            return (
              <rect
                key={`fp-${i}`}
                x={p.X - 3 * cs}
                y={p.Y - 3 * cs}
                width={6 * cs}
                height={6 * cs}
                fill="#EF4444"
                stroke="#FFFFFF"
                strokeWidth={0.7 * cs}
              />
            );
          })}
        </g>
      )}

      {/* LAYER 9: Dimensions */}
      {layers.dimensions && !mini && (
        <g pointerEvents="none">
          <line
            x1={plotRect.x}
            y1={plotRect.y - 4.5 * cs}
            x2={plotRect.x + plotRect.w}
            y2={plotRect.y - 4.5 * cs}
            stroke="#64748B"
            strokeWidth={1 * cs}
          />
          <text
            x={round2(plotRect.x + plotRect.w / 2)}
            y={round2(plotRect.y - 7.5 * cs)}
            textAnchor="middle"
            fontSize={10 * cs}
            fontWeight={600}
            fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
            fill="#475569"
          >
            {plotL.toFixed(2)} m
          </text>
          <line
            x1={plotRect.x + plotRect.w + 4.5 * cs}
            y1={plotRect.y}
            x2={plotRect.x + plotRect.w + 4.5 * cs}
            y2={plotRect.y + plotRect.h}
            stroke="#64748B"
            strokeWidth={1 * cs}
          />
          <text
            x={round2(plotRect.x + plotRect.w + 8 * cs)}
            y={round2(plotRect.y + plotRect.h / 2)}
            textAnchor="start"
            dominantBaseline="central"
            fontSize={10 * cs}
            fontWeight={600}
            fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
            fill="#475569"
          >
            {plotW.toFixed(2)} m
          </text>
          {pavedRoads
            .filter((r) => r.width >= 11 && !r.name.toLowerCase().startsWith('k/l') && !r.name.toLowerCase().includes('lane behind'))
            .map((r) => {
              const p = toView(
                (r.x0 + r.x1) / 2 + (r.x1 - r.x0 > 30 ? 14 : 0),
                (r.y0 + r.y1) / 2 + (r.y1 - r.y0 > 30 ? 14 : 0),
                flipped,
                plotW,
                plotL
              );
              return (
                <text
                  key={`dim-${r.name}`}
                  x={p.X}
                  y={p.Y}
                  textAnchor="middle"
                  dominantBaseline="central"
                  fontSize={9 * cs}
                  fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                  fill="#64748B"
                >
                  {r.width.toFixed(1)} m
                </text>
              );
            })}
        </g>
      )}

      {/* LAYER 10: Measure tool overlay */}
      {measureViewPts.length > 0 && (
        <g pointerEvents="none">
          {measureViewPts.map((p, i) => (
            <circle key={i} cx={p.X} cy={p.Y} r={4 * cs} fill="#E88B2A" stroke="#0A1628" strokeWidth={1.2 * cs} />
          ))}
          {(measureViewPts.length >= 2 || (measureViewPts.length === 1 && measureCursorView)) && (() => {
            const p0 = measureViewPts[0]!;
            const p1 = measureViewPts.length >= 2 ? measureViewPts[1]! : measureCursorView!;
            return (
              <>
                <line
                  x1={p0.X}
                  y1={p0.Y}
                  x2={p1.X}
                  y2={p1.Y}
                  stroke="#E88B2A"
                  strokeWidth={2 * cs}
                  strokeDasharray={`${4 * cs} ${3 * cs}`}
                />
                {measureDistM !== null && (
                  <g transform={`translate(${(p0.X + p1.X) / 2}, ${(p0.Y + p1.Y) / 2 - 10 * cs})`}>
                    <rect x={-28 * cs} y={-9 * cs} width={56 * cs} height={18 * cs} rx={4 * cs} fill="#0A1628" />
                    <text
                      x={0}
                      y={0}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontSize={10 * cs}
                      fontWeight={700}
                      fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                      fill="#FFFFFF"
                    >
                      {measureDistM.toFixed(2)} m
                    </text>
                  </g>
                )}
              </>
            );
          })()}
        </g>
      )}

      {/* LAYER 11: Collision-resolved upright horizontal text labels */}
      <g pointerEvents="none">
        {labelPlan.bayRowLabels.map((lbl) => (
          <text
            key={lbl.key}
            x={lbl.cx}
            y={lbl.cy}
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={10 * cs}
            fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
            fill="#64748B"
          >
            {lbl.text}
          </text>
        ))}

        {labelPlan.areaLabels.map((a) => (
          <text
            key={a.key}
            x={a.cx}
            y={a.cy}
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={11 * cs}
            fontWeight={600}
            fill={a.color}
          >
            {a.text}
          </text>
        ))}

        {labelPlan.roadLabels.map((r) => (
          <text
            key={r.key}
            x={r.cx}
            y={r.cy}
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={11 * cs}
            fontWeight={600}
            fill="#7A7368"
          >
            {r.text}
          </text>
        ))}

        {labelPlan.badges.map((bd) => (
          <g
            key={bd.blockCode}
            pointerEvents="auto"
            className="cursor-pointer"
            onClick={(e) => {
              e.stopPropagation();
              onSelectBlock?.(bd.blockCode);
            }}
          >
            <rect
              x={round2(bd.cx - (bd.wPx * cs) / 2)}
              y={round2(bd.cy - (bd.hPx * cs) / 2)}
              width={round2(bd.wPx * cs)}
              height={round2(bd.hPx * cs)}
              rx={round2((bd.hPx * cs) / 2)}
              fill={getBlockColor(bd.blockCode)}
              stroke="#FFFFFF"
              strokeWidth={1.1 * cs}
            />
            <text
              x={bd.cx}
              y={bd.cy}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize={(mini ? 9 : 11) * cs}
              fontWeight={700}
              fill="#FFFFFF"
            >
              {bd.text}
            </text>
          </g>
        ))}

        {/* Priority 1: IN / OUT badges + directional chevrons */}
        <g>
          <polyline
            points={chevronPoints(gateDirArrows.inPos.X, gateDirArrows.inPos.Y, gateDirArrows.inDx, gateDirArrows.inDy, 10, cs)}
            fill="none"
            stroke="#15803D"
            strokeWidth={1.8 * cs}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <polyline
            points={chevronPoints(gateDirArrows.outPos.X, gateDirArrows.outPos.Y, gateDirArrows.outDx, gateDirArrows.outDy, 10, cs)}
            fill="none"
            stroke="#1D4ED8"
            strokeWidth={1.8 * cs}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <rect
            x={round2(labelPlan.inPt.X - 13 * cs)}
            y={round2(labelPlan.inPt.Y - 8 * cs)}
            width={round2(26 * cs)}
            height={round2(16 * cs)}
            rx={round2(4 * cs)}
            fill="#15803D"
          />
          <text
            x={labelPlan.inPt.X}
            y={labelPlan.inPt.Y}
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={(mini ? 9 : 12) * cs}
            fontWeight={700}
            fill="#FFFFFF"
          >
            IN
          </text>
          <rect
            x={round2(labelPlan.outPt.X - 17 * cs)}
            y={round2(labelPlan.outPt.Y - 8 * cs)}
            width={round2(34 * cs)}
            height={round2(16 * cs)}
            rx={round2(4 * cs)}
            fill="#1D4ED8"
          />
          <text
            x={labelPlan.outPt.X}
            y={labelPlan.outPt.Y}
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={(mini ? 9 : 12) * cs}
            fontWeight={700}
            fill="#FFFFFF"
          >
            OUT
          </text>
        </g>
      </g>
    </g>
  );

  if (standaloneSvg) {
    const vb =
      !hasMetreCoords && autoGrid
        ? `0 0 ${autoGrid.width} ${autoGrid.height}`
        : `${bounds.minX} ${bounds.minY} ${bounds.w} ${bounds.h}`;
    return (
      <svg
        viewBox={vb}
        className="h-full w-full select-none"
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label={`Yard map for ${layout.name}`}
      >
        {innerContent}
      </svg>
    );
  }

  return innerContent;
});
