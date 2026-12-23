// Container Charges Statement PDF (CS-... — C1 rule).
// Built strictly from v_visit_charges. NOT a tax invoice.

import { Document, Page, Text, View } from '@react-pdf/renderer';
import { formatIstDateTime } from '@/lib/domain/dates';
import { formatInrFromPaise, roundDivBigInt } from '@/lib/domain/money';
import {
  A4_PORTRAIT,
  AmountInWordsBlock,
  COLORS,
  Footer,
  HeaderStrip,
  InfoTable,
  ensurePdfFonts,
  formatContainerDisplay,
  mm,
  safeText,
} from './parts';
import type { ChargesStatementPdfData } from './types';

export function ChargesStatementDocument({ data }: { data: ChargesStatementPdfData }) {
  ensurePdfFonts();

  let taxableSum = 0n;
  let gstSum = 0n;
  const byBillTo = new Map<string, { label: string; totalPaise: bigint }>();

  for (const line of data.lines) {
    taxableSum += BigInt(line.taxablePaise);
    gstSum += BigInt(line.gstPaise);
    const key = `${line.billTo}:${line.billToName ?? ''}`;
    const prev = byBillTo.get(key) ?? {
      label: line.billToName ? `${line.billToName} (${line.billTo})` : line.billTo.toUpperCase(),
      totalPaise: 0n,
    };
    prev.totalPaise += BigInt(line.totalPaise);
    byBillTo.set(key, prev);
  }

  const rawTotal = taxableSum + gstSum;
  const roundedTotal = roundDivBigInt(rawTotal, 100n) * 100n;
  const roundOff = roundedTotal - rawTotal;

  return (
    <Document title={`Charges Statement ${safeText(data.statementNo)}`}>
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
            title="CHARGES STATEMENT"
            number={data.statementNo}
            copyPill="NOT A TAX INVOICE"
            reprint={data.reprint}
          />

          <View style={{ flexDirection: 'row', gap: mm(4) }}>
            <InfoTable
              title="CONTAINER DETAILS"
              widthMm={91}
              rows={[
                { label: 'Container No', value: formatContainerDisplay(data.containerNo), mono: true, bold: true },
                { label: 'ISO Type', value: safeText(data.isoCode), mono: true },
                { label: 'Shipping Line', value: safeText(data.lineName) },
              ]}
            />
            <InfoTable
              title="VISIT PERIOD (IST)"
              widthMm={91}
              rows={[
                { label: 'Gate In', value: data.inAt ? formatIstDateTime(data.inAt) : '—', mono: true },
                { label: 'Gate Out', value: data.outAt ? formatIstDateTime(data.outAt) : 'Open visit', mono: true },
                { label: 'Dwell Days', value: data.dwellDays !== null ? `${data.dwellDays} day(s)` : '—', mono: true },
              ]}
            />
          </View>

          {/* Lines table: 186 mm */}
          <View style={{ borderWidth: 0.4, borderColor: COLORS.borderStrong }}>
            <View style={{ flexDirection: 'row', height: mm(6.5), backgroundColor: COLORS.navy, alignItems: 'center', paddingHorizontal: mm(1.5) }}>
              <Text style={{ width: mm(8), fontSize: 6.5, fontWeight: 700, color: COLORS.white }}>#</Text>
              <Text style={{ width: mm(42), fontSize: 6.5, fontWeight: 700, color: COLORS.white }}>Charge Head / Tariff</Text>
              <Text style={{ width: mm(14), fontSize: 6.5, fontWeight: 700, color: COLORS.white }}>SAC</Text>
              <Text style={{ width: mm(14), fontSize: 6.5, fontWeight: 700, color: COLORS.white, textAlign: 'right' }}>Qty</Text>
              <Text style={{ width: mm(20), fontSize: 6.5, fontWeight: 700, color: COLORS.white, textAlign: 'right' }}>Rate</Text>
              <Text style={{ width: mm(22), fontSize: 6.5, fontWeight: 700, color: COLORS.white, textAlign: 'right' }}>Taxable</Text>
              <Text style={{ width: mm(18), fontSize: 6.5, fontWeight: 700, color: COLORS.white, textAlign: 'right' }}>GST</Text>
              <Text style={{ width: mm(22), fontSize: 6.5, fontWeight: 700, color: COLORS.white, textAlign: 'right' }}>Total</Text>
              <Text style={{ flex: 1, fontSize: 6.5, fontWeight: 700, color: COLORS.white, textAlign: 'right' }}>Bill To</Text>
            </View>
            {data.lines.length === 0 ? (
              <View style={{ padding: mm(4), alignItems: 'center' }}>
                <Text style={{ fontSize: 8, color: COLORS.slateMid }}>No charges accrued for this visit.</Text>
              </View>
            ) : (
              data.lines.map((line, i) => (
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
                  <View style={{ width: mm(42) }}>
                    <Text style={{ fontSize: 7.5, fontWeight: 600, color: COLORS.navy }}>{safeText(line.chargeCode)}</Text>
                    <Text style={{ fontSize: 6.2, color: COLORS.slateMid }}>{safeText(line.tariffName)}</Text>
                  </View>
                  <Text style={{ width: mm(14), fontSize: 7, fontFamily: 'NotoSansMono' }}>{safeText(line.sac)}</Text>
                  <Text style={{ width: mm(14), fontSize: 7, fontFamily: 'NotoSansMono', textAlign: 'right' }}>{line.qty}</Text>
                  <Text style={{ width: mm(20), fontSize: 7, fontFamily: 'NotoSansMono', textAlign: 'right' }}>{formatInrFromPaise(line.ratePaise)}</Text>
                  <Text style={{ width: mm(22), fontSize: 7, fontFamily: 'NotoSansMono', textAlign: 'right' }}>{formatInrFromPaise(line.taxablePaise)}</Text>
                  <Text style={{ width: mm(18), fontSize: 7, fontFamily: 'NotoSansMono', textAlign: 'right' }}>{formatInrFromPaise(line.gstPaise)}</Text>
                  <Text style={{ width: mm(22), fontSize: 7.2, fontFamily: 'NotoSansMono', fontWeight: 700, textAlign: 'right' }}>{formatInrFromPaise(line.totalPaise)}</Text>
                  <Text style={{ flex: 1, fontSize: 6.5, textAlign: 'right' }}>{safeText(line.billToName ?? line.billTo)}</Text>
                </View>
              ))
            )}
          </View>

          {/* Subtotals by Bill-To + Grand Total */}
          <View style={{ flexDirection: 'row', gap: mm(4) }}>
            <View style={{ width: mm(102), gap: mm(2) }}>
              <View style={{ borderWidth: 0.3, borderColor: COLORS.borderStrong, padding: mm(2.5) }}>
                <Text style={{ fontSize: 7, fontWeight: 700, color: COLORS.slateMid, marginBottom: mm(1) }}>
                  SUBTOTAL BY BILL-TO PARTY
                </Text>
                {Array.from(byBillTo.values()).map((entry) => (
                  <View key={entry.label} style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: mm(0.6) }}>
                    <Text style={{ fontSize: 7.5, color: COLORS.navy }}>{entry.label}</Text>
                    <Text style={{ fontSize: 7.5, fontFamily: 'NotoSansMono', fontWeight: 700 }}>{formatInrFromPaise(entry.totalPaise)}</Text>
                  </View>
                ))}
              </View>
              <View style={{ backgroundColor: COLORS.amberPale, borderWidth: 0.3, borderColor: COLORS.amber, padding: mm(2) }}>
                <Text style={{ fontSize: 6.8, fontWeight: 700, color: COLORS.navy }}>AMOUNT IN WORDS</Text>
                <AmountInWordsBlock paise={roundedTotal} />
                <Text style={{ fontSize: 6.2, color: COLORS.slateMid, marginTop: mm(1) }}>
                  Note: This statement is for reference at Gate Out and is not a GST tax invoice. The same charge lines feed the monthly tax invoice.
                </Text>
              </View>
            </View>

            <View style={{ width: mm(80), borderWidth: 0.4, borderColor: COLORS.borderStrong, padding: mm(2.5), gap: mm(1.2) }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text style={{ fontSize: 8, color: COLORS.slateMid }}>Taxable Subtotal</Text>
                <Text style={{ fontSize: 8, fontFamily: 'NotoSansMono' }}>{formatInrFromPaise(taxableSum)}</Text>
              </View>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text style={{ fontSize: 8, color: COLORS.slateMid }}>Total GST</Text>
                <Text style={{ fontSize: 8, fontFamily: 'NotoSansMono' }}>{formatInrFromPaise(gstSum)}</Text>
              </View>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text style={{ fontSize: 8, color: COLORS.slateMid }}>Round-off</Text>
                <Text style={{ fontSize: 8, fontFamily: 'NotoSansMono' }}>{formatInrFromPaise(roundOff)}</Text>
              </View>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 0.6, borderTopColor: COLORS.navy, paddingTop: mm(1.5) }}>
                <Text style={{ fontSize: 10, fontWeight: 700, color: COLORS.navy }}>Grand Total</Text>
                <Text style={{ fontSize: 10.5, fontFamily: 'NotoSansMono', fontWeight: 700, color: COLORS.navy }}>
                  {formatInrFromPaise(roundedTotal)}
                </Text>
              </View>
            </View>
          </View>
        </View>

        <Footer header={data.header} widthMm={186} computerGeneratedNote />
      </Page>
    </Document>
  );
}
