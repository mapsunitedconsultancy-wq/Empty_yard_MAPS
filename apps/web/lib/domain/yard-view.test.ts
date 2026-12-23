import { describe, expect, it } from 'vitest';
import {
  boxesOverlap,
  buildRoundedPolylinePath,
  computeEchRoute,
  computeLandscapeFit,
  fromView,
  nextDiscreteZoomStep,
  rectToView,
  toView,
  zoomLandscapeAtPoint,
} from './yard-view';

describe('yard-view pure math', () => {
  it('round-trips toView and fromView for flipped=false and flipped=true', () => {
    const plotW = 90;
    const plotL = 124;
    const pts = [
      { x: 0, y: 0 },
      { x: 12.35, y: 22.6 },
      { x: 45, y: 62 },
      { x: 89, y: 123 },
    ];

    for (const flipped of [false, true]) {
      for (const p of pts) {
        const v = toView(p.x, p.y, flipped, plotW, plotL);
        const back = fromView(v.X, v.Y, flipped, plotW, plotL);
        expect(back.x).toBeCloseTo(p.x, 1);
        expect(back.y).toBeCloseTo(p.y, 1);
      }
    }

    // Custom layout dimensions (non-default plot)
    const cw = 60;
    const cl = 100;
    const cv = toView(15, 40, false, cw, cl);
    expect(cv).toEqual({ X: 40, Y: 45 });
    expect(fromView(cv.X, cv.Y, false, cw, cl)).toEqual({ x: 15, y: 40 });
  });

  it('maps rectangles with invariant width/height swaps', () => {
    const rDefault = rectToView(10, 20, 25, 50, false, 90, 124);
    expect(rDefault).toEqual({ x: 20, y: 65, w: 30, h: 15 });

    const rFlipped = rectToView(10, 20, 25, 50, true, 90, 124);
    expect(rFlipped).toEqual({ x: 74, y: 10, w: 30, h: 15 });
  });

  it('computes centered landscape fit for a 1200x700 viewport', () => {
    const fit = computeLandscapeFit(1200, 700, false, 12, 0, 90, 124);
    expect(fit.fitScale).toBeGreaterThan(5);
    const centerX = fit.panX + (fit.bounds.minX + fit.bounds.w / 2) * fit.fitScale;
    const centerY = fit.panY + (fit.bounds.minY + fit.bounds.h / 2) * fit.fitScale;
    expect(centerX).toBeCloseTo(600, 1);
    expect(centerY).toBeCloseTo(350, 1);
  });

  it('clamps zoom to [1, 8] and keeps cursor world point stationary', () => {
    const fit = computeLandscapeFit(1200, 700, false, 12, 0, 90, 124);
    const pivotX = 480;
    const pivotY = 310;

    // World view-coord under cursor before zoom
    const worldBeforeX = (pivotX - fit.panX) / (fit.fitScale * 1);
    const worldBeforeY = (pivotY - fit.panY) / (fit.fitScale * 1);

    const zIn = zoomLandscapeAtPoint({
      panX: fit.panX,
      panY: fit.panY,
      currentZoom: 1,
      nextZoom: 2.5,
      fitScale: fit.fitScale,
      pivotX,
      pivotY,
      viewportW: 1200,
      viewportH: 700,
      flipped: false,
    });
    expect(zIn.zoom).toBe(2.5);
    const worldAfterX = (pivotX - zIn.panX) / (fit.fitScale * zIn.zoom);
    const worldAfterY = (pivotY - zIn.panY) / (fit.fitScale * zIn.zoom);
    expect(worldAfterX).toBeCloseTo(worldBeforeX, 0);
    expect(worldAfterY).toBeCloseTo(worldBeforeY, 0);

    // Clamps lower and upper bounds
    const zMin = zoomLandscapeAtPoint({
      panX: zIn.panX,
      panY: zIn.panY,
      currentZoom: 2.5,
      nextZoom: 0.2,
      fitScale: fit.fitScale,
      pivotX,
      pivotY,
      viewportW: 1200,
      viewportH: 700,
    });
    expect(zMin.zoom).toBe(1);

    const zMax = zoomLandscapeAtPoint({
      panX: zIn.panX,
      panY: zIn.panY,
      currentZoom: 2.5,
      nextZoom: 14,
      fitScale: fit.fitScale,
      pivotX,
      pivotY,
      viewportW: 1200,
      viewportH: 700,
    });
    expect(zMax.zoom).toBe(8);
  });

  it('detects box overlap and discrete zoom stepping', () => {
    expect(
      boxesOverlap({ x1: 0, y1: 0, x2: 10, y2: 10 }, { x1: 8, y1: 8, x2: 20, y2: 20 }, 0)
    ).toBe(true);
    expect(
      boxesOverlap({ x1: 0, y1: 0, x2: 10, y2: 10 }, { x1: 15, y1: 15, x2: 25, y2: 25 }, 2)
    ).toBe(false);
    expect(nextDiscreteZoomStep(100, 'in')).toBe(125);
    expect(nextDiscreteZoomStep(100, 'out')).toBe(100);
    expect(nextDiscreteZoomStep(800, 'in')).toBe(800);
    expect(nextDiscreteZoomStep(300, 'out')).toBe(200);
  });

  it('computes rounded polyline path and orthogonal ECH route along roads', () => {
    const path = buildRoundedPolylinePath(
      [
        [0, 0],
        [10, 0],
        [10, 10],
      ],
      2
    );
    expect(path.startsWith('M 0.000 0.000')).toBe(true);
    expect(path).toContain('Q 10.000 0.000');

    const route = computeEchRoute(
      { x: 70, y: 4 },
      { x: 10, y: 35 },
      [
        { name: 'North road', x0: 1, y0: 6.276, x1: 75.21, y1: 20.676 },
        { name: 'Aisle 1', x0: 14.79, y0: 20.676, x1: 26.952, y1: 86 },
      ]
    );
    expect(route.points.length).toBeGreaterThanOrEqual(3);
    expect(route.distanceMetres).toBeGreaterThan(20);
    expect(route.etaMinutes).toBeGreaterThanOrEqual(0.3);
  });
});
