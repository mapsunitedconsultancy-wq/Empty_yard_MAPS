// Release Order Copy PDF template.

import { Document, Page, Text, View } from '@react-pdf/renderer';
import { formatIstDate } from '@/lib/domain/dates';
import {
  A4_PORTRAIT,
  COLORS,
  Footer,
  HeaderStrip,
  InfoTable,
  SignatureBox,
  ensurePdfFonts,
  formatContainerDisplay,
  formatSlotWithLongForm,
  mm,
  safeText,
} from './parts';
import type { ReleaseOrderPdfData } from './types';

export function ReleaseOrderDocument({ data }: { data: ReleaseOrderPdfData }) {
  ensurePdfFonts();
  const totalQty = data.lines.reduce((sum, l) => sum + l.qty, 0);
  const totalIssued = data.lines.reduce((sum, l) => sum + l.issued, 0);

  return (
    <Document title={`Release Order ${safeText(data.number)}`}>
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
            title="RELEASE ORDER"
            number={data.number}
            copyPill={data.status.toUpperCase()}
            reprint={data.reprint}
          />

          <View style={{ flexDirection: 'row', gap: mm(4) }}>
            <InfoTable
              title="ORDER & PARTY"
              widthMm={91}
              rows={[
                { label: 'RO Number', value: safeText(data.number), mono: true, bold: true },
                { label: 'Booking No', value: safeText(data.bookingNo), mono: true },
                { label: 'Shipping Line', value: safeText(data.lineName) },
                { label: 'Exporter', value: safeText(data.exporterName) },
              ]}
            />
            <InfoTable
              title="VESSEL & BALANCE"
              widthMm={91}
              rows={[
                { label: 'Vessel / Voyage', value: `${safeText(data.vessel)} / ${safeText(data.voyage)}` },
                { label: 'POD', value: safeText(data.pod) },
                { label: 'Valid Till', value: formatIstDate(data.validTill), mono: true },
                { label: 'Qty / Issued / Bal.', value: `${totalQty} / ${totalIssued} / ${Math.max(0, totalQty - totalIssued)}`, mono: true, bold: true },
              ]}
            />
          </View>

          <View style={{ borderWidth: 0.4, borderColor: COLORS.borderStrong }}>
            <View style={{ flexDirection: 'row', height: mm(6), backgroundColor: COLORS.navy, alignItems: 'center', paddingHorizontal: mm(2) }}>
              <Text style={{ width: mm(12), fontSize: 7, fontWeight: 700, color: COLORS.white }}>S.No</Text>
              <Text style={{ width: mm(54), fontSize: 7, fontWeight: 700, color: COLORS.white }}>Size / Type</Text>
              <Text style={{ width: mm(36), fontSize: 7, fontWeight: 700, color: COLORS.white }}>Grade</Text>
              <Text style={{ width: mm(28), fontSize: 7, fontWeight: 700, color: COLORS.white, textAlign: 'right' }}>Ordered</Text>
              <Text style={{ width: mm(28), fontSize: 7, fontWeight: 700, color: COLORS.white, textAlign: 'right' }}>Issued</Text>
              <Text style={{ flex: 1, fontSize: 7, fontWeight: 700, color: COLORS.white, textAlign: 'right' }}>Balance</Text>
            </View>
            {data.lines.map((l, i) => (
              <View key={i} style={{ flexDirection: 'row', height: mm(6.5), alignItems: 'center', paddingHorizontal: mm(2), borderTopWidth: 0.2, borderTopColor: COLORS.border }}>
                <Text style={{ width: mm(12), fontSize: 7.5, fontFamily: 'NotoSansMono' }}>{i + 1}</Text>
                <Text style={{ width: mm(54), fontSize: 7.5, fontFamily: 'NotoSansMono', fontWeight: 700 }}>{safeText(l.sizeType)}</Text>
                <Text style={{ width: mm(36), fontSize: 7.5 }}>Grade {safeText(l.grade)}</Text>
                <Text style={{ width: mm(28), fontSize: 7.5, fontFamily: 'NotoSansMono', textAlign: 'right' }}>{l.qty}</Text>
                <Text style={{ width: mm(28), fontSize: 7.5, fontFamily: 'NotoSansMono', textAlign: 'right' }}>{l.issued}</Text>
                <Text style={{ flex: 1, fontSize: 7.5, fontFamily: 'NotoSansMono', fontWeight: 700, textAlign: 'right' }}>{Math.max(0, l.qty - l.issued)}</Text>
              </View>
            ))}
          </View>

          {data.allocatedBoxes.length > 0 && (
            <View style={{ borderWidth: 0.4, borderColor: COLORS.borderStrong }}>
              <View style={{ flexDirection: 'row', height: mm(6), backgroundColor: '#E2E8F0', alignItems: 'center', paddingHorizontal: mm(2) }}>
                <Text style={{ width: mm(12), fontSize: 7, fontWeight: 700 }}>#</Text>
                <Text style={{ width: mm(44), fontSize: 7, fontWeight: 700 }}>Container</Text>
                <Text style={{ width: mm(22), fontSize: 7, fontWeight: 700 }}>ISO</Text>
                <Text style={{ width: mm(22), fontSize: 7, fontWeight: 700 }}>Grade</Text>
                <Text style={{ flex: 1, fontSize: 7, fontWeight: 700 }}>Yard Slot</Text>
                <Text style={{ width: mm(18), fontSize: 7, fontWeight: 700, textAlign: 'right' }}>Dwell</Text>
              </View>
              {data.allocatedBoxes.map((b, i) => {
                const slot = formatSlotWithLongForm(b.slotCode, b.tier);
                return (
                  <View key={i} style={{ flexDirection: 'row', minHeight: mm(6.5), alignItems: 'center', paddingHorizontal: mm(2), borderTopWidth: 0.2, borderTopColor: COLORS.border }}>
                    <Text style={{ width: mm(12), fontSize: 7, fontFamily: 'NotoSansMono' }}>{i + 1}</Text>
                    <Text style={{ width: mm(44), fontSize: 7.5, fontFamily: 'NotoSansMono', fontWeight: 700 }}>{formatContainerDisplay(b.containerNo)}</Text>
                    <Text style={{ width: mm(22), fontSize: 7, fontFamily: 'NotoSansMono' }}>{safeText(b.isoCode)}</Text>
                    <Text style={{ width: mm(22), fontSize: 7 }}>{safeText(b.grade)}</Text>
                    <Text style={{ flex: 1, fontSize: 7, fontFamily: 'NotoSansMono' }}>{slot.short}</Text>
                    <Text style={{ width: mm(18), fontSize: 7, fontFamily: 'NotoSansMono', textAlign: 'right' }}>{b.dwellDays ?? '—'}d</Text>
                  </View>
                );
              })}
            </View>
          )}

          <View style={{ alignItems: 'flex-end', marginTop: mm(6) }}>
            <SignatureBox label={`For ${safeText(data.header.companyName)}`} name="Authorised Signatory" widthMm={64} heightMm={20} />
          </View>
        </View>

        <Footer header={data.header} widthMm={186} computerGeneratedNote />
      </Page>
    </Document>
  );
}
