// Gate Pass IN / OUT PDF template (ALWAYS separate from EIR — P1 rule).
// Strictly A5 Horizontal (210 x 148 mm). driver_only = 1 A5 page; two_per_a4 = 2 A5 pages (Driver + Gate copy).

import { Document, Page, Text, View } from '@react-pdf/renderer';
import { formatIstDateTime } from '@/lib/domain/dates';
import {
  A5_LANDSCAPE,
  Barcode128,
  ChargeLine,
  COLORS,
  Footer,
  HeaderStrip,
  InfoTable,
  QrBlock,
  SignatureBox,
  buildSignedQrCode,
  ensurePdfFonts,
  formatContainerDisplay,
  formatSlotWithLongForm,
  mm,
  safeText,
} from './parts';
import type { GateDocPdfData } from './types';

function GatePassCopy({
  data,
  copyLabel,
}: {
  data: GateDocPdfData;
  copyLabel: 'DRIVER COPY' | 'GATE COPY';
}) {
  const isOut = data.direction === 'out';
  const passNo = data.gatePassNo ?? `GP-${isOut ? 'OUT' : 'IN'}-DRAFT`;
  const qrCode = data.qrShortCode ?? buildSignedQrCode(passNo);
  const slot = formatSlotWithLongForm(data.slotCode, data.tier);
  const slotShort = isOut && data.slotCode ? `Released from ${slot.short}` : slot.short;

  return (
    <View
      style={{
        width: mm(210),
        height: mm(148),
        padding: mm(6),
        justifyContent: 'space-between',
      }}
    >
      <View style={{ gap: mm(2) }}>
        <HeaderStrip
          header={data.header}
          widthMm={194}
          title={isOut ? 'GATE PASS — OUT' : 'GATE PASS — IN'}
          number={passNo}
          subtitleDate={data.occurredAt}
          copyPill={copyLabel}
          reprint={data.reprint}
        />

        {/* Info row: 194 x 7 mm */}
        <View
          style={{
            width: mm(194),
            height: mm(7),
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            backgroundColor: COLORS.bgLight,
            borderWidth: 0.3,
            borderColor: COLORS.border,
            paddingHorizontal: mm(2.5),
          }}
        >
          <Text style={{ fontSize: 7.5, fontFamily: 'Inter', color: COLORS.navy }}>
            Date &amp; Time: <Text style={{ fontFamily: 'NotoSansMono', fontWeight: 700 }}>{formatIstDateTime(data.occurredAt)} IST</Text>
          </Text>
          <Text style={{ fontSize: 7.5, fontFamily: 'Inter', color: COLORS.navy }}>
            Gate &amp; Lane: <Text style={{ fontFamily: 'NotoSansMono', fontWeight: 700 }}>{safeText(data.gate)} / {safeText(data.lane)}</Text>
          </Text>
          <Text style={{ fontSize: 7.5, fontFamily: 'Inter', color: COLORS.navy }}>
            Movement: <Text style={{ fontWeight: 700 }}>{isOut ? 'Empty Release Out' : 'Empty Return In'}</Text>
          </Text>
        </View>

        {/* Two side-by-side tables: 95 + 4 + 95 = 194 mm */}
        <View style={{ width: mm(194), flexDirection: 'row', gap: mm(4) }}>
          <InfoTable
            title="CONTAINER"
            widthMm={95}
            rowHeightMm={6}
            rows={[
              {
                label: 'Container No',
                value: formatContainerDisplay(data.containerNo),
                mono: true,
                bold: true,
                valueFontSize: 10.5,
              },
              {
                label: 'Size / Type & ISO',
                value: `${safeText(data.sizeTypeLabel)} (${safeText(data.isoCode)})`,
                mono: true,
              },
              { label: 'Shipping Line', value: safeText(data.lineName), bold: true },
              {
                label: 'Grade / Cond.',
                value: `${safeText(data.grade)} · ${safeText(data.condition)}`,
              },
              { label: 'Seal No', value: safeText(data.sealNo), mono: true },
              {
                label: 'Yard Slot',
                value: slotShort,
                subValue: slot.long,
                mono: true,
                bold: true,
              },
            ]}
          />

          <InfoTable
            title="VEHICLE & PARTY"
            widthMm={95}
            rowHeightMm={5.1}
            rows={[
              {
                label: 'Truck No',
                value: safeText(data.truckNo),
                mono: true,
                bold: true,
                valueFontSize: 10,
              },
              { label: 'Driver Name', value: safeText(data.driverName) },
              { label: 'Driver Mobile', value: safeText(data.driverMobile), mono: true },
              { label: 'Licence No', value: safeText(data.driverLicence), mono: true },
              { label: 'Transporter', value: safeText(data.transporterName) },
              {
                label: isOut ? 'RO / Booking' : 'Return From',
                value: safeText(data.returnPartyOrBooking),
              },
            ]}
          />
        </View>

        <ChargeLine
          widthMm={194}
          chargeCode={data.liftChargeCode}
          ratePaise={data.liftRatePaise}
          gstPct={data.liftGstPct}
          billTo={data.liftBillTo}
          receiptNo={data.receiptNo}
          receiptMode={data.receiptMode}
        />

        {/* Bottom row: 194 x 34 mm */}
        <View
          style={{
            width: mm(194),
            height: mm(32),
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: mm(3) }}>
            <QrBlock value={qrCode} sizeMm={22} />
            <View style={{ justifyContent: 'center', alignItems: 'flex-start', gap: mm(1.5) }}>
              <Barcode128 value={passNo} widthMm={40} heightMm={8} />
              <Text style={{ fontSize: 7.5, fontFamily: 'Inter', fontWeight: 700, color: COLORS.red }}>
                Valid for one entry only. Show at gate.
              </Text>
              <Text style={{ fontSize: 6.5, fontFamily: 'NotoSansMono', color: COLORS.slateMid }}>
                Ref: {qrCode}
              </Text>
              {data.source === 'excel_backup' && (
                <Text style={{ fontSize: 6.2, fontFamily: 'Inter', color: '#B45309', fontWeight: 700 }}>
                  Entered from backup sheet · paper no. {passNo}
                </Text>
              )}
            </View>
          </View>

          <View style={{ flexDirection: 'row', gap: mm(4) }}>
            <SignatureBox
              label="Gate Clerk"
              name={data.header.generatedBy}
              widthMm={45}
              heightMm={18}
            />
            <SignatureBox
              label="Driver"
              name={data.driverName}
              widthMm={45}
              heightMm={18}
            />
          </View>
        </View>
      </View>

      <Footer header={data.header} widthMm={194} />
    </View>
  );
}

export function GatePassDocument({
  data,
  copies = 'driver_only',
}: {
  data: GateDocPdfData;
  copies?: 'driver_only' | 'two_per_a4';
}) {
  ensurePdfFonts();
  return (
    <Document title={`Gate Pass ${safeText(data.gatePassNo)}`}>
      <Page size={A5_LANDSCAPE} style={{ fontFamily: 'Inter', backgroundColor: COLORS.white }}>
        <GatePassCopy data={data} copyLabel="DRIVER COPY" />
      </Page>
      {copies === 'two_per_a4' && (
        <Page size={A5_LANDSCAPE} style={{ fontFamily: 'Inter', backgroundColor: COLORS.white }}>
          <GatePassCopy data={data} copyLabel="GATE COPY" />
        </Page>
      )}
    </Document>
  );
}
