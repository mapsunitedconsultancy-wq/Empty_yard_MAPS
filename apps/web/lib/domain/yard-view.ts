// Pure landscape coordinate math, camera pan/zoom, label collision helpers,
// and data-driven ECH routing for MAPS Empty Yard Pro.
// Zero React, zero Supabase, zero hardcoded depot layouts.

export const DEFAULT_PLOT_W = 90;
export const DEFAULT_PLOT_L = 124;

export const OUTSIDE_MARGIN = 1.5;
export const GATE_STUB_LEN = 4.0;

export const ZOOM_STEPS = [100, 125, 150, 200, 300, 400, 600, 800] as const;
export const ZOOM_DROPDOWN_STEPS = [100, 150, 200, 300, 400, 800] as const;

export interface ViewPoint {
  X: number;
  Y: number;
}

export interface WorldPoint {
  x: number;
  y: number;
}

export interface ViewRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ViewBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  w: number;
  h: number;
}

export interface ScreenBox {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface RoadRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  name?: string;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Convert world plot coords (x: 0..plotW W->E, y: 0..plotL N->S)
 * directly to landscape view coords (X: 0..plotL, Y: 0..plotW).
 * - Default (flipped = false, Gate on right): 90 deg anticlockwise.
 *   North (y=0) -> Left (X=0), Gate (y=plotL) -> Right (X=plotL).
 * - Flipped (flipped = true, Gate on left): 90 deg clockwise.
 *   Gate (y=plotL) -> Left (X=0), North (y=0) -> Right (X=plotL).
 */
export function toView(
  x: number,
  y: number,
  flipped = false,
  plotW = DEFAULT_PLOT_W,
  plotL = DEFAULT_PLOT_L
): ViewPoint {
  if (!flipped) {
    return { X: round2(y), Y: round2(plotW - x) };
  }
  return { X: round2(plotL - y), Y: round2(x) };
}

/**
 * Inverse of toView: landscape view coords -> world plot coords.
 */
export function fromView(
  X: number,
  Y: number,
  flipped = false,
  plotW = DEFAULT_PLOT_W,
  plotL = DEFAULT_PLOT_L
): WorldPoint {
  if (!flipped) {
    return { x: round2(plotW - Y), y: round2(X) };
  }
  return { x: round2(Y), y: round2(plotL - X) };
}

/**
 * Convert axis-aligned world rect (x0..x1, y0..y1) directly to landscape view rect.
 */
export function rectToView(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  flipped = false,
  plotW = DEFAULT_PLOT_W,
  plotL = DEFAULT_PLOT_L
): ViewRect {
  const minX = Math.min(x0, x1);
  const maxX = Math.max(x0, x1);
  const minY = Math.min(y0, y1);
  const maxY = Math.max(y0, y1);

  if (!flipped) {
    return {
      x: round2(minY),
      y: round2(plotW - maxX),
      w: round2(maxY - minY),
      h: round2(maxX - minX),
    };
  }
  return {
    x: round2(plotL - maxY),
    y: round2(minX),
    w: round2(maxY - minY),
    h: round2(maxX - minX),
  };
}

/**
 * Convert a list of world [x, y] points to view [X, Y] points.
 */
export function polylineToView(
  pts: readonly (readonly [number, number])[],
  flipped = false,
  plotW = DEFAULT_PLOT_W,
  plotL = DEFAULT_PLOT_L
): [number, number][] {
  return pts.map(([x, y]) => {
    const v = toView(x, y, flipped, plotW, plotL);
    return [v.X, v.Y];
  });
}

/**
 * Full drawing bounds in landscape view metres:
 * plot (plotL x plotW) + OUTSIDE_MARGIN each side + GATE_STUB_LEN outside gate.
 */
export function getViewBounds(
  flipped = false,
  plotW = DEFAULT_PLOT_W,
  plotL = DEFAULT_PLOT_L
): ViewBounds {
  if (!flipped) {
    const minX = -OUTSIDE_MARGIN;
    const minY = -OUTSIDE_MARGIN;
    const maxX = plotL + GATE_STUB_LEN;
    const maxY = plotW + OUTSIDE_MARGIN;
    return {
      minX,
      minY,
      maxX,
      maxY,
      w: round2(maxX - minX),
      h: round2(maxY - minY),
    };
  }
  const minX = -GATE_STUB_LEN;
  const minY = -OUTSIDE_MARGIN;
  const maxX = plotL + OUTSIDE_MARGIN;
  const maxY = plotW + OUTSIDE_MARGIN;
  return {
    minX,
    minY,
    maxX,
    maxY,
    w: round2(maxX - minX),
    h: round2(maxY - minY),
  };
}

export interface LandscapeFitResult {
  fitScale: number;
  panX: number;
  panY: number;
  bounds: ViewBounds;
}

/**
 * Compute edge-to-edge Fit transform so the landscape yard map fills the canvas with padding.
 * Fit corresponds to zoom = 1.0 (100%).
 */
export function computeLandscapeFit(
  viewportW: number,
  viewportH: number,
  flipped = false,
  padding = 12,
  rightOverlayW = 0,
  plotW = DEFAULT_PLOT_W,
  plotL = DEFAULT_PLOT_L
): LandscapeFitResult {
  const bounds = getViewBounds(flipped, plotW, plotL);
  const usableW = Math.max(120, viewportW - rightOverlayW - padding * 2);
  const usableH = Math.max(100, viewportH - padding * 2);
  const fitScale = Math.max(0.5, Math.min(usableW / bounds.w, usableH / bounds.h));

  const cx = bounds.minX + bounds.w / 2;
  const cy = bounds.minY + bounds.h / 2;
  const viewCenterX = (viewportW - rightOverlayW) / 2;
  const viewCenterY = viewportH / 2;

  return {
    fitScale,
    panX: viewCenterX - cx * fitScale,
    panY: viewCenterY - cy * fitScale,
    bounds,
  };
}

/**
 * Clamp camera pan so the yard stays comfortably reachable in the viewport.
 */
export function clampLandscapePan(
  panX: number,
  panY: number,
  zoom: number,
  fitScale: number,
  viewportW: number,
  viewportH: number,
  flipped = false,
  plotW = DEFAULT_PLOT_W,
  plotL = DEFAULT_PLOT_L
): { x: number; y: number } {
  const bounds = getViewBounds(flipped, plotW, plotL);
  const effScale = fitScale * zoom;
  const cx = bounds.minX + bounds.w / 2;
  const cy = bounds.minY + bounds.h / 2;
  const halfW = (bounds.w * effScale) / 2;
  const halfH = (bounds.h * effScale) / 2;

  const centerX = panX + cx * effScale;
  const centerY = panY + cy * effScale;

  if (zoom <= 1.01) {
    return {
      x: viewportW / 2 - cx * effScale,
      y: viewportH / 2 - cy * effScale,
    };
  }

  const keepX = Math.min(halfW * 0.65, Math.max(80, viewportW * 0.25));
  const keepY = Math.min(halfH * 0.65, Math.max(80, viewportH * 0.25));

  const minCenterX = keepX - halfW;
  const maxCenterX = viewportW - keepX + halfW;
  const minCenterY = keepY - halfH;
  const maxCenterY = viewportH - keepY + halfH;

  const clampedCX = Math.min(maxCenterX, Math.max(minCenterX, centerX));
  const clampedCY = Math.min(maxCenterY, Math.max(minCenterY, centerY));

  return {
    x: clampedCX - cx * effScale,
    y: clampedCY - cy * effScale,
  };
}

/**
 * Zoom around a screen pivot point, clamped between Fit (1.0) and 8.0 (800%).
 */
export function zoomLandscapeAtPoint(params: {
  panX: number;
  panY: number;
  currentZoom: number;
  nextZoom: number;
  fitScale: number;
  pivotX: number;
  pivotY: number;
  viewportW: number;
  viewportH: number;
  flipped?: boolean;
  plotW?: number;
  plotL?: number;
}): { zoom: number; panX: number; panY: number } {
  const clampedZoom = Math.min(8, Math.max(1, params.nextZoom));
  const ratio = clampedZoom / Math.max(0.001, params.currentZoom);
  const rawX = params.pivotX - (params.pivotX - params.panX) * ratio;
  const rawY = params.pivotY - (params.pivotY - params.panY) * ratio;
  const clamped = clampLandscapePan(
    rawX,
    rawY,
    clampedZoom,
    params.fitScale,
    params.viewportW,
    params.viewportH,
    params.flipped ?? false,
    params.plotW ?? DEFAULT_PLOT_W,
    params.plotL ?? DEFAULT_PLOT_L
  );
  return { zoom: clampedZoom, panX: clamped.x, panY: clamped.y };
}

/**
 * Step to the next discrete zoom percentage step.
 */
export function nextDiscreteZoomStep(currentPct: number, direction: 'in' | 'out'): number {
  if (direction === 'in') {
    for (const s of ZOOM_STEPS) {
      if (s > currentPct + 2) return s;
    }
    return ZOOM_STEPS[ZOOM_STEPS.length - 1] ?? 800;
  }
  for (let i = ZOOM_STEPS.length - 1; i >= 0; i--) {
    const s = ZOOM_STEPS[i];
    if (s !== undefined && s < currentPct - 2) return s;
  }
  return ZOOM_STEPS[0];
}

/**
 * Screen-space axis-aligned bounding box overlap test.
 */
export function boxesOverlap(a: ScreenBox, b: ScreenBox, pad = 2): boolean {
  return !(
    a.x2 + pad <= b.x1 ||
    b.x2 + pad <= a.x1 ||
    a.y2 + pad <= b.y1 ||
    b.y2 + pad <= a.y1
  );
}

/**
 * Test if box `inner` lies completely inside box `outer` with optional inner margin.
 */
export function boxContainedIn(inner: ScreenBox, outer: ScreenBox, pad = 0): boolean {
  return (
    inner.x1 >= outer.x1 + pad &&
    inner.x2 <= outer.x2 - pad &&
    inner.y1 >= outer.y1 + pad &&
    inner.y2 <= outer.y2 - pad
  );
}

/**
 * Build a smooth SVG path string with quadratic rounded corners.
 */
export function buildRoundedPolylinePath(
  pts: readonly (readonly [number, number])[],
  radii: number | number[] = 1.6
): string {
  if (pts.length < 2) return '';
  const p0 = pts[0]!;
  let d = `M ${p0[0].toFixed(3)} ${p0[1].toFixed(3)}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1]!;
    const curr = pts[i]!;
    const next = pts[i + 1]!;
    const v1x = prev[0] - curr[0];
    const v1y = prev[1] - curr[1];
    const v2x = next[0] - curr[0];
    const v2y = next[1] - curr[1];
    const l1 = Math.hypot(v1x, v1y);
    const l2 = Math.hypot(v2x, v2y);
    const wanted = Array.isArray(radii) ? radii[i - 1] ?? 6 : radii;
    const r = Math.min(wanted, l1 * 0.45, l2 * 0.45);
    if (r <= 0.1) {
      d += ` L ${curr[0].toFixed(3)} ${curr[1].toFixed(3)}`;
      continue;
    }
    const p1x = curr[0] + (v1x / l1) * r;
    const p1y = curr[1] + (v1y / l1) * r;
    const p2x = curr[0] + (v2x / l2) * r;
    const p2y = curr[1] + (v2y / l2) * r;
    d += ` L ${p1x.toFixed(3)} ${p1y.toFixed(3)} Q ${curr[0].toFixed(3)} ${curr[1].toFixed(3)} ${p2x.toFixed(3)} ${p2y.toFixed(3)}`;
  }
  const last = pts[pts.length - 1]!;
  d += ` L ${last[0].toFixed(3)} ${last[1].toFixed(3)}`;
  return d;
}

export interface EchRouteResult {
  points: [number, number][];
  distanceMetres: number;
  etaMinutes: number;
}

function projectOntoRoadCentreline(
  pt: { x: number; y: number },
  road: RoadRect
): { x: number; y: number; dist: number } {
  const rw = Math.abs(road.x1 - road.x0);
  const rh = Math.abs(road.y1 - road.y0);
  if (rw >= rh) {
    // Horizontal road
    const cy = (road.y0 + road.y1) / 2;
    const px = Math.min(Math.max(road.x0, road.x1), Math.max(Math.min(road.x0, road.x1), pt.x));
    return { x: round2(px), y: round2(cy), dist: Math.hypot(pt.x - px, pt.y - cy) };
  }
  // Vertical road
  const cx = (road.x0 + road.x1) / 2;
  const py = Math.min(Math.max(road.y0, road.y1), Math.max(Math.min(road.y0, road.y1), pt.y));
  return { x: round2(cx), y: round2(py), dist: Math.hypot(pt.x - cx, pt.y - py) };
}

/**
 * Data-driven orthogonal routing from an ECH park anchor along actual road centrelines
 * from `yard_features` (kind='road') to the nearest point adjacent to `target`.
 */
export function computeEchRoute(
  echPos: { x: number; y: number },
  target: { x: number; y: number },
  roads: readonly RoadRect[]
): EchRouteResult {
  const usableRoads = roads.filter((r) => {
    const nm = (r.name ?? '').toLowerCase();
    return !nm.startsWith('approach road') && !nm.startsWith('in lane') && !nm.startsWith('out lane');
  });

  const pts: [number, number][] = [[round2(echPos.x), round2(echPos.y)]];

  if (usableRoads.length === 0) {
    // Simple L-shaped fallback if layout has no road features.
    pts.push([round2(echPos.x), round2(target.y)]);
    pts.push([round2(target.x), round2(target.y)]);
  } else {
    const startProj = usableRoads
      .map((r) => ({ r, p: projectOntoRoadCentreline(echPos, r) }))
      .sort((a, b) => a.p.dist - b.p.dist)[0]!;
    const endProj = usableRoads
      .map((r) => ({ r, p: projectOntoRoadCentreline(target, r) }))
      .sort((a, b) => a.p.dist - b.p.dist)[0]!;

    pts.push([startProj.p.x, startProj.p.y]);

    // Check if the two road centrelines share an orthogonal bend or direct run
    const sIsH = Math.abs(startProj.r.x1 - startProj.r.x0) >= Math.abs(startProj.r.y1 - startProj.r.y0);
    const eIsH = Math.abs(endProj.r.x1 - endProj.r.x0) >= Math.abs(endProj.r.y1 - endProj.r.y0);

    if (startProj.r !== endProj.r) {
      if (sIsH !== eIsH) {
        // Perpendicular roads: turn cleanly at intersection of centrelines
        const ix = sIsH ? endProj.p.x : startProj.p.x;
        const iy = sIsH ? startProj.p.y : endProj.p.y;
        pts.push([round2(ix), round2(iy)]);
      } else {
        // Parallel roads: bridge through the nearest perpendicular road
        const bridgeCandidates = usableRoads.filter((r) => {
          const isH = Math.abs(r.x1 - r.x0) >= Math.abs(r.y1 - r.y0);
          return isH !== sIsH;
        });
        if (bridgeCandidates.length > 0) {
          const midX = (startProj.p.x + endProj.p.x) / 2;
          const midY = (startProj.p.y + endProj.p.y) / 2;
          const bestBridge = bridgeCandidates
            .map((r) => {
              const bx = (r.x0 + r.x1) / 2;
              const by = (r.y0 + r.y1) / 2;
              return { r, d: sIsH ? Math.abs(bx - midX) : Math.abs(by - midY), bx, by };
            })
            .sort((a, b) => a.d - b.d)[0]!;
          if (sIsH) {
            pts.push([round2(bestBridge.bx), startProj.p.y]);
            pts.push([round2(bestBridge.bx), endProj.p.y]);
          } else {
            pts.push([startProj.p.x, round2(bestBridge.by)]);
            pts.push([endProj.p.x, round2(bestBridge.by)]);
          }
        } else {
          pts.push([startProj.p.x, endProj.p.y]);
        }
      }
    }

    pts.push([endProj.p.x, endProj.p.y]);
    pts.push([round2(target.x), round2(target.y)]);
  }

  // Deduplicate consecutive identical points
  const dedup: [number, number][] = [];
  for (const p of pts) {
    const prev = dedup[dedup.length - 1];
    if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 0.05) {
      dedup.push(p);
    }
  }

  let dist = 0;
  for (let i = 1; i < dedup.length; i++) {
    dist += Math.hypot(dedup[i]![0] - dedup[i - 1]![0], dedup[i]![1] - dedup[i - 1]![1]);
  }
  const distanceMetres = Math.round(dist * 10) / 10;
  const etaMinutes = Math.max(0.3, Math.round((distanceMetres / 150) * 10) / 10);

  return { points: dedup, distanceMetres, etaMinutes };
}
