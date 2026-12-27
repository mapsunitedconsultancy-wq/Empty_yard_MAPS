// M&R Repair Estimate PDF (EST-...).

import { Document, Page, Text, View } from '@react-pdf/renderer';
import { formatIstDateTime } from '@/lib/domain/dates';
import { formatInrFromPaise } from '@/lib/domain/money';
import {
  formatApprovalRefLabel,
  formatDamageCodeLabel,
  formatRepairMethodLabel,
} from '@/lib/domain/mr-price';
import {
  A4_PORTRAIT,
  AmountInWordsBlock,
  COLORS,
  Footer,
  HeaderStrip,
  InfoTable,
  SignatureBox,
  ensurePdfFonts,
  formatContainerDisplay,
  mm,
  safeText,
} from './parts';
import type { EstimatePdfData } from './types';

export function EstimateDocument({ data }: { data: EstimatePdfData }) {
  ensurePdfFonts();
  const byPayer = new Map<string, bigint>();
  for (const line of data.lines) {
    byPayer.set(line.payer, (byPayer.get(line.payer) ?? 0n) + BigInt(line.lineTotalPaise));
  }

  return (
    <Document title={`Estimate ${safeText(data.estimateNo)}`}>
      <Page
        size={A4_PORTRAIT}
        style={{
          fontFamily: 'Inter',
          backgroundColor: COLORS.white,
          padding: mm(12),
          justifyContent: 'space-between',
        }}
      >
        <View style={{ width: mm(186), gap: mm(3) }}>
          <HeaderStrip
            header={data.header}
            widthMm={186}
            title="M&R REPAIR ESTIMATE"
            number={data.estimateNo}
            subtitleDate={data.sentAt}
            copyPill={data.status.toUpperCase()}
            reprint={data.reprint}
          />

          <View style={{ flexDirection: 'row', gap: mm(4) }}>
            <InfoTable
              title="CONTAINER & PARTY"
              widthMm={91}
              rows={[
                { label: 'Container No', value: formatContainerDisplay(data.containerNo), mono: true, bold: true },
                { label: 'ISO Type', value: safeText(data.isoCode), mono: true },
                { label: 'Bill-To / Line', value: safeText(data.partyName) },
              ]}
            />
            <InfoTable
              title="ESTIMATE TOTALS (EXCL. GST)"
              widthMm={91}
              rows={[
                { label: 'Quoted Price', value: formatInrFromPaise(data.quotedPaise ?? data.totalPaise), mono: true, bold: true },
                ...(data.lineOfferPaise ? [{ label: "Line's Price", value: formatInrFromPaise(data.lineOfferPaise), mono: true }] : []),
                ...(data.counterPaise ? [{ label: 'Our Counter', value: formatInrFromPaise(data.counterPaise), mono: true }] : []),
                {
                  label: data.priceLocked ? 'Final Price (LOCKED)' : 'Approved Amt',
                  value: formatInrFromPaise(data.finalPaise ?? data.approvedPaise),
                  mono: true,
                  bold: Boolean(data.priceLocked),
                },
                { label: 'Approval Ref', value: formatApprovalRefLabel(data.approvalRef, data.finalTypedBy) },
                { label: 'Decided At', value: data.decidedAt ? `${formatIstDateTime(data.decidedAt)} IST` : 'Pending', mono: true },
              ]}
            />
          </View>

          <View style={{ borderWidth: 0.4, borderColor: COLORS.borderStrong }}>
            <View style={{ flexDirection: 'row', height: mm(6.5), backgroundColor: COLORS.navy, alignItems: 'center', paddingHorizontal: mm(1.5) }}>
              <Text style={{ width: mm(8), fontSize: 6.5, fontWeight: 700, color: COLORS.white }}>#</Text>
              <Text style={{ width: mm(18), fontSize: 6.5, fontWeight: 700, color: COLORS.white }}>Loc.</Text>
              <Text style={{ width: mm(38), fontSize: 6.5, fontWeight: 700, color: COLORS.white }}>Comp / Dmg / Method</Text>
              <Text style={{ width: mm(12), fontSize: 6.5, fontWeight: 700, color: COLORS.white, textAlign: 'right' }}>Hrs</Text>
              <Text style={{ width: mm(24), fontSize: 6.5, fontWeight: 700, color: COLORS.white, textAlign: 'right' }}>Labour</Text>
              <Text style={{ width: mm(24), fontSize: 6.5, fontWeight: 700, color: COLORS.white, textAlign: 'right' }}>Material</Text>
              <Text style={{ width: mm(24), fontSize: 6.5, fontWeight: 700, color: COLORS.white, textAlign: 'right' }}>Line Total</Text>
              <Text style={{ width: mm(16), fontSize: 6.5, fontWeight: 700, color: COLORS.white, textAlign: 'right' }}>Payer</Text>
              <Text style={{ flex: 1, fontSize: 6.5, fontWeight: 700, color: COLORS.white, textAlign: 'right' }}>Status</Text>
            </View>
            {data.lines.length === 0 ? (
              <View style={{ padding: mm(4), alignItems: 'center' }}>
                <Text style={{ fontSize: 8, color: COLORS.slateMid }}>No repair lines recorded.</Text>
              </View>
            ) : (
              data.lines.map((l, i) => (
                <View
                  key={i}
                  wrap={false}
                  style={{
                    flexDirection: 'row',
                    minHeight: mm(7),
                    alignItems: 'center',
                    paddingHorizontal: mm(1.5),
                    paddingVertical: mm(0.8),
                    borderTopWidth: 0.2,
                    borderTopColor: COLORS.border,
                    backgroundColor: i % 2 === 1 ? COLORS.bgLight : COLORS.white,
                  }}
                >
                  <Text style={{ width: mm(8), fontSize: 7, fontFamily: 'NotoSansMono' }}>{i + 1}</Text>
                  <Text style={{ width: mm(18), fontSize: 7, fontFamily: 'NotoSansMono', fontWeight: 700 }}>{safeText(l.locationCode)}</Text>
                  <Text style={{ width: mm(38), fontSize: 6.6 }}>{`${safeText(l.component)} / ${formatDamageCodeLabel(l.damageCode)} / ${formatRepairMethodLabel(l.methodCode)}`}</Text>
                  <Text style={{ width: mm(12), fontSize: 7, fontFamily: 'NotoSansMono', textAlign: 'right' }}>{l.labourHrs}</Text>
                  <Text style={{ width: mm(24), fontSize: 7, fontFamily: 'NotoSansMono', textAlign: 'right' }}>{formatInrFromPaise(l.labourPaise)}</Text>
                  <Text style={{ width: mm(24), fontSize: 7, fontFamily: 'NotoSansMono', textAlign: 'right' }}>{formatInrFromPaise(l.materialPaise)}</Text>
                  <Text style={{ width: mm(24), fontSize: 7.2, fontFamily: 'NotoSansMono', fontWeight: 700, textAlign: 'right' }}>{formatInrFromPaise(l.lineTotalPaise)}</Text>
                  <Text style={{ width: mm(16), fontSize: 6.8, textAlign: 'right' }}>{l.payer.toUpperCase()}</Text>
                  <Text style={{ flex: 1, fontSize: 6.5, textAlign: 'right' }}>{l.lineStatus}</Text>
                </View>
              ))
            )}
          </View>

          <View style={{ flexDirection: 'row', gap: mm(4) }}>
            <View style={{ width: mm(102), borderWidth: 0.3, borderColor: COLORS.borderStrong, padding: mm(2.5), gap: mm(1) }}>
              <Text style={{ fontSize: 7, fontWeight: 700, color: COLORS.slateMid }}>PAYER BREAKDOWN</Text>
              {Array.from(byPayer.entries()).map(([payer, sum]) => (
                <View key={payer} style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <Text style={{ fontSize: 7.5 }}>{payer.toUpperCase()}</Text>
                  <Text style={{ fontSize: 7.5, fontFamily: 'NotoSansMono', fontWeight: 700 }}>{formatInrFromPaise(sum)}</Text>
                </View>
              ))}
              <View style={{ marginTop: mm(1), borderTopWidth: 0.3, borderTopColor: COLORS.border, paddingTop: mm(1) }}>
                <AmountInWordsBlock paise={data.finalPaise ?? data.totalPaise} />
              </View>
            </View>
            <View style={{ width: mm(80), flexDirection: 'row', gap: mm(4) }}>
              <SignatureBox label="Line Surveyor" name={data.approvalRef?.toUpperCase() === 'AUTO_LIMIT' ? 'Auto-approved' : data.approvalRef} widthMm={38} heightMm={22} />
              <SignatureBox label="Depot Manager" name={data.header.generatedBy} widthMm={38} heightMm={22} />
            </View>
          </View>
        </View>

        <Footer header={data.header} widthMm={186} computerGeneratedNote />
      </Page>
    </Document>
  );
}
