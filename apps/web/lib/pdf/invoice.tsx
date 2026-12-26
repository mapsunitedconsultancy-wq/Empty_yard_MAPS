// GST Tax Invoice, Cash Invoice & Credit Note PDF template.
// Portrait A4, margins 12 mm, content 186 mm. Multi-page safe with repeated header & "Continued…".

import { Document, Page, Text, View } from '@react-pdf/renderer';
import { formatIstDate } from '@/lib/domain/dates';
import { formatInrFromPaise } from '@/lib/domain/money';
import {
  A4_PORTRAIT,
  AmountInWordsBlock,
  COLORS,
  Footer,
  HeaderStrip,
  QrBlock,
  SignatureBox,
  ensurePdfFonts,
  mm,
  safeText,
} from './parts';
import type { TaxInvoicePdfData } from './types';

export function TaxInvoiceDocument({ data }: { data: TaxInvoicePdfData }) {
  ensurePdfFonts();
  const isIntra = data.cgstPaise > 0 || data.sgstPaise > 0 || data.igstPaise === 0;
  const docTitle =
    data.kind === 'credit_note'
      ? 'CREDIT NOTE'
      : data.kind === 'cash'
        ? 'CASH INVOICE'
        : 'TAX INVOICE';

  const sacMap = new Map<
    string,
    { taxable: bigint; cgst: bigint; sgst: bigint; igst: bigint; total: bigint }
  >();
  for (const line of data.lines) {
    const prev = sacMap.get(line.sac) ?? {
      taxable: 0n,
      cgst: 0n,
      sgst: 0n,
      igst: 0n,
      total: 0n,
    };
    prev.taxable += BigInt(line.taxablePaise);
    prev.cgst += BigInt(line.cgstPaise);
    prev.sgst += BigInt(line.sgstPaise);
    prev.igst += BigInt(line.igstPaise);
    prev.total += BigInt(line.totalPaise);
    sacMap.set(line.sac, prev);
  }

  return (
    <Document title={`${docTitle} ${safeText(data.number)}`}>
      <Page
        size={A4_PORTRAIT}
        style={{
          fontFamily: 'Inter',
          backgroundColor: COLORS.white,
          padding: mm(12),
        }}
      >
        <View fixed style={{ marginBottom: mm(3) }}>
          <HeaderStrip
            header={data.header}
            widthMm={186}
            title={docTitle}
            number={data.number}
            subtitleDate={data.finalisedAt}
            copyPill="ORIGINAL FOR RECIPIENT"
            reprint={data.reprint}
            verifyQrValue={data.irn ? data.irn.slice(0, 64) : `${data.number}|${data.fy}`}
          />
        </View>

        {/* 3 Party / Detail Boxes: 3 x 60 mm + 2 gaps of 3 mm = 186 mm */}
        <View style={{ width: mm(186), flexDirection: 'row', gap: mm(3), marginBottom: mm(3) }}>
          <View style={{ width: mm(60), minHeight: mm(26), borderWidth: 0.4, borderColor: COLORS.borderStrong, padding: mm(2) }}>
            <Text style={{ fontSize: 6.5, fontWeight: 700, color: COLORS.slateMid }}>SUPPLIER</Text>
            <Text style={{ fontSize: 8.5, fontWeight: 700, marginTop: mm(0.6) }}>{safeText(data.header.companyName)}</Text>
            <Text style={{ fontSize: 6.8, color: COLORS.slateMid, marginTop: mm(0.4) }}>{safeText(data.header.address)}</Text>
            <Text style={{ fontSize: 6.8, fontFamily: 'NotoSansMono', marginTop: mm(0.6) }}>GSTIN: {safeText(data.header.gstin)}</Text>
            <Text style={{ fontSize: 6.8, fontFamily: 'NotoSansMono' }}>State Code: {safeText(data.header.stateCode)}</Text>
          </View>

          <View style={{ width: mm(60), minHeight: mm(26), borderWidth: 0.4, borderColor: COLORS.borderStrong, padding: mm(2) }}>
            <Text style={{ fontSize: 6.5, fontWeight: 700, color: COLORS.slateMid }}>BILL TO</Text>
            <Text style={{ fontSize: 8.5, fontWeight: 700, marginTop: mm(0.6) }}>{safeText(data.buyerName)}</Text>
            <Text style={{ fontSize: 6.8, color: COLORS.slateMid, marginTop: mm(0.4) }}>{safeText(data.buyerAddress)}</Text>
            <Text style={{ fontSize: 6.8, fontFamily: 'NotoSansMono', marginTop: mm(0.6) }}>GSTIN: {safeText(data.buyerGstin)}</Text>
            <Text style={{ fontSize: 6.8, fontFamily: 'NotoSansMono' }}>POS / State: {safeText(data.placeOfSupply)} / {safeText(data.buyerStateCode)}</Text>
          </View>

          <View style={{ width: mm(60), minHeight: mm(26), borderWidth: 0.4, borderColor: COLORS.borderStrong, padding: mm(2) }}>
            <Text style={{ fontSize: 6.5, fontWeight: 700, color: COLORS.slateMid }}>INVOICE DETAILS</Text>
            <Text style={{ fontSize: 7.2, fontFamily: 'NotoSansMono', marginTop: mm(0.6) }}>No: {safeText(data.number)}</Text>
            <Text style={{ fontSize: 6.8, fontFamily: 'NotoSansMono' }}>FY: {safeText(data.fy)} · RCM: No</Text>
            <Text style={{ fontSize: 6.8, fontFamily: 'NotoSansMono' }}>Date: {data.finalisedAt ? formatIstDate(data.finalisedAt) : 'Draft'}</Text>
            <Text style={{ fontSize: 6.8, fontFamily: 'NotoSansMono' }}>Due: {data.dueDate ? formatIstDate(data.dueDate) : '—'}</Text>
            <Text style={{ fontSize: 6.5, fontFamily: 'NotoSansMono' }}>
              Period: {data.periodFrom ? formatIstDate(data.periodFrom) : '—'} – {data.periodTo ? formatIstDate(data.periodTo) : '—'}
            </Text>
          </View>
        </View>

        {/* Line items table: 186 mm */}
        <View style={{ width: mm(186), borderWidth: 0.4, borderColor: COLORS.borderStrong, marginBottom: mm(3) }}>
          <View
            fixed
            style={{
              height: mm(7),
              backgroundColor: COLORS.navy,
              flexDirection: 'row',
              alignItems: 'center',
              paddingHorizontal: mm(1),
            }}
          >
            <Text style={{ width: mm(8), fontSize: 6.8, fontWeight: 700, color: COLORS.white }}>S.No</Text>
            <Text style={{ width: mm(62), fontSize: 6.8, fontWeight: 700, color: COLORS.white }}>Description</Text>
            <Text style={{ width: mm(14), fontSize: 6.8, fontWeight: 700, color: COLORS.white }}>SAC</Text>
            <Text style={{ width: mm(12), fontSize: 6.8, fontWeight: 700, color: COLORS.white, textAlign: 'right' }}>Qty</Text>
            <Text style={{ width: mm(18), fontSize: 6.8, fontWeight: 700, color: COLORS.white, textAlign: 'right' }}>Rate</Text>
            <Text style={{ width: mm(24), fontSize: 6.8, fontWeight: 700, color: COLORS.white, textAlign: 'right' }}>Taxable</Text>
            {isIntra ? (
              <>
                <Text style={{ width: mm(23), fontSize: 6.8, fontWeight: 700, color: COLORS.white, textAlign: 'right' }}>CGST</Text>
                <Text style={{ flex: 1, fontSize: 6.8, fontWeight: 700, color: COLORS.white, textAlign: 'right' }}>SGST</Text>
              </>
            ) : (
              <Text style={{ flex: 1, fontSize: 6.8, fontWeight: 700, color: COLORS.white, textAlign: 'right' }}>IGST</Text>
            )}
          </View>

          {data.lines.map((line, i) => (
            <View
              key={i}
              wrap={false}
              style={{
                minHeight: mm(7.5),
                flexDirection: 'row',
                alignItems: 'center',
                paddingHorizontal: mm(1),
                paddingVertical: mm(0.8),
                borderTopWidth: 0.2,
                borderTopColor: COLORS.border,
                backgroundColor: i % 2 === 1 ? COLORS.bgLight : COLORS.white,
              }}
            >
              <Text style={{ width: mm(8), fontSize: 7, fontFamily: 'NotoSansMono' }}>{i + 1}</Text>
              <View style={{ width: mm(62) }}>
                <Text style={{ fontSize: 7.5, color: COLORS.navy }}>{safeText(line.description)}</Text>
                {line.quotedPaise ? (
                  <Text style={{ fontSize: 6.2, color: COLORS.slateMid }}>
                    Quoted {formatInrFromPaise(line.quotedPaise, { showDecimals: false })} (excl. GST)
                  </Text>
                ) : line.tariffName ? (
                  <Text style={{ fontSize: 6.2, color: COLORS.slateMid }}>{line.tariffName}</Text>
                ) : null}
              </View>
              <Text style={{ width: mm(14), fontSize: 7, fontFamily: 'NotoSansMono' }}>{safeText(line.sac)}</Text>
              <Text style={{ width: mm(12), fontSize: 7, fontFamily: 'NotoSansMono', textAlign: 'right' }}>{line.qty}</Text>
              <Text style={{ width: mm(18), fontSize: 7, fontFamily: 'NotoSansMono', textAlign: 'right' }}>{formatInrFromPaise(line.ratePaise)}</Text>
              <Text style={{ width: mm(24), fontSize: 7, fontFamily: 'NotoSansMono', textAlign: 'right' }}>{formatInrFromPaise(line.taxablePaise)}</Text>
              {isIntra ? (
                <>
                  <Text style={{ width: mm(23), fontSize: 7, fontFamily: 'NotoSansMono', textAlign: 'right' }}>{formatInrFromPaise(line.cgstPaise)}</Text>
                  <Text style={{ flex: 1, fontSize: 7, fontFamily: 'NotoSansMono', textAlign: 'right' }}>{formatInrFromPaise(line.sgstPaise)}</Text>
                </>
              ) : (
                <Text style={{ flex: 1, fontSize: 7, fontFamily: 'NotoSansMono', textAlign: 'right' }}>{formatInrFromPaise(line.igstPaise)}</Text>
              )}
            </View>
          ))}
        </View>

        {/* HSN/SAC Summary */}
        {sacMap.size > 0 && (
          <View wrap={false} style={{ width: mm(186), borderWidth: 0.4, borderColor: COLORS.borderStrong, marginBottom: mm(3) }}>
            <View style={{ flexDirection: 'row', backgroundColor: '#E2E8F0', height: mm(5), alignItems: 'center', paddingHorizontal: mm(1.5) }}>
              <Text style={{ width: mm(26), fontSize: 6.5, fontWeight: 700 }}>SAC Summary</Text>
              <Text style={{ width: mm(38), fontSize: 6.5, fontWeight: 700, textAlign: 'right' }}>Taxable</Text>
              <Text style={{ width: mm(36), fontSize: 6.5, fontWeight: 700, textAlign: 'right' }}>CGST</Text>
              <Text style={{ width: mm(36), fontSize: 6.5, fontWeight: 700, textAlign: 'right' }}>SGST</Text>
              <Text style={{ width: mm(26), fontSize: 6.5, fontWeight: 700, textAlign: 'right' }}>IGST</Text>
              <Text style={{ flex: 1, fontSize: 6.5, fontWeight: 700, textAlign: 'right' }}>Total</Text>
            </View>
            {Array.from(sacMap.entries()).map(([sac, sums]) => (
              <View key={sac} style={{ flexDirection: 'row', height: mm(5.5), alignItems: 'center', paddingHorizontal: mm(1.5), borderTopWidth: 0.2, borderTopColor: COLORS.border }}>
                <Text style={{ width: mm(26), fontSize: 7, fontFamily: 'NotoSansMono' }}>{sac}</Text>
                <Text style={{ width: mm(38), fontSize: 7, fontFamily: 'NotoSansMono', textAlign: 'right' }}>{formatInrFromPaise(sums.taxable)}</Text>
                <Text style={{ width: mm(36), fontSize: 7, fontFamily: 'NotoSansMono', textAlign: 'right' }}>{formatInrFromPaise(sums.cgst)}</Text>
                <Text style={{ width: mm(36), fontSize: 7, fontFamily: 'NotoSansMono', textAlign: 'right' }}>{formatInrFromPaise(sums.sgst)}</Text>
                <Text style={{ width: mm(26), fontSize: 7, fontFamily: 'NotoSansMono', textAlign: 'right' }}>{formatInrFromPaise(sums.igst)}</Text>
                <Text style={{ flex: 1, fontSize: 7, fontFamily: 'NotoSansMono', fontWeight: 700, textAlign: 'right' }}>{formatInrFromPaise(sums.total)}</Text>
              </View>
            ))}
          </View>
        )}

        {/* Totals & Amount in Words */}
        <View wrap={false} style={{ width: mm(186), flexDirection: 'row', gap: mm(3), marginBottom: mm(3) }}>
          <View style={{ width: mm(103), borderWidth: 0.3, borderColor: COLORS.borderStrong, padding: mm(2.5), gap: mm(1.5) }}>
            <View>
              <Text style={{ fontSize: 6.5, fontWeight: 700, color: COLORS.slateMid }}>AMOUNT IN WORDS</Text>
              <AmountInWordsBlock paise={data.totalPaise} />
            </View>
            <View style={{ borderTopWidth: 0.2, borderTopColor: COLORS.border, paddingTop: mm(1) }}>
              <Text style={{ fontSize: 6.5, fontWeight: 700, color: COLORS.slateMid }}>BANK DETAILS</Text>
              <Text style={{ fontSize: 6.8, fontFamily: 'NotoSansMono' }}>
                {safeText(data.header.bankDetails ?? 'Configured in depot settings')}
              </Text>
            </View>
          </View>

          <View style={{ width: mm(80), borderWidth: 0.4, borderColor: COLORS.borderStrong, padding: mm(2.5), gap: mm(1) }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <Text style={{ fontSize: 8, color: COLORS.slateMid }}>Taxable Value</Text>
              <Text style={{ fontSize: 8, fontFamily: 'NotoSansMono' }}>{formatInrFromPaise(data.taxablePaise)}</Text>
            </View>
            {isIntra ? (
              <>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <Text style={{ fontSize: 8, color: COLORS.slateMid }}>CGST</Text>
                  <Text style={{ fontSize: 8, fontFamily: 'NotoSansMono' }}>{formatInrFromPaise(data.cgstPaise)}</Text>
                </View>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                  <Text style={{ fontSize: 8, color: COLORS.slateMid }}>SGST</Text>
                  <Text style={{ fontSize: 8, fontFamily: 'NotoSansMono' }}>{formatInrFromPaise(data.sgstPaise)}</Text>
                </View>
              </>
            ) : (
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text style={{ fontSize: 8, color: COLORS.slateMid }}>IGST</Text>
                <Text style={{ fontSize: 8, fontFamily: 'NotoSansMono' }}>{formatInrFromPaise(data.igstPaise)}</Text>
              </View>
            )}
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <Text style={{ fontSize: 8, color: COLORS.slateMid }}>Round-off</Text>
              <Text style={{ fontSize: 8, fontFamily: 'NotoSansMono' }}>{formatInrFromPaise(data.roundOffPaise)}</Text>
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 0.6, borderTopColor: COLORS.navy, paddingTop: mm(1.2) }}>
              <Text style={{ fontSize: 10.5, fontWeight: 700, color: COLORS.navy }}>Grand Total</Text>
              <Text style={{ fontSize: 11, fontFamily: 'NotoSansMono', fontWeight: 700, color: COLORS.navy }}>
                {formatInrFromPaise(data.totalPaise)}
              </Text>
            </View>
          </View>
        </View>

        {/* e-Invoice IRN QR when present */}
        {data.irn && (
          <View
            wrap={false}
            style={{
              width: mm(186),
              flexDirection: 'row',
              alignItems: 'center',
              gap: mm(4),
              borderWidth: 0.4,
              borderColor: COLORS.green,
              backgroundColor: COLORS.greenPale,
              padding: mm(2.5),
              marginBottom: mm(3),
            }}
          >
            <QrBlock value={data.signedQr || data.irn} sizeMm={35} />
            <View style={{ flex: 1, gap: mm(1) }}>
              <Text style={{ fontSize: 8, fontWeight: 700, color: COLORS.green }}>e-INVOICE (IRP ACKNOWLEDGED)</Text>
              <Text style={{ fontSize: 6.8, fontFamily: 'NotoSansMono' }}>IRN: {data.irn}</Text>
              <Text style={{ fontSize: 7, fontFamily: 'NotoSansMono' }}>Ack No: {safeText(data.ackNo)}</Text>
              <Text style={{ fontSize: 7, fontFamily: 'NotoSansMono' }}>Ack Date: {safeText(data.ackAt)}</Text>
            </View>
          </View>
        )}

        {/* Terms & Authorised Signatory */}
        <View wrap={false} style={{ width: mm(186), flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: mm(2) }}>
          <View style={{ width: mm(112) }}>
            <Text style={{ fontSize: 6.8, fontWeight: 700, color: COLORS.slateMid }}>TERMS &amp; CONDITIONS</Text>
            <Text style={{ fontSize: 6.5, color: COLORS.slateMid, marginTop: mm(0.8) }}>
              1. Interest @ 18% p.a. applies on overdue balances after the due date.{'\n'}
              2. Subject to local depot jurisdiction only. E.&amp;O.E.
            </Text>
          </View>
          <SignatureBox
            label={`For ${safeText(data.header.companyName)}`}
            name="Authorised Signatory"
            widthMm={64}
            heightMm={20}
          />
        </View>

        <View fixed style={{ marginTop: 'auto', paddingTop: mm(3) }}>
          <Text
            style={{ fontSize: 6.5, color: COLORS.slateMid, textAlign: 'right', marginBottom: mm(1) }}
            render={({ pageNumber, totalPages }) => (pageNumber < totalPages ? 'Continued…' : '')}
          />
          <Footer header={data.header} widthMm={186} computerGeneratedNote />
        </View>
      </Page>
    </Document>
  );
}
