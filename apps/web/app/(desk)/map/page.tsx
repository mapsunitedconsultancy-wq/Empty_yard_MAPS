'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeftRight,
  Ban,
  CheckCircle2,
  ChevronRight,
  Expand,
  ExternalLink,
  FileText,
  Filter,
  Info,
  Layers,
  Maximize2,
  Navigation,
  Printer,
  Ruler,
  Search,
  Shrink,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useDepotSession } from '@/components/providers';
import {
  DEFAULT_MAP_LAYERS,
  YardLayoutSvg,
  resolveAreaSizeFt,
  type ColorByMode,
  type EchRouteOverlay,
  type MapLayerFlags,
} from '@/components/map/yard-layout-svg';
import { PlanInfoPanel } from '@/components/map/plan-info-panel';
import { EmptyTableState, ErrorBanner, PageSkeleton } from '@/components/ui/enterprise-states';
import { GradeChip, StatusChip } from '@/components/ui/status-chip';
import {
  useContainerDetail,
  useDailyStock,
  useGateMasters,
  usePendingPhotos,
  useYardMapData,
  type DailyStockRow,
  type SlotStackRow,
} from '@/lib/data';
import { formatIstDateTime } from '@/lib/domain/dates';
import { getLegendItems, getPhotoStateLabel } from '@/lib/domain/map-colors';
import { parseLocationId } from '@/lib/domain/yard';
import {
  DEFAULT_PLOT_L,
  DEFAULT_PLOT_W,
  ZOOM_DROPDOWN_STEPS,
  clampLandscapePan,
  computeEchRoute,
  computeLandscapeFit,
  fromView,
  getViewBounds,
  nextDiscreteZoomStep,
  rectToView,
  zoomLandscapeAtPoint,
  type RoadRect,
} from '@/lib/domain/yard-view';
import { syncSend } from '@/lib/sync';

const LAYERS_STORAGE_KEY = 'eyp_map_layers_v1';
const FLIP_STORAGE_KEY = 'eyp_map_flip_v1';
const COLOR_STORAGE_KEY = 'eyp_map_color_v1';

interface LocatorItem {
  key: string;
  kind: 'container' | 'slot' | 'block' | 'area';
  label: string;
  sublabel: string;
  slotCode?: string;
  blockCode?: string;
  areaCode?: string;
}

function YardMapContent() {
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const { activeDepotId } = useDepotSession();

  const mapQuery = useYardMapData(activeDepotId);
  const stockQuery = useDailyStock(activeDepotId);
  const pendingPhotosQuery = usePendingPhotos(activeDepotId);
  const mastersQuery = useGateMasters(activeDepotId);

  const layout = mapQuery.data?.layout ?? null;
  const blocks = useMemo(() => mapQuery.data?.blocks ?? [], [mapQuery.data?.blocks]);
  const features = useMemo(() => mapQuery.data?.features ?? [], [mapQuery.data?.features]);
  const areas = useMemo(() => mapQuery.data?.areas ?? [], [mapQuery.data?.areas]);
  const slots = useMemo(() => mapQuery.data?.slots ?? [], [mapQuery.data?.slots]);

  const hasMetreCoords = useMemo(
    () =>
      Boolean(layout?.plot_w_m && layout?.plot_l_m) &&
      slots.some((s) => s.x !== null && s.y !== null && s.w !== null && s.l !== null),
    [layout, slots]
  );

  const plotW = hasMetreCoords ? Number(layout?.plot_w_m ?? DEFAULT_PLOT_W) : DEFAULT_PLOT_W;
  const plotL = hasMetreCoords ? Number(layout?.plot_l_m ?? DEFAULT_PLOT_L) : DEFAULT_PLOT_L;

  // Lookup maps from live views
  const stockByVisitId = useMemo(() => {
    const m = new Map<string, DailyStockRow>();
    for (const r of stockQuery.data ?? []) {
      m.set(r.visit_id, r);
    }
    return m;
  }, [stockQuery.data]);

  const overdueVisitIds = useMemo(() => {
    const s = new Set<string>();
    for (const p of pendingPhotosQuery.data ?? []) {
      if (p.is_overdue) s.add(p.visit_id);
    }
    return s;
  }, [pendingPhotosQuery.data]);

  const pendingPhotoVisitIds = useMemo(() => {
    const s = new Set<string>();
    for (const p of pendingPhotosQuery.data ?? []) {
      s.add(p.visit_id);
    }
    return s;
  }, [pendingPhotosQuery.data]);

  const lineOptions = useMemo(() => {
    const fromMasters = (mastersQuery.data?.parties ?? [])
      .filter((p) => p.kind === 'line' || p.kind === 'shipping_line')
      .map((p) => p.short_name || p.name);
    const fromSlots = slots.flatMap((s) => s.tiers.map((t) => t.line ?? '')).filter(Boolean);
    return Array.from(new Set([...fromMasters, ...fromSlots])).sort();
  }, [mastersQuery.data?.parties, slots]);

  // UI preferences (UI-only in localStorage, never business data)
  const [layers, setLayers] = useState<MapLayerFlags>(DEFAULT_MAP_LAYERS);
  const [flipped, setFlipped] = useState(false);
  const [colorBy, setColorBy] = useState<ColorByMode>('Status');

  useEffect(() => {
    try {
      const savedLayers = localStorage.getItem(LAYERS_STORAGE_KEY);
      if (savedLayers) {
        setLayers({ ...DEFAULT_MAP_LAYERS, ...(JSON.parse(savedLayers) as Partial<MapLayerFlags>) });
      }
      const savedFlip = localStorage.getItem(FLIP_STORAGE_KEY);
      if (savedFlip === '1') setFlipped(true);
      const savedColor = localStorage.getItem(COLOR_STORAGE_KEY) as ColorByMode | null;
      if (savedColor && ['Status', 'Line', 'Grade', 'Dwell', 'SizeType', 'StackHeight', 'Photos'].includes(savedColor)) {
        setColorBy(savedColor);
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(LAYERS_STORAGE_KEY, JSON.stringify(layers));
    } catch {
      // Ignore storage errors
    }
  }, [layers]);

  useEffect(() => {
    try {
      localStorage.setItem(FLIP_STORAGE_KEY, flipped ? '1' : '0');
    } catch {
      // Ignore storage errors
    }
  }, [flipped]);

  useEffect(() => {
    try {
      localStorage.setItem(COLOR_STORAGE_KEY, colorBy);
    } catch {
      // Ignore storage errors
    }
  }, [colorBy]);

  // Search / Filters / Selection
  const initialLocate = searchParams.get('locate')?.toUpperCase() ?? '';
  const [searchText, setSearchText] = useState(initialLocate);
  const [searchOpen, setSearchOpen] = useState(false);
  const [highlightedSlotCodes, setHighlightedSlotCodes] = useState<Set<string>>(() => {
    const parsed = parseLocationId(initialLocate)?.slotCode;
    return parsed ? new Set([parsed]) : new Set();
  });

  const [filterBlock, setFilterBlock] = useState('');
  const [filterLine, setFilterLine] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterType, setFilterType] = useState('');
  const [filterPhotosPending, setFilterPhotosPending] = useState(false);

  const [filtersOpen, setFiltersOpen] = useState(false);
  const [layersOpen, setLayersOpen] = useState(false);
  const [planInfoOpen, setPlanInfoOpen] = useState(false);
  const [legendExpanded, setLegendExpanded] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);

  const [selectedSlotCode, setSelectedSlotCode] = useState<string | null>(null);
  const [selectedAreaCode, setSelectedAreaCode] = useState<string | null>(null);
  const [selectedBlockCode, setSelectedBlockCode] = useState<string | null>(null);
  const [panelTab, setPanelTab] = useState<'Stack' | 'Details' | 'History'>('Stack');
  const [showRoute, setShowRoute] = useState(false);
  const [hoverTip, setHoverTip] = useState<string | null>(null);

  // Measure tool
  const [measureMode, setMeasureMode] = useState(false);
  const [measurePoints, setMeasurePoints] = useState<[number, number][]>([]);
  const [measureCursor, setMeasureCursor] = useState<[number, number] | null>(null);

  // Slot drawer actions
  const [shiftVisitId, setShiftVisitId] = useState<string | null>(null);
  const [shiftBoxNo, setShiftBoxNo] = useState<string | null>(null);
  const [shiftDestSlotId, setShiftDestSlotId] = useState<string>('');
  const [blockReason, setBlockReason] = useState('');
  const [actionMsg, setActionMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [actionBusy, setActionBusy] = useState(false);

  // Camera state
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const [vpSize, setVpSize] = useState({ width: 1000, height: 600 });
  const [fitScale, setFitScale] = useState(6);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [flyMs, setFlyMs] = useState(0);
  const [isPanning, setIsPanning] = useState(false);
  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    startPanX: number;
    startPanY: number;
  }>({ active: false, moved: false, startX: 0, startY: 0, startPanX: 0, startPanY: 0 });
  const hasFittedRef = useRef(false);

  const rightOverlayW = planInfoOpen || selectedSlotCode || selectedAreaCode ? 360 : 0;
  const effScale = fitScale * zoom;
  const zoomPct = Math.round(zoom * 100);

  const fitView = useCallback(
    (animate = false, flipOverride?: boolean) => {
      const f = flipOverride ?? flipped;
      const res = computeLandscapeFit(vpSize.width, vpSize.height, f, 14, 0, plotW, plotL);
      setFlyMs(animate ? 260 : 0);
      setFitScale(res.fitScale);
      setZoom(1);
      setPan({ x: res.panX, y: res.panY });
    },
    [flipped, vpSize.width, vpSize.height, plotW, plotL]
  );

  // Track viewport size with ResizeObserver
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const update = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 40 && rect.height > 40) {
        setVpSize({ width: rect.width, height: rect.height });
      }
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isFullscreen]);

  // Auto-fit on mount / layout change
  useEffect(() => {
    if (!layout || vpSize.width < 80 || vpSize.height < 80) return;
    if (!hasFittedRef.current) {
      fitView(false);
      hasFittedRef.current = true;
    } else if (zoom <= 1.02) {
      fitView(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layout?.id, vpSize.width, vpSize.height]);

  // Fly to a world rectangle (smooth 360ms transition)
  const flyToWorldRect = useCallback(
    (x0: number, y0: number, x1: number, y1: number, targetMaxZoom = 4.2) => {
      if (!hasMetreCoords) return;
      const vr = rectToView(x0, y0, x1, y1, flipped, plotW, plotL);
      const availW = Math.max(200, vpSize.width - rightOverlayW - 80);
      const availH = Math.max(160, vpSize.height - 80);
      const desiredEff = Math.min(availW / Math.max(4, vr.w), availH / Math.max(4, vr.h));
      const nextZoom = Math.min(targetMaxZoom, Math.max(1.5, desiredEff / Math.max(0.5, fitScale)));
      const nextEff = fitScale * nextZoom;
      const cx = vr.x + vr.w / 2;
      const cy = vr.y + vr.h / 2;
      const targetScreenX = (vpSize.width - rightOverlayW) / 2;
      const targetScreenY = vpSize.height / 2;
      const rawX = targetScreenX - cx * nextEff;
      const rawY = targetScreenY - cy * nextEff;
      const clamped = clampLandscapePan(rawX, rawY, nextZoom, fitScale, vpSize.width, vpSize.height, flipped, plotW, plotL);
      setFlyMs(360);
      setZoom(nextZoom);
      setPan(clamped);
    },
    [hasMetreCoords, flipped, plotW, plotL, vpSize.width, vpSize.height, rightOverlayW, fitScale]
  );

  const focusBlock = useCallback(
    (blockCode: string) => {
      const blk = blocks.find((b) => b.code === blockCode);
      if (!blk) return;
      setSelectedBlockCode(blockCode);
      setSelectedSlotCode(null);
      setSelectedAreaCode(null);
      if (blk.x0 !== null && blk.y0 !== null && blk.x1 !== null && blk.y1 !== null) {
        flyToWorldRect(Number(blk.x0) - 4, Number(blk.y0) - 4, Number(blk.x1) + 4, Number(blk.y1) + 4, 3.2);
      }
    },
    [blocks, flyToWorldRect]
  );

  const focusSlot = useCallback(
    (slot: SlotStackRow) => {
      setSelectedSlotCode(slot.code);
      setSelectedAreaCode(null);
      setSelectedBlockCode(null);
      setPlanInfoOpen(false);
      setPanelTab('Stack');
      setShowRoute(false);
      setShiftVisitId(null);
      setShiftBoxNo(null);
      setActionMsg(null);
      if (slot.x !== null && slot.y !== null && slot.w !== null && slot.l !== null) {
        flyToWorldRect(Number(slot.x) - 5, Number(slot.y) - 5, Number(slot.x) + Number(slot.w) + 5, Number(slot.y) + Number(slot.l) + 5, 4.0);
      }
    },
    [flyToWorldRect]
  );

  // Active selected slot / area / container detail
  const selectedSlot = useMemo(
    () => slots.find((s) => s.code === selectedSlotCode) ?? null,
    [slots, selectedSlotCode]
  );

  const selectedArea = useMemo(
    () => areas.find((a) => a.code === selectedAreaCode) ?? null,
    [areas, selectedAreaCode]
  );

  const mnrSpotsObj = useMemo(() => {
    const row = features.find((f) => f.kind === 'structure');
    return ((row?.geom as Record<string, unknown> | undefined)?.mnr_spots ?? {}) as Record<
      string,
      Record<string, unknown>
    >;
  }, [features]);

  const primaryTierBox = useMemo(() => {
    if (!selectedSlot || selectedSlot.tiers.length === 0) return null;
    return selectedSlot.tiers[selectedSlot.tiers.length - 1] ?? null;
  }, [selectedSlot]);

  // Lazy load full record only when Details or History tab is viewed
  const containerDetailQuery = useContainerDetail(
    panelTab !== 'Stack' && activeDepotId ? activeDepotId : null,
    panelTab !== 'Stack' && primaryTierBox ? primaryTierBox.container_no : ''
  );

  // Live metrics
  const stats = useMemo(() => {
    let boxes = 0;
    let teu = 0;
    let cap = 0;
    let blocked = 0;
    for (const s of slots) {
      boxes += s.height;
      teu += s.size_ft >= 40 ? s.height * 2 : s.height;
      cap += s.max_tiers;
      if (s.blocked_reason) blocked += 1;
    }
    const fillPct = cap > 0 ? Math.round((boxes / cap) * 100) : 0;
    return { boxes, teu, cap, fillPct, blocked };
  }, [slots]);

  // Filters
  const activeFilterCount =
    (filterBlock ? 1 : 0) +
    (filterLine ? 1 : 0) +
    (filterStatus ? 1 : 0) +
    (filterType ? 1 : 0) +
    (filterPhotosPending ? 1 : 0);

  const matchingSlotCodes = useMemo(() => {
    if (activeFilterCount === 0) return null;
    const set = new Set<string>();
    for (const s of slots) {
      if (filterBlock && s.block_code !== filterBlock) continue;
      if (s.tiers.length === 0) {
        if (!filterLine && !filterStatus && !filterType && !filterPhotosPending) {
          set.add(s.code);
        }
        continue;
      }
      const matchAny = s.tiers.some((t) => {
        const stock = stockByVisitId.get(t.visit_id);
        if (filterLine) {
          const lineName = (t.line ?? stock?.owner_name ?? '').toUpperCase();
          if (!lineName.includes(filterLine.toUpperCase())) return false;
        }
        if (filterStatus) {
          if (t.status.toLowerCase() !== filterStatus.toLowerCase()) return false;
        }
        if (filterType) {
          const tg = (stock?.type_group ?? stock?.iso_code ?? `${s.size_ft}`).toUpperCase();
          if (!tg.includes(filterType.toUpperCase())) return false;
        }
        if (filterPhotosPending) {
          const ps = getPhotoStateLabel(t.photo_status, overdueVisitIds.has(t.visit_id));
          if (ps !== 'Pending' && ps !== 'Overdue' && !pendingPhotoVisitIds.has(t.visit_id)) {
            return false;
          }
        }
        return true;
      });
      if (matchAny) set.add(s.code);
    }
    return set;
  }, [activeFilterCount, slots, filterBlock, filterLine, filterStatus, filterType, filterPhotosPending, stockByVisitId, overdueVisitIds, pendingPhotoVisitIds]);

  // Locator suggestions
  const locatorResults = useMemo<LocatorItem[]>(() => {
    const q = searchText.trim().toUpperCase();
    if (!q) return [];
    const results: LocatorItem[] = [];

    for (const b of blocks) {
      if (`BLOCK ${b.code}`.includes(q) || b.code.toUpperCase() === q) {
        results.push({
          key: `blk-${b.code}`,
          kind: 'block',
          label: `Block ${b.code}`,
          sublabel: `${b.size_ft} ft · ${b.bays_count}×${b.rows_count}×${b.max_tiers}`,
          blockCode: b.code,
        });
      }
    }

    for (const a of areas) {
      if (a.code.toUpperCase().includes(q) || a.name.toUpperCase().includes(q)) {
        results.push({
          key: `area-${a.code}`,
          kind: 'area',
          label: a.code,
          sublabel: a.name,
          areaCode: a.code,
        });
      }
    }

    for (const s of slots) {
      for (const t of s.tiers) {
        if (t.container_no.toUpperCase().includes(q)) {
          results.push({
            key: `box-${t.visit_id}`,
            kind: 'container',
            label: t.container_no,
            sublabel: `${s.code}-${t.tier} · ${t.status}${t.line ? ` · ${t.line}` : ''}`,
            slotCode: s.code,
          });
        }
      }
      if (s.code.toUpperCase().includes(q)) {
        results.push({
          key: `slot-${s.code}`,
          kind: 'slot',
          label: s.code,
          sublabel: `${s.size_ft} ft · ${s.height}/${s.max_tiers} occupied`,
          slotCode: s.code,
        });
      }
      if (results.length >= 16) break;
    }

    return results.slice(0, 14);
  }, [searchText, blocks, areas, slots]);

  const selectLocatorItem = (item: LocatorItem) => {
    setSearchOpen(false);
    setSearchText(item.label);
    if (item.kind === 'block' && item.blockCode) {
      setHighlightedSlotCodes(new Set());
      focusBlock(item.blockCode);
      return;
    }
    if (item.kind === 'area' && item.areaCode) {
      const ar = areas.find((a) => a.code === item.areaCode);
      if (ar) {
        setSelectedAreaCode(ar.code);
        setSelectedSlotCode(null);
        setPlanInfoOpen(false);
        if (ar.x0 !== null && ar.y0 !== null && ar.x1 !== null && ar.y1 !== null) {
          flyToWorldRect(Number(ar.x0) - 6, Number(ar.y0) - 6, Number(ar.x1) + 6, Number(ar.y1) + 6, 3.8);
        }
      }
      return;
    }
    if (item.slotCode) {
      const sl = slots.find((s) => s.code === item.slotCode);
      if (sl) {
        setHighlightedSlotCodes(new Set([sl.code]));
        focusSlot(sl);
      }
    }
  };

  // ECH haul route calculation from real DB road centrelines + ech_park feature
  const echRoute = useMemo<EchRouteOverlay | null>(() => {
    if (!showRoute || !hasMetreCoords) return null;
    const structureRow = features.find((f) => f.kind === 'structure');
    const echObj = (structureRow?.geom as Record<string, unknown> | undefined)?.ech_park as
      | { x0?: number; y0?: number; x1?: number; y1?: number }
      | undefined;
    const echPos = echObj
      ? {
          x: (Number(echObj.x0 ?? 65) + Number(echObj.x1 ?? 74)) / 2,
          y: (Number(echObj.y0 ?? 1) + Number(echObj.y1 ?? 6)) / 2,
        }
      : { x: 70, y: 3.6 };

    let target: { x: number; y: number } | null = null;
    if (selectedSlot && selectedSlot.x !== null && selectedSlot.y !== null && selectedSlot.w !== null && selectedSlot.l !== null) {
      target = {
        x: Number(selectedSlot.x) + Number(selectedSlot.w) / 2,
        y: Number(selectedSlot.y) + Number(selectedSlot.l) / 2,
      };
    } else if (selectedArea && selectedArea.x0 !== null && selectedArea.y0 !== null && selectedArea.x1 !== null && selectedArea.y1 !== null) {
      target = {
        x: (Number(selectedArea.x0) + Number(selectedArea.x1)) / 2,
        y: (Number(selectedArea.y0) + Number(selectedArea.y1)) / 2,
      };
    }
    if (!target) return null;

    const roadRects: RoadRect[] = features
      .filter((f) => f.kind === 'road')
      .map((f) => {
        const g = f.geom as Record<string, unknown>;
        return {
          name: f.name,
          x0: Number(g.x0 ?? 0),
          y0: Number(g.y0 ?? 0),
          x1: Number(g.x1 ?? 0),
          y1: Number(g.y1 ?? 0),
        };
      });

    return computeEchRoute(echPos, target, roadRects);
  }, [showRoute, hasMetreCoords, features, selectedSlot, selectedArea]);

  // Compatible destination slots for inline Quick Shift
  const compatibleShiftDestinations = useMemo(() => {
    if (!selectedSlot) return [];
    return slots
      .filter(
        (s) =>
          s.slot_id !== selectedSlot.slot_id &&
          s.size_ft === selectedSlot.size_ft &&
          !s.blocked_reason &&
          s.height < s.max_tiers
      )
      .slice(0, 120);
  }, [slots, selectedSlot]);

  // Keyboard shortcuts: 0 -> Fit, Esc -> Clear/Exit
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if (e.key === '0') {
        e.preventDefault();
        fitView(true);
      } else if (e.key === 'Escape') {
        if (measureMode) {
          setMeasureMode(false);
          setMeasurePoints([]);
          setMeasureCursor(null);
        } else if (isFullscreen) {
          setIsFullscreen(false);
        } else {
          setSelectedSlotCode(null);
          setSelectedAreaCode(null);
          setSelectedBlockCode(null);
          setPlanInfoOpen(false);
          setHighlightedSlotCodes(new Set());
          setFiltersOpen(false);
          setLayersOpen(false);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fitView, measureMode, isFullscreen]);

  // Wheel-at-cursor zoom
  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!hasMetreCoords) return;
    e.preventDefault();
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return;
    const pivotX = e.clientX - rect.left;
    const pivotY = e.clientY - rect.top;
    const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
    const res = zoomLandscapeAtPoint({
      panX: pan.x,
      panY: pan.y,
      currentZoom: zoom,
      nextZoom: zoom * factor,
      fitScale,
      pivotX,
      pivotY,
      viewportW: vpSize.width,
      viewportH: vpSize.height,
      flipped,
      plotW,
      plotL,
    });
    setFlyMs(0);
    setZoom(res.zoom);
    setPan({ x: res.panX, y: res.panY });
  };

  // Pointer drag pan + Measure clicks
  const screenToWorld = (clientX: number, clientY: number): [number, number] | null => {
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const vx = (sx - pan.x) / effScale;
    const vy = (sy - pan.y) / effScale;
    const wp = fromView(vx, vy, flipped, plotW, plotL);
    return [wp.x, wp.y];
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    setFiltersOpen(false);
    setLayersOpen(false);
    setSearchOpen(false);
    if (measureMode) {
      const wp = screenToWorld(e.clientX, e.clientY);
      if (!wp) return;
      setMeasurePoints((prev) => (prev.length >= 2 ? [wp] : [...prev, wp]));
      return;
    }
    dragRef.current = {
      active: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      startPanX: pan.x,
      startPanY: pan.y,
    };
    setIsPanning(true);
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (measureMode && measurePoints.length === 1) {
      const wp = screenToWorld(e.clientX, e.clientY);
      if (wp) setMeasureCursor(wp);
      return;
    }
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    if (Math.hypot(dx, dy) > 4) dragRef.current.moved = true;
    const clamped = clampLandscapePan(
      dragRef.current.startPanX + dx,
      dragRef.current.startPanY + dy,
      zoom,
      fitScale,
      vpSize.width,
      vpSize.height,
      flipped,
      plotW,
      plotL
    );
    setFlyMs(0);
    setPan(clamped);
  };

  const handleMouseUp = () => {
    if (dragRef.current.active) {
      dragRef.current.active = false;
      setIsPanning(false);
    }
  };

  // Write commands via shared offline-safe outbox (AGENTS.md Rule #1 & #8)
  async function handleConfirmShift(visitId: string, containerNo: string) {
    if (!activeDepotId || !shiftDestSlotId) return;
    const dest = slots.find((s) => s.slot_id === shiftDestSlotId);
    if (!dest) return;
    setActionBusy(true);
    setActionMsg(null);
    try {
      const toTier = dest.height + 1;
      const cmdId = await syncSend(
        'yard.move',
        {
          visit_id: visitId,
          to_slot_id: dest.slot_id,
          to_tier: toTier,
        },
        { depotId: activeDepotId }
      );
      setActionMsg({
        kind: 'ok',
        text: `Shift queued for ${containerNo} → ${dest.code}-${toTier} (${cmdId.slice(0, 8)}…)`,
      });
      setShiftVisitId(null);
      setShiftBoxNo(null);
      setShiftDestSlotId('');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['yard-map-bundle', activeDepotId] }),
        queryClient.invalidateQueries({ queryKey: ['daily-stock', activeDepotId] }),
      ]);
    } catch (err) {
      setActionMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Unable to shift container' });
    } finally {
      setActionBusy(false);
    }
  }

  async function handleToggleBlock(slot: SlotStackRow) {
    if (!activeDepotId) return;
    setActionBusy(true);
    setActionMsg(null);
    try {
      if (slot.blocked_reason) {
        const cmdId = await syncSend(
          'yard.unblock_slot',
          { slot_id: slot.slot_id, slot_code: slot.code },
          { depotId: activeDepotId }
        );
        setActionMsg({ kind: 'ok', text: `Unblock queued (${cmdId.slice(0, 8)}…) — syncing.` });
      } else {
        const reason = blockReason.trim() || 'Maintenance';
        const cmdId = await syncSend(
          'yard.block_slot',
          { slot_id: slot.slot_id, slot_code: slot.code, reason },
          { depotId: activeDepotId }
        );
        setBlockReason('');
        setActionMsg({ kind: 'ok', text: `Block queued (${cmdId.slice(0, 8)}…) — syncing.` });
      }
      await queryClient.invalidateQueries({ queryKey: ['yard-map-bundle', activeDepotId] });
    } catch (err) {
      setActionMsg({ kind: 'err', text: err instanceof Error ? err.message : 'Slot update failed' });
    } finally {
      setActionBusy(false);
    }
  }

  // Minimap viewport rectangle in view coordinates
  const minimapBounds = getViewBounds(flipped, plotW, plotL);
  const minimapViewport = useMemo(() => {
    const x = -pan.x / effScale;
    const y = -pan.y / effScale;
    const w = vpSize.width / effScale;
    const h = vpSize.height / effScale;
    return { x, y, w, h };
  }, [pan.x, pan.y, effScale, vpSize.width, vpSize.height]);

  const handleMinimapClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const rx = (e.clientX - rect.left) / rect.width;
    const ry = (e.clientY - rect.top) / rect.height;
    const vx = minimapBounds.minX + rx * minimapBounds.w;
    const vy = minimapBounds.minY + ry * minimapBounds.h;
    const rawX = vpSize.width / 2 - vx * effScale;
    const rawY = vpSize.height / 2 - vy * effScale;
    const clamped = clampLandscapePan(rawX, rawY, zoom, fitScale, vpSize.width, vpSize.height, flipped, plotW, plotL);
    setFlyMs(220);
    setPan(clamped);
  };

  // Scale bar dynamic calculation
  const scaleBarMetres = effScale >= 22 ? 10 : 20;
  const scaleBarPx = Math.min(130, Math.max(54, scaleBarMetres * effScale));

  const legendItems = useMemo(() => getLegendItems(colorBy, lineOptions), [colorBy, lineOptions]);

  // Loading & error guards (always before dereferencing query.data)
  if (mapQuery.error) {
    return (
      <div className="p-4">
        <ErrorBanner
          message="Unable to load yard layout and live stacks."
          onRetry={() => void mapQuery.refetch()}
        />
      </div>
    );
  }

  if (mapQuery.isLoading || !mapQuery.data) {
    return (
      <div className="p-4">
        <PageSkeleton title="Yard Map" />
      </div>
    );
  }

  if (!layout) {
    return (
      <div className="p-6">
        <div className="rounded-xl border border-[#E2DBD0] bg-white p-8 dark:border-slate-800 dark:bg-slate-900">
          <EmptyTableState
            title="Yard Map Not Assigned Yet"
            description="Your Super Admin account is active, but no yard map has been allotted to this email yet. Contact MAPS Support with your registered email to assign your Yard Map ID."
          />
        </div>
      </div>
    );
  }

  const cameraTransform = `translate(${pan.x}, ${pan.y}) scale(${effScale})`;

  const detailData = containerDetailQuery.data;
  const latestEirNo = detailData?.gateTxs.find((tx) => Boolean(tx.eir_no))?.eir_no as string | undefined;

  return (
    <div
      className={
        isFullscreen
          ? 'fixed inset-0 z-50 flex h-screen w-screen flex-col overflow-hidden bg-[#F1EFEA]'
          : 'flex h-[calc(100vh-56px)] w-full flex-col overflow-hidden bg-[#F1EFEA]'
      }
    >
      {/* Compact single-row Remix AI Studio toolbar */}
      <div className="z-30 flex shrink-0 flex-wrap items-center gap-2 border-b border-[#E3E5E9] bg-white px-3 py-2 dark:border-slate-800 dark:bg-slate-900">
        {/* Title + live summary pill */}
        <div className="flex min-w-0 items-center gap-2 pr-1">
          <h1 className="whitespace-nowrap text-sm font-bold text-[#0A1628] dark:text-white">
            Yard Map
          </h1>
          <span className="hidden whitespace-nowrap rounded-full border border-[#E3E5E9] bg-slate-50 px-2.5 py-0.5 font-mono-code text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 md:inline-flex">
            {stats.boxes}/{stats.cap} boxes · {stats.teu} TEU · {stats.fillPct}%
          </span>
        </div>

        {/* Locator search */}
        <div className="relative min-w-[180px] flex-1 max-w-[300px]">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            value={searchText}
            onFocus={() => setSearchOpen(true)}
            onChange={(e) => {
              setSearchText(e.target.value);
              setSearchOpen(true);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && locatorResults[0]) {
                e.preventDefault();
                selectLocatorItem(locatorResults[0]);
              }
            }}
            placeholder="Locate container, slot, block…"
            className="h-8 w-full rounded-lg border border-[#E3E5E9] bg-[#F9F7F3] pl-8 pr-7 text-xs outline-none focus:border-[#E88B2A] dark:border-slate-700 dark:bg-slate-800"
          />
          {searchText && (
            <button
              type="button"
              onClick={() => {
                setSearchText('');
                setHighlightedSlotCodes(new Set());
                setSearchOpen(false);
              }}
              aria-label="Clear locator"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          {searchOpen && locatorResults.length > 0 && (
            <div className="absolute left-0 right-0 top-full z-50 mt-1 max-h-72 overflow-y-auto rounded-xl border border-[#E3E5E9] bg-white py-1 shadow-xl dark:border-slate-700 dark:bg-slate-900">
              {locatorResults.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    selectLocatorItem(item);
                  }}
                  className="flex w-full items-center justify-between gap-2 px-3 py-1.5 text-left text-xs hover:bg-amber-50 dark:hover:bg-slate-800"
                >
                  <div className="min-w-0">
                    <div className="truncate font-mono-code font-semibold text-[#0A1628] dark:text-white">
                      {item.label}
                    </div>
                    <div className="truncate text-[10.5px] text-slate-500">{item.sublabel}</div>
                  </div>
                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          {/* Colour by */}
          <select
            value={colorBy}
            onChange={(e) => setColorBy(e.target.value as ColorByMode)}
            title="Colour containers by attribute"
            className="h-8 shrink-0 rounded-lg border border-[#E3E5E9] bg-white px-2 text-xs font-medium dark:border-slate-700 dark:bg-slate-800"
          >
            <option value="Status">Colour: Status</option>
            <option value="Line">Colour: Line</option>
            <option value="Grade">Colour: Grade</option>
            <option value="Dwell">Colour: Dwell</option>
            <option value="SizeType">Colour: Size/Type</option>
            <option value="StackHeight">Colour: Stack height</option>
            <option value="Photos">Colour: Photos</option>
          </select>

          {/* Filters popover */}
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => {
                setFiltersOpen((v) => !v);
                setLayersOpen(false);
              }}
              title="Filter visible stacks on map"
              className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium ${
                activeFilterCount > 0
                  ? 'border-[#E88B2A] bg-amber-50 text-[#B5630F]'
                  : 'border-[#E3E5E9] bg-white dark:border-slate-700 dark:bg-slate-800'
              }`}
            >
              <Filter className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Filters</span>
              {activeFilterCount > 0 && (
                <span className="rounded-full bg-[#E88B2A] px-1.5 text-[10px] font-bold text-[#0A1628]">
                  {activeFilterCount}
                </span>
              )}
            </button>
            {filtersOpen && (
              <div className="absolute right-0 top-full z-50 mt-1 w-64 space-y-2.5 rounded-xl border border-[#E3E5E9] bg-white p-3 text-xs shadow-xl dark:border-slate-700 dark:bg-slate-900">
                <div className="flex items-center justify-between font-semibold">
                  <span>Filters</span>
                  <button
                    type="button"
                    onClick={() => {
                      setFilterBlock('');
                      setFilterLine('');
                      setFilterStatus('');
                      setFilterType('');
                      setFilterPhotosPending(false);
                    }}
                    className="text-[11px] text-[#E88B2A] hover:underline"
                  >
                    Clear filters
                  </button>
                </div>
                <select
                  value={filterBlock}
                  onChange={(e) => setFilterBlock(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="">All {blocks.length} blocks</option>
                  {blocks.map((b) => (
                    <option key={b.id} value={b.code}>
                      Block {b.code} ({b.size_ft} ft)
                    </option>
                  ))}
                </select>
                <select
                  value={filterLine}
                  onChange={(e) => setFilterLine(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="">All shipping lines</option>
                  {lineOptions.map((ln) => (
                    <option key={ln} value={ln}>
                      {ln}
                    </option>
                  ))}
                </select>
                <select
                  value={filterStatus}
                  onChange={(e) => setFilterStatus(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="">All statuses</option>
                  {[
                    'Available',
                    'Allocated',
                    'In stack',
                    'Awaiting survey',
                    'Awaiting wash',
                    'Awaiting estimate',
                    'Under repair',
                    'On hold',
                    'Awaiting PTI',
                  ].map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
                <select
                  value={filterType}
                  onChange={(e) => setFilterType(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 dark:border-slate-700 dark:bg-slate-800"
                >
                  <option value="">All sizes/types</option>
                  {['20', '40', '20GP', '40GP', '40HC', 'RF', 'OT', 'FR'].map((tp) => (
                    <option key={tp} value={tp}>
                      {tp}
                    </option>
                  ))}
                </select>
                <label className="flex cursor-pointer items-center gap-2 pt-0.5">
                  <input
                    type="checkbox"
                    checked={filterPhotosPending}
                    onChange={(e) => setFilterPhotosPending(e.target.checked)}
                    className="accent-[#E88B2A]"
                  />
                  <span>Photos pending only ({pendingPhotoVisitIds.size})</span>
                </label>
              </div>
            )}
          </div>

          {/* Layers popover */}
          <div className="relative shrink-0">
            <button
              type="button"
              onClick={() => {
                setLayersOpen((v) => !v);
                setFiltersOpen(false);
              }}
              title="Toggle map layers & gate orientation"
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#E3E5E9] bg-white px-2.5 text-xs font-medium dark:border-slate-700 dark:bg-slate-800"
            >
              <Layers className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Layers</span>
            </button>
            {layersOpen && (
              <div className="absolute right-0 top-full z-50 mt-1 w-64 space-y-2 rounded-xl border border-[#E3E5E9] bg-white p-3 text-xs shadow-xl dark:border-slate-700 dark:bg-slate-900">
                <div className="mb-1 font-semibold text-slate-900 dark:text-white">Map layers</div>
                {(
                  [
                    ['blockBadges', 'Block badges'],
                    ['roadNames', 'Road names'],
                    ['oneWayArrows', 'One-way arrows'],
                    ['truckRoute', 'Truck route (2 px line)'],
                    ['dimensions', 'Dimensions (overall + widths)'],
                    ['cameras', 'Cameras (FOV cones)'],
                    ['lightsFire', 'Light masts & fire points'],
                    ['slotIds', 'Slot IDs below 200%'],
                  ] as [keyof MapLayerFlags, string][]
                ).map(([key, label]) => (
                  <label key={key} className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={layers[key]}
                      onChange={(e) => setLayers((prev) => ({ ...prev, [key]: e.target.checked }))}
                      className="accent-[#E88B2A]"
                    />
                    <span>{label}</span>
                  </label>
                ))}
                <div className="mt-2 border-t border-[#E3E5E9] pt-2 dark:border-slate-700">
                  <div className="mb-1.5 text-[11px] font-semibold text-slate-500">Orientation</div>
                  <button
                    type="button"
                    onClick={() => {
                      const next = !flipped;
                      setFlipped(next);
                      fitView(true, next);
                    }}
                    className="inline-flex w-full items-center justify-between rounded-lg border border-[#E3E5E9] bg-slate-50 px-2.5 py-1.5 text-xs font-medium hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800"
                  >
                    <span>{flipped ? 'Gate on left' : 'Gate on right'}</span>
                    <span className="font-semibold text-[#E88B2A]">Flip</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Measure */}
          <button
            type="button"
            onClick={() => {
              setMeasureMode((v) => !v);
              setMeasurePoints([]);
              setMeasureCursor(null);
            }}
            title="Measure distance in metres (click 2 points, Esc clears)"
            className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border px-2 text-xs font-medium ${
              measureMode
                ? 'border-[#0A1628] bg-[#E88B2A] text-[#0A1628]'
                : 'border-[#E3E5E9] bg-white dark:border-slate-700 dark:bg-slate-800'
            }`}
          >
            <Ruler className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Measure</span>
          </button>

          {/* Plan info */}
          <button
            type="button"
            onClick={() => {
              const next = !planInfoOpen;
              setPlanInfoOpen(next);
              if (next) {
                setSelectedSlotCode(null);
                setSelectedAreaCode(null);
              }
            }}
            title="Open Plan info panel (Capacity, Block schedule, Cameras)"
            className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border px-2 text-xs font-medium ${
              planInfoOpen
                ? 'border-[#0A1628] bg-[#0A1628] text-white'
                : 'border-[#E3E5E9] bg-white dark:border-slate-700 dark:bg-slate-800'
            }`}
          >
            <Info className="h-3.5 w-3.5" />
            <span className="hidden xl:inline">Plan info</span>
          </button>

          {/* Zoom controls */}
          <div className="flex shrink-0 items-center gap-1 border-l border-[#E3E5E9] pl-1.5 dark:border-slate-700">
            <button
              type="button"
              disabled={zoomPct <= 100}
              onClick={() => {
                const nextPct = nextDiscreteZoomStep(zoomPct, 'out');
                const res = zoomLandscapeAtPoint({
                  panX: pan.x,
                  panY: pan.y,
                  currentZoom: zoom,
                  nextZoom: nextPct / 100,
                  fitScale,
                  pivotX: (vpSize.width - rightOverlayW) / 2,
                  pivotY: vpSize.height / 2,
                  viewportW: vpSize.width,
                  viewportH: vpSize.height,
                  flipped,
                  plotW,
                  plotL,
                });
                setFlyMs(180);
                setZoom(res.zoom);
                setPan({ x: res.panX, y: res.panY });
              }}
              aria-label="Zoom out"
              className="rounded-lg border border-[#E3E5E9] p-1.5 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <select
              value={ZOOM_DROPDOWN_STEPS.reduce((a, b) =>
                Math.abs(b - zoomPct) < Math.abs(a - zoomPct) ? b : a
              )}
              onChange={(e) => {
                const z = Number(e.target.value) / 100;
                if (z <= 1) fitView(true);
                else {
                  const res = zoomLandscapeAtPoint({
                    panX: pan.x,
                    panY: pan.y,
                    currentZoom: zoom,
                    nextZoom: z,
                    fitScale,
                    pivotX: (vpSize.width - rightOverlayW) / 2,
                    pivotY: vpSize.height / 2,
                    viewportW: vpSize.width,
                    viewportH: vpSize.height,
                    flipped,
                    plotW,
                    plotL,
                  });
                  setFlyMs(220);
                  setZoom(res.zoom);
                  setPan({ x: res.panX, y: res.panY });
                }
              }}
              title="Zoom percentage"
              className="h-8 rounded-lg border border-[#E3E5E9] bg-white px-1.5 font-mono-code text-[11px] font-semibold dark:border-slate-700 dark:bg-slate-800"
            >
              {ZOOM_DROPDOWN_STEPS.map((z) => (
                <option key={z} value={z}>
                  {z === 100 ? 'Fit' : `${z}%`}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={zoomPct >= 800}
              onClick={() => {
                const nextPct = nextDiscreteZoomStep(zoomPct, 'in');
                const res = zoomLandscapeAtPoint({
                  panX: pan.x,
                  panY: pan.y,
                  currentZoom: zoom,
                  nextZoom: nextPct / 100,
                  fitScale,
                  pivotX: (vpSize.width - rightOverlayW) / 2,
                  pivotY: vpSize.height / 2,
                  viewportW: vpSize.width,
                  viewportH: vpSize.height,
                  flipped,
                  plotW,
                  plotL,
                });
                setFlyMs(180);
                setZoom(res.zoom);
                setPan({ x: res.panX, y: res.panY });
              }}
              aria-label="Zoom in"
              className="rounded-lg border border-[#E3E5E9] p-1.5 hover:bg-slate-50 disabled:opacity-40 dark:border-slate-700 dark:hover:bg-slate-800"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => fitView(true)}
              title="Fit entire yard (0)"
              className="rounded-lg border border-[#E3E5E9] p-1.5 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setIsFullscreen((v) => !v)}
              title={isFullscreen ? 'Exit expanded view' : 'Expand map'}
              className="rounded-lg border border-[#E3E5E9] p-1.5 hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800"
            >
              {isFullscreen ? <Shrink className="h-3.5 w-3.5" /> : <Expand className="h-3.5 w-3.5" />}
            </button>
          </div>
        </div>
      </div>

      {/* Main interactive canvas */}
      <div
        ref={viewportRef}
        onWheel={handleWheel}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        className={`relative flex-1 overflow-hidden bg-[#F1EFEA] select-none ${
          measureMode ? 'cursor-crosshair' : isPanning ? 'cursor-grabbing' : 'cursor-grab'
        }`}
      >
        {hasMetreCoords ? (
          <svg
            className="block h-full w-full"
            role="img"
            aria-label={`Interactive yard map for ${layout.name}`}
          >
            <g
              transform={cameraTransform}
              style={{
                transition: flyMs > 0 ? `transform ${flyMs}ms cubic-bezier(0.22, 1, 0.36, 1)` : 'none',
              }}
            >
              <YardLayoutSvg
                layout={layout}
                blocks={blocks}
                features={features}
                areas={areas}
                slots={slots}
                stockByVisitId={stockByVisitId}
                overdueVisitIds={overdueVisitIds}
                colorBy={colorBy}
                layers={layers}
                flipped={flipped}
                effScale={effScale}
                zoomPct={zoomPct}
                selectedSlotCode={selectedSlotCode}
                selectedAreaCode={selectedAreaCode}
                selectedBlockCode={selectedBlockCode}
                highlightedSlotCodes={highlightedSlotCodes}
                matchingSlotCodes={matchingSlotCodes}
                echRoute={echRoute}
                measurePoints={measurePoints}
                measureCursor={measureCursor}
                onSelectSlot={(s) => {
                  if (measureMode || dragRef.current.moved) return;
                  setSelectedSlotCode(s.code);
                  setSelectedAreaCode(null);
                  setSelectedBlockCode(null);
                  setPlanInfoOpen(false);
                  setPanelTab('Stack');
                  setShowRoute(false);
                  setShiftVisitId(null);
                  setActionMsg(null);
                }}
                onSelectArea={(a) => {
                  if (measureMode || dragRef.current.moved) return;
                  setSelectedAreaCode(a.code);
                  setSelectedSlotCode(null);
                  setSelectedBlockCode(null);
                  setPlanInfoOpen(false);
                  setPanelTab('Stack');
                  setShowRoute(false);
                  setActionMsg(null);
                }}
                onSelectBlock={(code) => {
                  if (measureMode || dragRef.current.moved) return;
                  focusBlock(code);
                }}
                onHoverTip={setHoverTip}
              />
            </g>
          </svg>
        ) : (
          <div className="h-full w-full p-4">
            <YardLayoutSvg
              layout={layout}
              blocks={blocks}
              features={features}
              areas={areas}
              slots={slots}
              stockByVisitId={stockByVisitId}
              overdueVisitIds={overdueVisitIds}
              colorBy={colorBy}
              layers={layers}
              standaloneSvg
              onSelectSlot={(s) => {
                setSelectedSlotCode(s.code);
                setSelectedAreaCode(null);
                setPlanInfoOpen(false);
                setPanelTab('Stack');
              }}
              onHoverTip={setHoverTip}
            />
          </div>
        )}

        {/* Top-right compass chip */}
        {!planInfoOpen && !selectedSlotCode && !selectedAreaCode && hasMetreCoords && (
          <div
            className="pointer-events-none absolute right-2.5 top-2.5 z-20 inline-flex h-5 items-center gap-1 rounded border border-[#E3E5E9] bg-white/95 px-2 text-[11px] font-bold text-[#0A1628] shadow-xs dark:border-slate-700 dark:bg-slate-900/95 dark:text-white"
            title={flipped ? 'North is to the right (Gate on left)' : 'North is to the left (Gate on right)'}
          >
            <span>{flipped ? 'N →' : 'N ←'}</span>
          </div>
        )}

        {/* Bottom-left HUD: Measure banner / Hover tooltip / Legend + scale bar */}
        <div className="pointer-events-none absolute bottom-2.5 left-2.5 z-20 flex max-w-[440px] flex-col gap-1.5">
          {measureMode && (
            <div className="pointer-events-auto flex items-center gap-2 rounded-lg bg-[#0A1628] px-2.5 py-1.5 text-[11px] font-medium text-white shadow-lg">
              <span>
                Measure active · Click 2 points ({measurePoints.length}/2).
                {measurePoints.length >= 2 && (
                  <strong className="ml-1 font-mono-code text-[#E88B2A]">
                    {Math.hypot(
                      measurePoints[1]![0] - measurePoints[0]![0],
                      measurePoints[1]![1] - measurePoints[0]![1]
                    ).toFixed(2)}{' '}
                    m
                  </strong>
                )}
              </span>
              <button
                type="button"
                onClick={() => {
                  setMeasurePoints([]);
                  setMeasureCursor(null);
                }}
                className="rounded bg-white/15 px-1.5 py-0.5 text-[10px] font-semibold hover:bg-white/25"
              >
                Clear
              </button>
            </div>
          )}

          {hoverTip && (
            <div className="rounded-lg border border-[#E3E5E9] bg-white/95 px-2.5 py-1 font-mono-code text-[11px] text-slate-800 shadow-sm dark:border-slate-700 dark:bg-slate-900/95 dark:text-slate-100">
              {hoverTip}
            </div>
          )}

          <div className="pointer-events-auto inline-flex items-center gap-2">
            <button
              type="button"
              onClick={() => setLegendExpanded((v) => !v)}
              title="Show or hide colour legend"
              className="whitespace-nowrap rounded-lg border border-[#E3E5E9] bg-white/95 px-2.5 py-1 text-[11px] font-semibold text-slate-700 shadow-xs hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900/95 dark:text-slate-200"
            >
              {legendExpanded ? 'Legend ▾' : 'Legend ▸'} ·{' '}
              <span className="font-mono-code text-slate-500">{zoomPct}%</span>
            </button>

            {hasMetreCoords && (
              <div className="hidden items-center rounded-lg border border-[#E3E5E9] bg-white/95 px-2 py-1 shadow-xs dark:border-slate-700 dark:bg-slate-900/95 sm:flex">
                <div className="flex flex-col">
                  <div
                    className="flex h-1.5 items-end border-b border-slate-700 dark:border-slate-300"
                    style={{ width: `${scaleBarPx}px` }}
                  >
                    <div className="h-full flex-1 border-l border-slate-700 dark:border-slate-300" />
                    <div className="h-full flex-1 border-l border-r border-slate-700 dark:border-slate-300" />
                  </div>
                  <div
                    className="mt-0.5 flex justify-between font-mono-code text-[9.5px] leading-none text-slate-600 dark:text-slate-300"
                    style={{ width: `${scaleBarPx}px` }}
                  >
                    <span>0</span>
                    <span>{scaleBarMetres / 2}</span>
                    <span>{scaleBarMetres} m</span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {legendExpanded && (
            <div className="pointer-events-auto flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-[#E3E5E9] bg-white/95 px-2.5 py-1.5 text-[11px] text-slate-700 shadow-sm dark:border-slate-700 dark:bg-slate-900/95 dark:text-slate-200">
              {legendItems.map((it) => (
                <span key={it.label} className="inline-flex items-center gap-1">
                  <span
                    className="h-2.5 w-2.5 rounded-xs"
                    style={{ backgroundColor: it.color }}
                  />
                  {it.label}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Bottom-right Landscape Minimap (shown when zoomPct > 150) */}
        {!planInfoOpen && !selectedSlotCode && !selectedAreaCode && hasMetreCoords && zoomPct > 150 && (
          <div
            className="absolute bottom-2.5 right-2.5 z-20 h-[100px] w-[160px] cursor-pointer overflow-hidden rounded-lg border border-[#CBD5E1] bg-[#F1EFEA]/95 shadow-md"
            title="Minimap — click to pan"
            onClick={handleMinimapClick}
          >
            <svg
              className="block h-full w-full"
              viewBox={`${minimapBounds.minX} ${minimapBounds.minY} ${minimapBounds.w} ${minimapBounds.h}`}
              preserveAspectRatio="xMidYMid meet"
            >
              <YardLayoutSvg
                layout={layout}
                blocks={blocks}
                features={features}
                areas={areas}
                slots={slots}
                colorBy={colorBy}
                layers={{
                  ...DEFAULT_MAP_LAYERS,
                  blockBadges: false,
                  roadNames: false,
                  oneWayArrows: false,
                }}
                flipped={flipped}
                effScale={1.2}
                zoomPct={100}
                mini
              />
              <rect
                x={minimapViewport.x}
                y={minimapViewport.y}
                width={minimapViewport.w}
                height={minimapViewport.h}
                fill="rgba(232,139,42,0.18)"
                stroke="#E88B2A"
                strokeWidth={2}
                pointerEvents="none"
              />
            </svg>
          </div>
        )}

        {/* Right-hand Plan Info Panel */}
        {planInfoOpen && (
          <PlanInfoPanel
            layout={layout}
            blocks={blocks}
            features={features}
            areas={areas}
            slots={slots}
            onClose={() => setPlanInfoOpen(false)}
            onFocusBlock={(code) => {
              setPlanInfoOpen(false);
              focusBlock(code);
            }}
          />
        )}

        {/* Right-hand 360px Stack · Details · History Drawer */}
        {(selectedSlot || selectedArea) && !planInfoOpen && (
          <aside className="absolute bottom-0 right-0 top-0 z-40 flex w-[360px] max-w-[92vw] flex-col overflow-hidden border-l border-[#E3E5E9] bg-white shadow-xl dark:border-slate-800 dark:bg-slate-900">
            <div className="flex shrink-0 items-start justify-between gap-2 border-b border-[#E3E5E9] px-4 py-3 dark:border-slate-800">
              <div className="min-w-0">
                <div className="flex items-center gap-2 font-mono-code text-base font-bold text-[#0A1628] dark:text-white">
                  <span>{selectedArea ? `MNR · ${selectedArea.code}` : selectedSlot?.code}</span>
                  <span className="font-sans text-[11px] font-medium text-slate-500">
                    {selectedArea
                      ? `${resolveAreaSizeFt(selectedArea, mnrSpotsObj)} ft repair`
                      : `${selectedSlot?.size_ft} ft · ${selectedSlot?.height}/${selectedSlot?.max_tiers}`}
                  </span>
                </div>
                <div className="mt-0.5 truncate text-[11px] text-slate-500">
                  {selectedArea
                    ? selectedArea.name
                    : selectedSlot
                      ? `Block ${selectedSlot.block_code} · Bay ${String(selectedSlot.bay_no).padStart(2, '0')} · Row ${String(selectedSlot.row_no).padStart(2, '0')}`
                      : ''}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedSlotCode(null);
                  setSelectedAreaCode(null);
                  setShowRoute(false);
                }}
                aria-label="Close slot drawer"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Route bar */}
            {hasMetreCoords && (
              <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[#E3E5E9] bg-slate-50 px-4 py-2 text-xs dark:border-slate-800 dark:bg-slate-800/60">
                <button
                  type="button"
                  onClick={() => setShowRoute((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-medium ${
                    showRoute
                      ? 'border-[#0A1628] bg-[#E88B2A] text-[#0A1628]'
                      : 'border-slate-300 bg-white dark:border-slate-700 dark:bg-slate-900'
                  }`}
                >
                  <Navigation className="h-3.5 w-3.5" />
                  <span>{showRoute ? 'Hide route' : 'Show route from ECH-01'}</span>
                </button>
                {echRoute && (
                  <span className="font-mono-code text-[11px] text-slate-600 dark:text-slate-300">
                    {echRoute.distanceMetres} m · ~{echRoute.etaMinutes} min
                  </span>
                )}
              </div>
            )}

            {/* Tabs */}
            <div className="flex shrink-0 gap-4 border-b border-[#E3E5E9] px-4 pt-2 text-xs font-semibold dark:border-slate-800">
              {(['Stack', 'Details', 'History'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setPanelTab(t)}
                  className={`border-b-2 pb-2 transition-colors ${
                    panelTab === t
                      ? 'border-[#E88B2A] text-[#0A1628] dark:text-white'
                      : 'border-transparent text-slate-500 hover:text-slate-700'
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>

            <div className="flex-1 space-y-3 overflow-y-auto p-4 text-xs">
              {selectedSlot?.blocked_reason && (
                <div className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-red-700">
                  <strong>Blocked:</strong> {selectedSlot.blocked_reason}
                </div>
              )}

              {actionMsg && (
                <div
                  className={`rounded-lg border p-2.5 text-[11px] font-medium ${
                    actionMsg.kind === 'ok'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-red-200 bg-red-50 text-red-700'
                  }`}
                >
                  {actionMsg.text}
                </div>
              )}

              {panelTab === 'Stack' && selectedArea && (
                <div className="space-y-2 rounded-xl border border-dashed border-red-300 bg-red-50/40 p-4 text-center text-slate-600">
                  <div className="font-semibold text-red-900">M&amp;R Repair Spot {selectedArea.code}</div>
                  <p className="text-[11px]">
                    Dedicated {resolveAreaSizeFt(selectedArea, mnrSpotsObj)} ft maintenance &amp; repair bay. Not counted in storage TEU capacity.
                  </p>
                </div>
              )}

              {panelTab === 'Stack' && selectedSlot && (
                <>
                  {selectedSlot.tiers.length === 0 ? (
                    <div className="space-y-1.5 rounded-xl border border-dashed border-slate-300 p-6 text-center text-slate-500 dark:border-slate-700">
                      <div className="font-semibold text-slate-700 dark:text-slate-200">
                        Empty ground slot
                      </div>
                      <p className="text-[11px]">
                        Ready for placement (up to {selectedSlot.max_tiers} tier(s)).
                      </p>
                    </div>
                  ) : (
                    selectedSlot.tiers
                      .slice()
                      .reverse()
                      .map((box, idx) => {
                        const onTop = idx;
                        const stock = stockByVisitId.get(box.visit_id);
                        const ps = getPhotoStateLabel(box.photo_status, overdueVisitIds.has(box.visit_id));
                        return (
                          <div
                            key={box.visit_id}
                            className="space-y-2 rounded-xl border border-[#E3E5E9] bg-slate-50/70 p-3 dark:border-slate-700 dark:bg-slate-800/50"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div>
                                <div className="flex items-center gap-2">
                                  <span className="font-mono-code text-sm font-bold text-[#0A1628] dark:text-white">
                                    {box.container_no}
                                  </span>
                                  <span className="rounded bg-slate-200 px-1.5 py-0.5 font-mono-code text-[11px] text-slate-700 dark:bg-slate-700 dark:text-slate-200">
                                    T{box.tier}
                                  </span>
                                </div>
                                <div className="mt-0.5 text-[11px] text-slate-500">
                                  {box.line ?? stock?.owner_name ?? '—'}
                                  {stock?.iso_code ? ` · ${stock.iso_code}` : ''}
                                  {stock ? ` · Dwell ${stock.dwell_days_ist}d` : ''}
                                </div>
                              </div>
                              <StatusChip status={box.status} />
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              <GradeChip grade={box.grade} />
                              <span
                                className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${
                                  onTop === 0
                                    ? 'border-emerald-200 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300'
                                    : 'border-amber-200 bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-200'
                                }`}
                              >
                                {onTop === 0 ? 'Free to pick' : `${onTop} on top`}
                              </span>
                              {ps === 'Overdue' ? (
                                <span className="rounded border border-red-200 bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-700">
                                  Photos overdue
                                </span>
                              ) : ps === 'Pending' ? (
                                <span className="rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                                  Photos pending
                                </span>
                              ) : (
                                <span className="rounded border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300">
                                  {ps === 'Added later' ? 'Photos added later' : 'Photos done'}
                                </span>
                              )}
                            </div>

                            <div className="flex flex-wrap gap-1.5 pt-1">
                              <Link
                                href={`/containers/${encodeURIComponent(box.container_no)}`}
                                className="inline-flex items-center gap-1 rounded-lg bg-[#0A1628] px-2.5 py-1 text-[11px] font-semibold text-white"
                              >
                                <ExternalLink className="h-3 w-3" /> Open record
                              </Link>
                              {box.status !== 'On hold' && (
                                <Link
                                  href={`/release-orders?tab=letters&new=1&containers=${encodeURIComponent(box.container_no)}`}
                                  className="inline-flex items-center gap-1 rounded-lg border border-[#E88B2A]/60 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-[#0A1628] hover:bg-amber-100"
                                >
                                  Add to release letter
                                </Link>
                              )}
                              {onTop === 0 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setShiftVisitId(box.visit_id);
                                    setShiftBoxNo(box.container_no);
                                    setShiftDestSlotId(compatibleShiftDestinations[0]?.slot_id ?? '');
                                  }}
                                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold dark:border-slate-600 dark:bg-slate-900"
                                >
                                  <ArrowLeftRight className="h-3 w-3" /> Quick shift
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })
                  )}

                  {/* Inline Quick Shift form (submits yard.move with to_slot_id UUID) */}
                  {shiftVisitId && shiftBoxNo && (
                    <div className="space-y-2 rounded-xl border border-[#E88B2A]/60 bg-amber-50/70 p-3 dark:bg-amber-950/30">
                      <div className="flex items-center justify-between text-xs font-semibold">
                        <span>Shift {shiftBoxNo}</span>
                        <button
                          type="button"
                          onClick={() => {
                            setShiftVisitId(null);
                            setShiftBoxNo(null);
                          }}
                          className="text-slate-500"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </div>
                      <select
                        value={shiftDestSlotId}
                        onChange={(e) => setShiftDestSlotId(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 font-mono-code text-[11px] dark:border-slate-700 dark:bg-slate-900"
                      >
                        {compatibleShiftDestinations.length === 0 ? (
                          <option value="">No compatible free slots</option>
                        ) : (
                          compatibleShiftDestinations.map((d) => (
                            <option key={d.slot_id} value={d.slot_id}>
                              {d.code}-{d.height + 1} ({d.size_ft}&apos; · Block {d.block_code})
                            </option>
                          ))
                        )}
                      </select>
                      <button
                        type="button"
                        disabled={!shiftDestSlotId || actionBusy}
                        onClick={() => void handleConfirmShift(shiftVisitId, shiftBoxNo)}
                        className="w-full rounded-lg bg-[#E88B2A] py-1.5 text-xs font-semibold text-[#0A1628] disabled:opacity-50"
                      >
                        {actionBusy ? 'Saving…' : 'Confirm Shift'}
                      </button>
                    </div>
                  )}

                  {/* Block / Unblock slot controls */}
                  <div className="space-y-2 border-t border-slate-100 pt-3 dark:border-slate-800">
                    {!selectedSlot.blocked_reason && (
                      <input
                        value={blockReason}
                        onChange={(e) => setBlockReason(e.target.value)}
                        placeholder="Block reason (e.g. Surface repair)"
                        className="h-9 w-full rounded-lg border border-[#E2DBD0] px-2.5 text-xs outline-none focus:border-[#0A1628] dark:border-slate-700 dark:bg-slate-800"
                      />
                    )}
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() => void handleToggleBlock(selectedSlot)}
                      className={`inline-flex h-9 w-full items-center justify-center gap-1.5 rounded-lg text-xs font-semibold disabled:opacity-50 ${
                        selectedSlot.blocked_reason
                          ? 'border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                          : 'border border-red-200 bg-red-50 text-red-700 hover:bg-red-100'
                      }`}
                    >
                      {selectedSlot.blocked_reason ? (
                        <>
                          <CheckCircle2 className="h-3.5 w-3.5" /> Unblock slot
                        </>
                      ) : (
                        <>
                          <Ban className="h-3.5 w-3.5" /> Block slot
                        </>
                      )}
                    </button>
                  </div>
                </>
              )}

              {panelTab === 'Details' && primaryTierBox && (
                <div className="space-y-2.5">
                  {containerDetailQuery.isLoading ? (
                    <div className="p-4 text-center text-slate-400">Loading container details…</div>
                  ) : (
                    <>
                      <div className="space-y-1.5 rounded-xl border border-[#E3E5E9] p-3 dark:border-slate-700">
                        {[
                          ['Container', primaryTierBox.container_no],
                          [
                            'ISO / Type',
                            String(detailData?.container.iso_code ?? stockByVisitId.get(primaryTierBox.visit_id)?.iso_code ?? '—'),
                          ],
                          ['Shipping Line', primaryTierBox.line ?? stockByVisitId.get(primaryTierBox.visit_id)?.owner_name ?? '—'],
                          ['Grade / Status', `${primaryTierBox.grade ?? '—'} · ${primaryTierBox.status}`],
                          ['Photo Status', primaryTierBox.photo_status ?? 'complete'],
                          [
                            'Gate-In (IST)',
                            detailData?.currentVisit?.in_at
                              ? formatIstDateTime(detailData.currentVisit.in_at as string)
                              : '—',
                          ],
                          [
                            'Dwell (IST)',
                            stockByVisitId.has(primaryTierBox.visit_id)
                              ? `${stockByVisitId.get(primaryTierBox.visit_id)!.dwell_days_ist} days`
                              : '—',
                          ],
                          ['Truck', String(detailData?.currentVisit?.in_truck ?? '—')],
                          ['Driver', String(detailData?.currentVisit?.in_driver ?? '—')],
                          ['EIR No', latestEirNo ?? '—'],
                        ].map(([k, v]) => (
                          <div key={k} className="flex justify-between gap-2 text-[11px]">
                            <span className="text-slate-500">{k}</span>
                            <span className="truncate text-right font-mono-code font-medium text-slate-900 dark:text-white">
                              {v}
                            </span>
                          </div>
                        ))}
                      </div>
                      <div className="flex gap-2">
                        {latestEirNo && (
                          <a
                            href={`/api/docs/eir/${encodeURIComponent(latestEirNo)}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white py-1.5 text-[11px] font-semibold dark:border-slate-700 dark:bg-slate-800"
                          >
                            <Printer className="h-3.5 w-3.5" /> Print EIR
                          </a>
                        )}
                        <Link
                          href={`/containers/${encodeURIComponent(primaryTierBox.container_no)}`}
                          className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-[#0A1628] py-1.5 text-[11px] font-semibold text-white"
                        >
                          <FileText className="h-3.5 w-3.5" /> Full Record
                        </Link>
                      </div>
                    </>
                  )}
                </div>
              )}

              {panelTab === 'History' && primaryTierBox && (
                <div className="space-y-2">
                  {containerDetailQuery.isLoading ? (
                    <div className="p-4 text-center text-slate-400">Loading history…</div>
                  ) : (
                    <>
                      {(detailData?.gateTxs ?? []).map((tx) => (
                        <div
                          key={String(tx.id)}
                          className="rounded-lg border border-[#E3E5E9] bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-slate-800/40"
                        >
                          <div className="flex justify-between gap-2 text-[11px] font-semibold">
                            <span className="capitalize">Gate {String(tx.direction)}</span>
                            <span className="font-mono-code text-slate-400">
                              {formatIstDateTime(String(tx.occurred_at))}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                            Truck {String(tx.truck_no ?? '—')} · EIR {String(tx.eir_no ?? '—')}
                          </div>
                        </div>
                      ))}
                      {(detailData?.placements ?? []).map((pl) => (
                        <div
                          key={String(pl.id)}
                          className="rounded-lg border border-[#E3E5E9] bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-slate-800/40"
                        >
                          <div className="flex justify-between gap-2 text-[11px] font-semibold">
                            <span>Placed at {(pl.slot as { code?: string } | null)?.code ?? '—'}-{String(pl.tier)}</span>
                            <span className="font-mono-code text-slate-400">
                              {formatIstDateTime(String(pl.placed_at))}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            {pl.removed_at ? `Moved out ${formatIstDateTime(String(pl.removed_at))}` : 'Current slot'}
                          </div>
                        </div>
                      ))}
                      {(detailData?.surveys ?? []).map((sv) => (
                        <div
                          key={String(sv.id)}
                          className="rounded-lg border border-[#E3E5E9] bg-slate-50 p-2.5 dark:border-slate-800 dark:bg-slate-800/40"
                        >
                          <div className="flex justify-between gap-2 text-[11px] font-semibold">
                            <span className="capitalize">Survey ({String(sv.mode)})</span>
                            <span className="font-mono-code text-slate-400">
                              {formatIstDateTime(String(sv.occurred_at))}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                            Grade {String(sv.grade)} · {String(sv.condition)}
                          </div>
                        </div>
                      ))}
                      {!detailData?.gateTxs?.length &&
                        !detailData?.placements?.length &&
                        !detailData?.surveys?.length && (
                          <div className="p-4 text-center text-slate-400">
                            No timeline entries found for this visit.
                          </div>
                        )}
                    </>
                  )}
                </div>
              )}

              {panelTab !== 'Stack' && !primaryTierBox && (
                <div className="p-6 text-center text-slate-400">
                  Select an occupied slot to view details or history.
                </div>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}

export default function YardMapPage() {
  return (
    <Suspense fallback={<PageSkeleton title="Yard Map" />}>
      <YardMapContent />
    </Suspense>
  );
}
