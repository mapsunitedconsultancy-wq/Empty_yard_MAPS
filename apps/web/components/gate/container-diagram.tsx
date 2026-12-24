'use client';

import React from 'react';

export type ContainerFace = 'Roof' | 'Front' | 'Left' | 'Rear' | 'Right' | 'Floor';

export interface DiagramDamagePoint {
  id: string;
  number: number;
  side: ContainerFace;
  x: number;
  y: number;
  damageCode: string;
  component: string;
  sizeCm: string;
  remark: string;
}

interface ContainerDiagramProps {
  damages: DiagramDamagePoint[];
  interactive?: boolean;
  onAddPoint?: (side: ContainerFace, x: number, y: number) => void;
  compact?: boolean;
}

const SIDES: Array<{ side: ContainerFace; label: string; x: number; y: number; w: number; h: number }> = [
  { side: 'Roof', label: 'Roof', x: 130, y: 14, w: 220, h: 72 },
  { side: 'Front', label: 'Front (Nose)', x: 24, y: 102, w: 92, h: 88 },
  { side: 'Left', label: 'Left Side', x: 130, y: 102, w: 220, h: 88 },
  { side: 'Rear', label: 'Rear (Doors)', x: 364, y: 102, w: 92, h: 88 },
  { side: 'Right', label: 'Right Side', x: 130, y: 206, w: 220, h: 88 },
  { side: 'Floor', label: 'Floor / Interior', x: 130, y: 310, w: 220, h: 72 },
];

export const ContainerDiagram: React.FC<ContainerDiagramProps> = ({
  damages,
  interactive = false,
  onAddPoint,
  compact = false,
}) => {
  const handleSideClick = (
    e: React.MouseEvent<SVGRectElement>,
    sideInfo: (typeof SIDES)[number]
  ) => {
    if (!interactive || !onAddPoint) return;
    const svg = e.currentTarget.ownerSVGElement;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const viewX = ((e.clientX - rect.left) / rect.width) * 480;
    const viewY = ((e.clientY - rect.top) / rect.height) * 398;
    const relX = Math.max(5, Math.min(95, Math.round(((viewX - sideInfo.x) / sideInfo.w) * 100)));
    const relY = Math.max(8, Math.min(92, Math.round(((viewY - sideInfo.y) / sideInfo.h) * 100)));
    onAddPoint(sideInfo.side, relX, relY);
  };

  return (
    <div className={compact ? 'w-full' : 'w-full max-w-xl'}>
      <svg viewBox="0 0 480 398" className="h-auto w-full select-none">
        {SIDES.map((s) => {
          const sidePoints = damages.filter((d) => d.side === s.side);
          return (
            <g key={s.side}>
              <rect
                x={s.x}
                y={s.y}
                width={s.w}
                height={s.h}
                rx={4}
                onClick={(e) => handleSideClick(e, s)}
                className={`fill-slate-100 stroke-slate-400 dark:fill-slate-800/80 dark:stroke-slate-600 ${
                  interactive ? 'cursor-crosshair hover:fill-amber-50/70 dark:hover:fill-amber-950/30' : ''
                }`}
                strokeWidth={1.5}
              />
              {Array.from({ length: Math.floor(s.w / 18) }).map((_, idx) => (
                <line
                  key={idx}
                  x1={s.x + 12 + idx * 18}
                  y1={s.y + 6}
                  x2={s.x + 12 + idx * 18}
                  y2={s.y + s.h - 6}
                  className="pointer-events-none stroke-slate-300/60 dark:stroke-slate-700/60"
                  strokeWidth={1}
                />
              ))}
              <text
                x={s.x + s.w / 2}
                y={s.y + 18}
                textAnchor="middle"
                className="pointer-events-none fill-slate-700 text-[12px] font-bold dark:fill-slate-200"
              >
                {s.label}
              </text>

              {sidePoints.map((pt) => {
                const cx = s.x + (pt.x / 100) * s.w;
                const cy = s.y + (pt.y / 100) * s.h;
                return (
                  <g key={pt.id} className="pointer-events-none">
                    <circle cx={cx} cy={cy} r={11} className="fill-red-600 stroke-white" strokeWidth={2} />
                    <text x={cx} y={cy + 3.5} textAnchor="middle" className="fill-white text-[10px] font-bold">
                      {pt.number}
                    </text>
                  </g>
                );
              })}
            </g>
          );
        })}
      </svg>
      {interactive && (
        <p className="mt-1.5 text-center text-xs text-slate-500 dark:text-slate-400">
          Tap anywhere on the 6-side container diagram to mark a damage point.
        </p>
      )}
    </div>
  );
};
