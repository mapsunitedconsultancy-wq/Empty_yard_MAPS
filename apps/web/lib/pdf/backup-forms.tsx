// Blank paper Gate Pass (Driver Copy), blank EIR, and Free Slots per block PDF for Continuity Packs.
// Shared HeaderStrip + Footer from lib/pdf/parts (mm on A4).

import { Document, Page, Text, View } from '@react-pdf/renderer';
import { formatBackupNumber, type BackupRangesMap } from '@/lib/domain/continuity';
import { formatIstDateTime } from '@/lib/domain/dates';
import {
  A4_PORTRAIT,
  COLORS,
  Footer,
  HeaderStrip,
  ensurePdfFonts,
  mm,
} from './parts';
import type { DepotPrintHeader } from './types';

export interface FreeSlotBlockPage {
  blockCode: string;
  blockName: string;
  sizeFt: number;
  freeSlots: string[];
}

export interface BackupFormsPdfData {
  header: DepotPrintHeader;
  packId: string;
  madeAtIso: string;
  ranges: BackupRangesMap;
  freeBlocks: FreeSlotBlockPage[];
  /** Limit forms per doc for fast generation / PDF tests; full pack prints all numbers in range. */
  maxFormsPerType?: number;
}

function WriteInBox({ label, widthMm, heightMm = 11 }: { label: string; widthMm: number; heightMm?: number }) {
  return (
    <View
      style={{
        width: mm(widthMm),
        height: mm(heightMm),
        borderWidth: 0.4,
        borderColor: COLORS.border,
        padding: mm(1.5),
      }}
    >
      <Text style={{ fontSize: 6.2, color: COLORS.slateMid }}>{label}</Text>
    </View>
  );
}

function BlankFormPage({
  header,
  title,
  number,
  copyPill,
  madeAtIso,
}: {
  header: DepotPrintHeader;
  title: string;
  number: string;
  copyPill: string;
  madeAtIso: string;
}) {
  return (
    <Page
      size={A4_PORTRAIT}
      style={{
        fontFamily: 'Inter',
        backgroundColor: COLORS.white,
        padding: mm(10),
        justifyContent: 'space-between',
      }}
    >
      <View style={{ width: mm(190), gap: mm(3) }}>
        <HeaderStrip
          header={header}
          widthMm={190}
          title={title}
          number={number}
          subtitleDate={madeAtIso}
          copyPill={copyPill}
        />
        <Text style={{ fontSize: 7.5, color: '#B45309', fontWeight: 700 }}>
          BACKUP PAPER FORM — Fill carefully and enter into Backup → Import backup sheet when software is back.
        </Text>

        <View style={{ flexDirection: 'row', gap: mm(2) }}>
          <WriteInBox label="DATE (DD-MM-YYYY)" widthMm={46} />
          <WriteInBox label="TIME (24h HH:MM IST)" widthMm={46} />
          <WriteInBox label="GATE / LANE" widthMm={46} />
          <WriteInBox label="RELEASE ORDER NO (IF OUT)" widthMm={46} />
        </View>
        <View style={{ flexDirection: 'row', gap: mm(2) }}>
          <WriteInBox label="CONTAINER NO (11 CHARS — CHECK DIGIT)" widthMm={94} heightMm={13} />
          <WriteInBox label="SIZE / TYPE (e.g. 22G1 / 45G1)" widthMm={46} heightMm={13} />
          <WriteInBox label="SHIPPING LINE" widthMm={46} heightMm={13} />
        </View>
        <View style={{ flexDirection: 'row', gap: mm(2) }}>
          <WriteInBox label="TRUCK NO" widthMm={62} />
          <WriteInBox label="DRIVER NAME" widthMm={62} />
          <WriteInBox label="DRIVER MOBILE (10 DIGITS)" widthMm={62} />
        </View>
        <View style={{ flexDirection: 'row', gap: mm(2) }}>
          <WriteInBox label="GRADE (A / B / C / D)" widthMm={46} />
          <WriteInBox label="CONDITION (Sound / Damaged)" widthMm={46} />
          <WriteInBox label="SEAL NO" widthMm={46} />
          <WriteInBox label="YARD SLOT & TIER" widthMm={46} />
        </View>
        <View style={{ flexDirection: 'row', gap: mm(2) }}>
          <WriteInBox label="TRANSPORTER / PARTY" widthMm={94} />
          <WriteInBox label="LOLO CASH RS & RECEIPT NO (IF PAID)" widthMm={94} />
        </View>
        <WriteInBox label="REMARKS / DAMAGES (FACE, CODE, SIZE CM)" widthMm={190} heightMm={32} />

        <View style={{ flexDirection: 'row', gap: mm(4), marginTop: mm(6) }}>
          <WriteInBox label="DRIVER SIGNATURE" widthMm={60} heightMm={20} />
          <WriteInBox label="SURVEYOR SIGNATURE" widthMm={60} heightMm={20} />
          <WriteInBox label="GATE CLERK / SUPERVISOR" widthMm={62} heightMm={20} />
        </View>
      </View>

      <Footer header={header} widthMm={190} />
    </Page>
  );
}

export function BackupFormsDocument({ data }: { data: BackupFormsPdfData }) {
  ensurePdfFonts();
  const limit = data.maxFormsPerType ?? 100;
  const pages: React.ReactElement[] = [];

  const gpIn = data.ranges.GP_IN;
  if (gpIn) {
    const end = Math.min(gpIn.to, gpIn.from + limit - 1);
    for (let n = gpIn.from; n <= end; n += 1) {
      pages.push(
        <BlankFormPage
          key={`gpin-${n}`}
          header={data.header}
          title="GATE PASS — IN (BACKUP)"
          number={formatBackupNumber('GP_IN', n)}
          copyPill="DRIVER COPY"
          madeAtIso={data.madeAtIso}
        />
      );
    }
  }

  const eirIn = data.ranges.EIR_IN;
  if (eirIn) {
    const end = Math.min(eirIn.to, eirIn.from + limit - 1);
    for (let n = eirIn.from; n <= end; n += 1) {
      pages.push(
        <BlankFormPage
          key={`eirin-${n}`}
          header={data.header}
          title="EIR — IN (BACKUP)"
          number={formatBackupNumber('EIR_IN', n)}
          copyPill="YARD COPY"
          madeAtIso={data.madeAtIso}
        />
      );
    }
  }

  const gpOut = data.ranges.GP_OUT;
  if (gpOut) {
    const end = Math.min(gpOut.to, gpOut.from + limit - 1);
    for (let n = gpOut.from; n <= end; n += 1) {
      pages.push(
        <BlankFormPage
          key={`gpout-${n}`}
          header={data.header}
          title="GATE PASS — OUT (BACKUP)"
          number={formatBackupNumber('GP_OUT', n)}
          copyPill="DRIVER COPY"
          madeAtIso={data.madeAtIso}
        />
      );
    }
  }

  const eirOut = data.ranges.EIR_OUT;
  if (eirOut) {
    const end = Math.min(eirOut.to, eirOut.from + limit - 1);
    for (let n = eirOut.from; n <= end; n += 1) {
      pages.push(
        <BlankFormPage
          key={`eirout-${n}`}
          header={data.header}
          title="EIR — OUT (BACKUP)"
          number={formatBackupNumber('EIR_OUT', n)}
          copyPill="YARD COPY"
          madeAtIso={data.madeAtIso}
        />
      );
    }
  }

  // Free Slots sheet: one A4 page per block
  for (const blk of data.freeBlocks) {
    pages.push(
      <Page
        key={`slots-${blk.blockCode}`}
        size={A4_PORTRAIT}
        style={{
          fontFamily: 'Inter',
          backgroundColor: COLORS.white,
          padding: mm(10),
          justifyContent: 'space-between',
        }}
      >
        <View style={{ width: mm(190), gap: mm(3) }}>
          <HeaderStrip
            header={data.header}
            widthMm={190}
            title={`FREE SLOTS — BLOCK ${blk.blockCode}`}
            number={`${blk.freeSlots.length} FREE`}
            subtitleDate={data.madeAtIso}
            copyPill={`${blk.sizeFt} FT`}
          />
          <Text style={{ fontSize: 8, color: COLORS.slateMid }}>
            {blk.blockName} · Snapshot taken {formatIstDateTime(data.madeAtIso)} IST. Tick each slot when assigned during downtime.
          </Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: mm(2) }}>
            {blk.freeSlots.length === 0 ? (
              <Text style={{ fontSize: 9, color: COLORS.slateMid }}>No free slots in this block at pack time.</Text>
            ) : (
              blk.freeSlots.map((slotCode) => (
                <View
                  key={slotCode}
                  style={{
                    width: mm(30),
                    borderWidth: 0.4,
                    borderColor: COLORS.border,
                    paddingVertical: mm(2),
                    paddingHorizontal: mm(2),
                  }}
                >
                  <Text style={{ fontSize: 8, fontFamily: 'NotoSansMono', fontWeight: 700, color: COLORS.navy }}>
                    [ ] {slotCode}
                  </Text>
                </View>
              ))
            )}
          </View>
        </View>
        <Footer header={data.header} widthMm={190} />
      </Page>
    );
  }

  return <Document title={`Backup Paper Forms ${data.packId.slice(0, 8)}`}>{pages}</Document>;
}
