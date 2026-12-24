// Shared mm-exact A4 PDF primitives for MAPS Empty Yard Pro.
// All measurements strictly follow docs/antigravity-guide.html -> "Exact print layouts".

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';
import {
  Font,
  Path,
  Rect,
  Svg,
  Text,
  View,
  Circle,
  Line,
} from '@react-pdf/renderer';
import { encodeCode128B, getCode128Bars } from '@/lib/domain/barcode';
import { formatIstDateTime } from '@/lib/domain/dates';
import { formatContainerNo } from '@/lib/domain/iso6346';
import { amountInWordsPaise, formatInrFromPaise } from '@/lib/domain/money';
import type { DepotPrintHeader, GateDocDamagePoint, GateDocPhotoItem } from './types';

export const MM_TO_PT = 72 / 25.4;
export const mm = (n: number): number => n * MM_TO_PT;

export const A4_PORTRAIT: [number, number] = [mm(210), mm(297)];
export const A4_LANDSCAPE: [number, number] = [mm(297), mm(210)];

export const COLORS = {
  navy: '#0A1628',
  amber: '#E88B2A',
  amberPale: '#FEF3C7',
  red: '#DC2626',
  redPale: '#FEF2F2',
  green: '#047857',
  greenPale: '#ECFDF5',
  slateDark: '#1E293B',
  slateMid: '#475569',
  slateLight: '#94A3B8',
  border: '#CBD5E1',
  borderStrong: '#64748B',
  bgLight: '#F8FAFC',
  white: '#FFFFFF',
  pillGrey: '#334155',
} as const;

export const FIXED_PHOTO_ANGLES: ReadonlyArray<{ code: string; label: string }> = [
  { code: 'FRONT', label: '1. Front (No. & CSC)' },
  { code: 'REAR', label: '2. Rear (Doors Closed)' },
  { code: 'LEFT', label: '3. Left Side' },
  { code: 'RIGHT', label: '4. Right Side' },
  { code: 'ROOF', label: '5. Roof' },
  { code: 'SEAL', label: '6. Door Seal (Close-up)' },
  { code: 'INTERIOR', label: '7. Doors Open (Interior)' },
  { code: 'FLOOR', label: '8. Floor / Underside' },
];

const PHOTO_SLOT_ALIASES: Record<string, string> = {
  FRONT: 'FRONT',
  FRONT_NO: 'FRONT',
  FRONT_CSC: 'FRONT',
  FRONT_BULKHEAD: 'FRONT',
  REAR: 'REAR',
  BACK: 'REAR',
  DOORS: 'REAR',
  REAR_DOORS: 'REAR',
  LEFT: 'LEFT',
  LEFT_SIDE: 'LEFT',
  RIGHT: 'RIGHT',
  RIGHT_SIDE: 'RIGHT',
  ROOF: 'ROOF',
  ROOF_TOP: 'ROOF',
  SEAL: 'SEAL',
  DOOR_CLOSED: 'SEAL',
  SEAL_AREA: 'SEAL',
  DOOR_SEAL: 'SEAL',
  INTERIOR: 'INTERIOR',
  INSIDE: 'INTERIOR',
  DOORS_OPEN: 'INTERIOR',
  FLOOR: 'FLOOR',
  CSC: 'FLOOR',
  FLOOR_CLOSEUP: 'FLOOR',
  UNDERSIDE: 'FLOOR',
};

export function normalizePhotoAngle(slotCode: string): string {
  const key = slotCode.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_');
  return PHOTO_SLOT_ALIASES[key] ?? key;
}

/**
 * Match survey photos against the 8 fixed EIR/Survey angle slots using aliases.
 * Any unmatched photos fill remaining empty angle boxes first; overflow beyond 8 goes to extras.
 */
export function orderPhotosForFixedAngles(photos: GateDocPhotoItem[]): {
  ordered: Array<{ code: string; label: string; url: string | null; isSample: boolean }>;
  extras: GateDocPhotoItem[];
} {
  const usedIdx = new Set<number>();
  const ordered = FIXED_PHOTO_ANGLES.map((angle) => {
    const idx = photos.findIndex(
      (p, i) => !usedIdx.has(i) && normalizePhotoAngle(p.slotCode) === angle.code
    );
    if (idx >= 0) {
      usedIdx.add(idx);
      const matched = photos[idx]!;
      return { ...angle, url: matched.url ?? null, isSample: matched.isSample ?? false };
    }
    return { ...angle, url: null as string | null, isSample: false };
  });

  const extras: GateDocPhotoItem[] = [];
  for (let i = 0; i < photos.length; i += 1) {
    if (usedIdx.has(i)) continue;
    const leftover = photos[i]!;
    const emptyIdx = ordered.findIndex((p) => !p.url);
    if (emptyIdx >= 0) {
      ordered[emptyIdx] = {
        ...ordered[emptyIdx]!,
        url: leftover.url ?? null,
        isSample: leftover.isSample ?? false,
      };
    } else {
      extras.push(leftover);
    }
  }

  return { ordered, extras };
}

let fontsRegistered = false;

function resolveFontDir(): string | null {
  const candidates: string[] = [
    path.join(process.cwd(), 'lib', 'pdf', 'fonts'),
    path.join(process.cwd(), 'apps', 'web', 'lib', 'pdf', 'fonts'),
    path.join(process.cwd(), '.next', 'server', 'lib', 'pdf', 'fonts'),
  ];
  try {
    const moduleDir = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
    candidates.push(path.resolve(moduleDir, 'fonts'));
  } catch {
    // Ignore non-file URL environments in bundled runtimes.
  }
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'Inter-Regular.ttf'))) return dir;
  }
  return null;
}

export function ensurePdfFonts(): void {
  if (fontsRegistered) return;
  const dir = resolveFontDir();
  if (!dir) {
    console.error('[pdf/parts] Bundled PDF fonts not found in any expected path; using fallback fonts.');
    return;
  }
  Font.register({
    family: 'Inter',
    fonts: [
      { src: path.join(dir, 'Inter-Regular.ttf'), fontWeight: 400 },
      { src: path.join(dir, 'Inter-SemiBold.ttf'), fontWeight: 600 },
      { src: path.join(dir, 'Inter-Bold.ttf'), fontWeight: 700 },
    ],
  });
  Font.register({
    family: 'NotoSansMono',
    fonts: [
      { src: path.join(dir, 'NotoSansMono-Regular.ttf'), fontWeight: 400 },
      { src: path.join(dir, 'NotoSansMono-Bold.ttf'), fontWeight: 700 },
    ],
  });
  Font.registerHyphenationCallback((word) => [word]);
  fontsRegistered = true;
}

/** Never prints "undefined", "null", or "NaN" — always prints "—". */
export function safeText(val: unknown): string {
  if (val === null || val === undefined) return '—';
  if (typeof val === 'number' && !Number.isFinite(val)) return '—';
  const s = String(val).trim();
  if (!s || s === 'undefined' || s === 'null' || s === 'NaN') return '—';
  return s;
}

export function formatContainerDisplay(val: string | null | undefined): string {
  if (!val) return '—';
  return formatContainerNo(val);
}

export function formatSlotWithLongForm(slotCode: string | null, tier: number | null): {
  short: string;
  long: string | null;
} {
  if (!slotCode) return { short: 'Not placed', long: null };
  const clean = slotCode.trim().toUpperCase();
  const parts = clean.split('-');
  const block = parts[0] ?? '';
  const bay = parts[1] ?? '';
  const row = parts[2] ?? '';
  const t = tier ?? (parts[3] ? Number(parts[3]) : null);
  const fullShort = parts.length === 4 ? clean : `${clean}-${t ?? 1}`;
  if (block && bay && row) {
    return {
      short: fullShort,
      long: `Block ${block} · Bay ${bay} · Row ${row} · Tier ${t ?? 1}`,
    };
  }
  return { short: fullShort, long: null };
}

/**
 * Signed short Gate Pass QR payload: GP-IN-GDM-0842.<8-char-hmac>
 * Contains NO prices and NO personal data.
 */
export function buildSignedQrCode(docNumber: string): string {
  const clean = safeText(docNumber);
  const secret = process.env.QR_SIGNING_SECRET || 'maps-eyp-local-qr-hmac-v1';
  const sig = crypto.createHmac('sha256', secret).update(clean).digest('hex').slice(0, 8).toUpperCase();
  return `${clean}.${sig}`;
}

/** Pure vector QR rendered synchronously via qrcode matrix (error level M, quiet zone 2). */
export function QrBlock({
  value,
  sizeMm,
  caption,
}: {
  value: string;
  sizeMm: number;
  caption?: string;
}) {
  const safeVal = safeText(value);
  const qr = QRCode.create(safeVal, { errorCorrectionLevel: 'M' });
  const modules = qr.modules;
  const count = modules.size;
  const qz = 2;
  const total = count + qz * 2;
  let d = '';
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (modules.get(r, c)) {
        d += `M${c + qz},${r + qz}h1v1h-1z`;
      }
    }
  }
  return (
    <View style={{ alignItems: 'center' }}>
      <View
        style={{
          width: mm(sizeMm),
          height: mm(sizeMm),
          backgroundColor: COLORS.white,
          borderWidth: 0.4,
          borderColor: COLORS.border,
        }}
      >
        <Svg viewBox={`0 0 ${total} ${total}`} width={mm(sizeMm)} height={mm(sizeMm)}>
          <Path d={d} fill={COLORS.navy} />
        </Svg>
      </View>
      {caption && (
        <Text
          style={{
            marginTop: mm(0.6),
            fontSize: 6.5,
            fontFamily: 'NotoSansMono',
            color: COLORS.slateMid,
          }}
        >
          {caption}
        </Text>
      )}
    </View>
  );
}

/** Pure vector Code-128B barcode using lib/domain/barcode.ts. */
export function Barcode128({
  value,
  widthMm,
  heightMm,
}: {
  value: string;
  widthMm: number;
  heightMm: number;
}) {
  const encoded = encodeCode128B(safeText(value));
  const bars = getCode128Bars(encoded.bits);
  const quiet = 6;
  const vbWidth = encoded.totalModules + quiet * 2;

  return (
    <View style={{ alignItems: 'center' }}>
      <Svg viewBox={`0 0 ${vbWidth} 32`} width={mm(widthMm)} height={mm(heightMm)}>
        {bars.map((bar, i) => (
          <Rect key={i} x={bar.x + quiet} y={0} width={bar.w} height={32} fill={COLORS.navy} />
        ))}
      </Svg>
      <Text
        style={{
          marginTop: mm(0.5),
          fontSize: 7,
          fontFamily: 'NotoSansMono',
          color: COLORS.navy,
        }}
      >
        {encoded.text}
      </Text>
    </View>
  );
}

/** Shared navy header strip (18 mm high + 0.8 mm amber bottom rule). */
export function HeaderStrip({
  header,
  widthMm,
  title,
  number,
  subtitleDate,
  copyPill,
  directionBadge,
  reprint,
  verifyQrValue,
}: {
  header: DepotPrintHeader;
  widthMm: number;
  title: string;
  number: string;
  subtitleDate?: string | null;
  copyPill?: string;
  directionBadge?: 'IN' | 'OUT';
  reprint?: boolean;
  verifyQrValue?: string | null;
}) {
  const titleBoxWidthMm = 52;
  const showVerifyQr = Boolean(verifyQrValue);

  return (
    <View style={{ width: mm(widthMm) }}>
      <View
        style={{
          height: mm(18),
          width: mm(widthMm),
          backgroundColor: COLORS.navy,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingHorizontal: mm(3),
        }}
      >
        {/* Left: Logo + Depot info */}
        <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1, paddingRight: mm(2) }}>
          <View
            style={{
              width: mm(12),
              height: mm(12),
              borderRadius: mm(1.5),
              backgroundColor: COLORS.amber,
              alignItems: 'center',
              justifyContent: 'center',
              marginRight: mm(2.5),
            }}
          >
            <Text style={{ fontSize: 10, fontFamily: 'Inter', fontWeight: 700, color: COLORS.navy }}>
              EY
            </Text>
          </View>
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: mm(2) }}>
              <Text style={{ fontSize: 11, fontFamily: 'Inter', fontWeight: 700, color: COLORS.white }}>
                {safeText(header.depotName)}
              </Text>
              <Text style={{ fontSize: 7, fontFamily: 'Inter', fontWeight: 700, color: COLORS.amber }}>
                MAPS EMPTY YARD PRO
              </Text>
            </View>
            <Text style={{ fontSize: 7, fontFamily: 'Inter', color: '#CBD5E1', marginTop: mm(0.4), maxLines: 1 }}>
              {safeText(header.address)}
            </Text>
            <Text style={{ fontSize: 7, fontFamily: 'NotoSansMono', color: '#94A3B8', marginTop: mm(0.3), maxLines: 1 }}>
              GSTIN: {safeText(header.gstin)} · PAN: {safeText(header.pan)} · Tel: {safeText(header.phone)}
            </Text>
          </View>
        </View>

        {/* Right: optional badge + title box + optional verify QR */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: mm(1.8) }}>
          {directionBadge && (
            <View
              style={{
                width: mm(14),
                height: mm(9),
                borderRadius: mm(1),
                backgroundColor: directionBadge === 'IN' ? COLORS.green : '#1D4ED8',
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text style={{ fontSize: 9, fontFamily: 'Inter', fontWeight: 700, color: COLORS.white }}>
                {directionBadge}
              </Text>
            </View>
          )}

          <View style={{ position: 'relative' }}>
            {reprint && (
              <View
                style={{
                  position: 'absolute',
                  top: mm(-2.2),
                  left: mm(1),
                  zIndex: 2,
                  backgroundColor: COLORS.red,
                  paddingHorizontal: mm(1.2),
                  paddingVertical: mm(0.3),
                  borderRadius: mm(0.5),
                }}
              >
                <Text style={{ fontSize: 6.5, fontFamily: 'Inter', fontWeight: 700, color: COLORS.white }}>
                  REPRINT
                </Text>
              </View>
            )}
            <View
              style={{
                width: mm(titleBoxWidthMm),
                height: mm(13),
                backgroundColor: COLORS.white,
                borderWidth: mm(0.5),
                borderColor: COLORS.red,
                borderRadius: mm(0.8),
                paddingHorizontal: mm(1.8),
                paddingVertical: mm(0.8),
                justifyContent: 'center',
                alignItems: 'center',
              }}
            >
              <Text style={{ fontSize: 7.2, fontFamily: 'Inter', fontWeight: 700, color: COLORS.red }}>
                {title.toUpperCase()}
              </Text>
              <Text
                style={{ fontSize: 10.5, fontFamily: 'NotoSansMono', fontWeight: 700, color: COLORS.navy, marginTop: mm(0.2), maxLines: 1 }}
              >
                {safeText(number)}
              </Text>
              <Text style={{ fontSize: 6.8, fontFamily: 'NotoSansMono', color: COLORS.slateMid }}>
                {subtitleDate ? formatIstDateTime(subtitleDate) : formatIstDateTime(header.generatedAtIso)}
              </Text>
            </View>
            {copyPill && (
              <View
                style={{
                  marginTop: mm(0.5),
                  alignSelf: 'flex-end',
                  backgroundColor: COLORS.pillGrey,
                  paddingHorizontal: mm(1.5),
                  paddingVertical: mm(0.2),
                  borderRadius: mm(0.6),
                }}
              >
                <Text style={{ fontSize: 6.5, fontFamily: 'Inter', fontWeight: 700, color: COLORS.white }}>
                  {copyPill}
                </Text>
              </View>
            )}
          </View>

          {showVerifyQr && verifyQrValue && (
            <View style={{ backgroundColor: COLORS.white, padding: mm(0.3), borderRadius: mm(0.5) }}>
              <QrBlock value={verifyQrValue} sizeMm={12.4} />
            </View>
          )}
        </View>
      </View>
      <View style={{ width: mm(widthMm), height: mm(0.8), backgroundColor: COLORS.amber }} />
    </View>
  );
}

/** Two-column key/value table (label 40%, value 60%). */
export interface InfoRow {
  label: string;
  value: string;
  subValue?: string | null;
  mono?: boolean;
  bold?: boolean;
  valueFontSize?: number;
}

export function InfoTable({
  title,
  rows,
  widthMm,
  rowHeightMm = 5,
}: {
  title: string;
  rows: InfoRow[];
  widthMm: number;
  rowHeightMm?: number;
}) {
  return (
    <View
      style={{
        width: mm(widthMm),
        borderWidth: 0.5,
        borderColor: COLORS.borderStrong,
      }}
    >
      <View
        style={{
          height: mm(5),
          backgroundColor: COLORS.navy,
          justifyContent: 'center',
          paddingHorizontal: mm(2),
        }}
      >
        <Text style={{ fontSize: 7.5, fontFamily: 'Inter', fontWeight: 700, color: COLORS.white }}>
          {title.toUpperCase()}
        </Text>
      </View>
      {rows.map((r, i) => (
        <View
          key={r.label}
          style={{
            minHeight: mm(rowHeightMm),
            flexDirection: 'row',
            borderTopWidth: i === 0 ? 0 : 0.3,
            borderTopColor: COLORS.border,
            alignItems: 'center',
            paddingVertical: mm(0.4),
          }}
        >
          <View style={{ width: '40%', paddingHorizontal: mm(1.8) }}>
            <Text style={{ fontSize: 7.5, fontFamily: 'Inter', color: COLORS.slateMid }}>
              {r.label}
            </Text>
          </View>
          <View style={{ width: '60%', paddingHorizontal: mm(1.5) }}>
            <Text
              style={{
                fontSize: r.valueFontSize ?? 8.5,
                fontFamily: r.mono ? 'NotoSansMono' : 'Inter',
                fontWeight: r.bold ? 700 : 400,
                color: COLORS.navy,
              }}
            >
              {safeText(r.value)}
            </Text>
            {r.subValue && (
              <Text style={{ fontSize: 6.5, fontFamily: 'Inter', color: COLORS.slateMid }}>
                {r.subValue}
              </Text>
            )}
          </View>
        </View>
      ))}
    </View>
  );
}

/** Pale amber charge strip (7 mm tall). */
export function ChargeLine({
  widthMm,
  chargeCode,
  ratePaise,
  gstPct,
  billTo,
  receiptNo,
  receiptMode,
}: {
  widthMm: number;
  chargeCode: string | null;
  ratePaise: number | null;
  gstPct: number | null;
  billTo: string | null;
  receiptNo?: string | null;
  receiptMode?: string | null;
}) {
  let summary = 'No gate handling charge recorded';
  if (chargeCode && ratePaise !== null && ratePaise !== undefined) {
    const gst = gstPct ?? 18;
    const gstPaise = Math.round((ratePaise * gst) / 100);
    const total = ratePaise + gstPaise;
    const payNote = receiptNo
      ? `Paid ${safeText(receiptMode)} · Receipt ${receiptNo}`
      : `Billed to ${safeText(billTo)}`;
    summary = `${chargeCode} · ${formatInrFromPaise(ratePaise)} + GST (${gst}%) ${formatInrFromPaise(gstPaise)} = ${formatInrFromPaise(total)} · ${payNote}`;
  }
  return (
    <View
      style={{
        width: mm(widthMm),
        minHeight: mm(7),
        backgroundColor: COLORS.amberPale,
        borderWidth: 0.4,
        borderColor: COLORS.amber,
        paddingHorizontal: mm(2.5),
        paddingVertical: mm(1),
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
      }}
    >
      <Text style={{ fontSize: 7.5, fontFamily: 'Inter', fontWeight: 700, color: COLORS.navy }}>
        CHARGE
      </Text>
      <Text style={{ fontSize: 8, fontFamily: 'NotoSansMono', fontWeight: 700, color: COLORS.navy, flex: 1, textAlign: 'right' }}>
        {summary}
      </Text>
    </View>
  );
}

/** Signature box (name & role underneath). */
export function SignatureBox({
  label,
  name,
  widthMm,
  heightMm = 18,
}: {
  label: string;
  name?: string | null;
  widthMm: number;
  heightMm?: number;
}) {
  return (
    <View
      style={{
        width: mm(widthMm),
        height: mm(heightMm),
        borderWidth: 0.4,
        borderColor: COLORS.borderStrong,
        padding: mm(1.5),
        justifyContent: 'flex-end',
      }}
    >
      <View style={{ borderTopWidth: 0.4, borderTopColor: COLORS.slateLight, paddingTop: mm(0.8) }}>
        <Text style={{ fontSize: 7, fontFamily: 'Inter', fontWeight: 600, color: COLORS.navy }}>
          {label}
        </Text>
        <Text style={{ fontSize: 6.5, fontFamily: 'Inter', color: COLORS.slateMid }}>
          {safeText(name)}
        </Text>
      </View>
    </View>
  );
}

/** Shared footer with dynamic Page x of y. */
export function Footer({
  header,
  widthMm,
  computerGeneratedNote = false,
}: {
  header: DepotPrintHeader;
  widthMm: number;
  computerGeneratedNote?: boolean;
}) {
  return (
    <View
      fixed
      style={{
        width: mm(widthMm),
        height: mm(5),
        borderTopWidth: 0.4,
        borderTopColor: COLORS.borderStrong,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingTop: mm(0.8),
      }}
    >
      <Text style={{ fontSize: 6.5, fontFamily: 'Inter', color: COLORS.slateMid }}>
        Generated by MAPS Empty Yard Pro · {safeText(header.generatedBy)} · {formatIstDateTime(header.generatedAtIso)} IST
        {computerGeneratedNote ? ' · This is a computer-generated document.' : ''}
      </Text>
      <Text
        style={{ fontSize: 6.5, fontFamily: 'NotoSansMono', color: COLORS.slateMid }}
        render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`}
      />
    </View>
  );
}

export function AmountInWordsBlock({ paise }: { paise: bigint | number }) {
  return (
    <Text style={{ fontSize: 8, fontFamily: 'Inter', fontWeight: 600, color: COLORS.navy }}>
      {amountInWordsPaise(paise)}
    </Text>
  );
}

/** Vector checkmark / cross / dash for EIR condition checklist. */
export function StatusMark({ ok }: { ok: boolean | null }) {
  if (ok === null) {
    return <Text style={{ fontSize: 7.5, fontFamily: 'Inter', color: COLORS.slateLight }}>—</Text>;
  }
  return (
    <Svg viewBox="0 0 10 10" width={mm(2.8)} height={mm(2.8)}>
      {ok ? (
        <Path d="M1.5 5.2 L4 7.7 L8.5 2.3" stroke={COLORS.green} strokeWidth={1.6} fill="none" />
      ) : (
        <>
          <Line x1={2} y1={2} x2={8} y2={8} stroke={COLORS.red} strokeWidth={1.6} />
          <Line x1={8} y1={2} x2={2} y2={8} stroke={COLORS.red} strokeWidth={1.6} />
        </>
      )}
    </Svg>
  );
}

/** 6-view container damage schematic (78 × 48 mm) with numbered red dots. */
export function DamageDiagram6View({ damages }: { damages: GateDocDamagePoint[] }) {
  const faceCoords: Record<string, { x: number; y: number; w: number; h: number }> = {
    ROOF: { x: 24, y: 2, w: 30, h: 12 },
    FRONT: { x: 2, y: 16, w: 18, h: 14 },
    LEFT: { x: 22, y: 16, w: 34, h: 14 },
    REAR: { x: 58, y: 16, w: 18, h: 14 },
    RIGHT: { x: 22, y: 32, w: 34, h: 14 },
    FLOOR: { x: 2, y: 32, w: 18, h: 14 },
  };

  return (
    <View
      style={{
        width: mm(78),
        height: mm(48),
        borderWidth: 0.4,
        borderColor: COLORS.borderStrong,
        backgroundColor: COLORS.bgLight,
        padding: mm(1),
      }}
    >
      <Svg viewBox="0 0 78 48" width={mm(76)} height={mm(46)}>
        {Object.entries(faceCoords).map(([label, rect]) => (
          <Rect
            key={label}
            x={rect.x}
            y={rect.y}
            width={rect.w}
            height={rect.h}
            fill={COLORS.white}
            stroke={COLORS.borderStrong}
            strokeWidth={0.5}
          />
        ))}
        {damages.slice(0, 12).map((d, idx) => {
          const key = d.face.toUpperCase();
          const box = faceCoords[key] ?? faceCoords.LEFT!;
          const px = box.x + (d.x !== null ? Math.max(0.1, Math.min(0.9, d.x / 100)) : 0.5) * box.w;
          const py = box.y + (d.y !== null ? Math.max(0.1, Math.min(0.9, d.y / 100)) : 0.5) * box.h;
          return (
            <Circle
              key={idx}
              cx={px}
              cy={py}
              r={1.75}
              fill={COLORS.red}
              stroke={COLORS.white}
              strokeWidth={0.3}
            />
          );
        })}
      </Svg>
      <Text
        style={{
          position: 'absolute',
          bottom: mm(0.8),
          right: mm(1.5),
          fontSize: 5.5,
          fontFamily: 'Inter',
          color: COLORS.slateMid,
        }}
      >
        ROOF · FRONT / LEFT / REAR · FLOOR / RIGHT
      </Text>
    </View>
  );
}
