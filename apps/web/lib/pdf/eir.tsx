// EIR IN / OUT PDF template (ALWAYS separate from Gate Pass — P1 rule).
// Portrait A4, margins 10 mm, content 190 x 277 mm. Page 2 ONLY for > 8 photos or > 6 damage points.

import { Document, Image, Page, Text, View } from '@react-pdf/renderer';
import { formatIstDateTime } from '@/lib/domain/dates';
import {
  A4_PORTRAIT,
  Barcode128,
  ChargeLine,
  COLORS,
  DamageDiagram6View,
  Footer,
  HeaderStrip,
  InfoTable,
  QrBlock,
  SignatureBox,
  StatusMark,
  buildSignedQrCode,
  ensurePdfFonts,
  formatContainerDisplay,
  formatSlotWithLongForm,
  mm,
  orderPhotosForFixedAngles,
  safeText,
} from './parts';
import type { GateDocPdfData } from './types';

const CHECKLIST_LEFT = [
  'Front wall',
  'Rear doors & gaskets',
  'Left side',
  'Right side',
  'Roof',
  'Floor',
];
const CHECKLIST_RIGHT = [
  'Door seal',
  'Locking bars',
  'Corner castings',
  'CSC plate',
  'Interior clean / odour-free',
  'Markings readable',
];

function buildChecklistStatus(item: string, data: GateDocPdfData): boolean | null {
  const damagedFaces = new Set(data.damages.map((d) => d.face.toUpperCase()));
  const key = item.toUpperCase();
  if (key.includes('FRONT') && damagedFaces.has('FRONT')) return false;
  if (key.includes('REAR') && damagedFaces.has('REAR')) return false;
  if (key.includes('LEFT') && damagedFaces.has('LEFT')) return false;
  if (key.includes('RIGHT') && damagedFaces.has('RIGHT')) return false;
  if (key.includes('ROOF') && damagedFaces.has('ROOF')) return false;
  if (key.includes('FLOOR') && damagedFaces.has('FLOOR')) return false;
  if (key.includes('INTERIOR')) return data.cleanliness ? data.cleanliness.toLowerCase() !== 'dirty' : null;
  if (data.surveyNumber) return true;
  return null;
}

export function EirDocument({ data }: { data: GateDocPdfData }) {
  ensurePdfFonts();
  const isOut = data.direction === 'out';
  const eirNo = data.eirNo ?? `EIR-${isOut ? 'OUT' : 'IN'}-DRAFT`;
  const qrValue = data.qrShortCode ?? buildSignedQrCode(eirNo);
  const slot = formatSlotWithLongForm(data.slotCode, data.tier);
  const { ordered: orderedPhotos, extras: extraPhotos } = orderPhotosForFixedAngles(data.photos);
  const needsPage2 = data.damages.length > 6 || extraPhotos.length > 0;
  const page1Damages = data.damages.slice(0, 6);
  const extraDamages = data.damages.slice(6);

  return (
    <Document title={`EIR ${eirNo}`}>
      <Page
        size={A4_PORTRAIT}
        style={{
          fontFamily: 'Inter',
          backgroundColor: COLORS.white,
          padding: mm(10),
          justifyContent: 'space-between',
        }}
      >
        <View style={{ width: mm(190), gap: mm(2) }}>
          <HeaderStrip
            header={data.header}
            widthMm={190}
            title="EQUIPMENT INTERCHANGE RECEIPT"
            number={eirNo}
            subtitleDate={data.occurredAt}
            copyPill="YARD COPY"
            directionBadge={isOut ? 'OUT' : 'IN'}
            reprint={data.reprint}
          />

          {/* Info band: 190 x 24 mm */}
          <View
            style={{
              width: mm(190),
              height: mm(24),
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              borderWidth: 0.4,
              borderColor: COLORS.border,
              backgroundColor: COLORS.bgLight,
              paddingHorizontal: mm(3),
            }}
          >
            <View style={{ width: mm(118), flexDirection: 'row', flexWrap: 'wrap', rowGap: mm(1.5) }}>
              <View style={{ width: '50%' }}>
                <Text style={{ fontSize: 6.8, color: COLORS.slateMid }}>DATE &amp; TIME</Text>
                <Text style={{ fontSize: 8.5, fontFamily: 'NotoSansMono', fontWeight: 700, color: COLORS.navy }}>
                  {formatIstDateTime(data.occurredAt)} IST
                </Text>
              </View>
              <View style={{ width: '50%' }}>
                <Text style={{ fontSize: 6.8, color: COLORS.slateMid }}>GATE &amp; LANE</Text>
                <Text style={{ fontSize: 8.5, fontFamily: 'NotoSansMono', fontWeight: 700, color: COLORS.navy }}>
                  {safeText(data.gate)} / {safeText(data.lane)}
                </Text>
              </View>
              <View style={{ width: '50%' }}>
                <Text style={{ fontSize: 6.8, color: COLORS.slateMid }}>MOVEMENT</Text>
                <Text style={{ fontSize: 8.5, fontWeight: 700, color: COLORS.navy }}>
                  {isOut ? 'Empty Release Out' : 'Empty Return In'}
                </Text>
              </View>
              <View style={{ width: '50%' }}>
                <Text style={{ fontSize: 6.8, color: COLORS.slateMid }}>SURVEY NO.</Text>
                <Text style={{ fontSize: 8.5, fontFamily: 'NotoSansMono', fontWeight: 700, color: COLORS.navy }}>
                  {safeText(data.surveyNumber)}
                </Text>
              </View>
            </View>

            <View style={{ flexDirection: 'row', alignItems: 'center', gap: mm(2.5) }}>
              <QrBlock value={qrValue} sizeMm={20} />
              <Barcode128 value={eirNo} widthMm={42} heightMm={9} />
            </View>
          </View>

          {/* Container & Vehicle tables: 93 + 4 + 93 = 190 mm */}
          <View style={{ width: mm(190), flexDirection: 'row', gap: mm(4) }}>
            <InfoTable
              title="CONTAINER"
              widthMm={93}
              rowHeightMm={4.8}
              rows={[
                { label: 'Container No', value: formatContainerDisplay(data.containerNo), mono: true, bold: true },
                { label: 'Size / Type', value: `${safeText(data.sizeTypeLabel)} (${safeText(data.isoCode)})`, mono: true },
                { label: 'Shipping Line', value: safeText(data.lineName), bold: true },
                { label: 'Grade / Cond.', value: `${safeText(data.grade)} · ${safeText(data.condition)}` },
                { label: 'Seal No', value: safeText(data.sealNo), mono: true },
                { label: 'Yard Slot', value: slot.short, subValue: slot.long, mono: true },
                {
                  label: 'CSC Tare / MGW',
                  value: `${data.tareKg ? `${data.tareKg} kg` : '—'} / ${data.maxGrossKg ? `${data.maxGrossKg} kg` : '—'}`,
                  mono: true,
                },
              ]}
            />

            <InfoTable
              title="VEHICLE & PARTY"
              widthMm={93}
              rowHeightMm={4.8}
              rows={[
                { label: 'Truck No', value: safeText(data.truckNo), mono: true, bold: true },
                { label: 'Driver Name', value: safeText(data.driverName) },
                { label: 'Driver Mobile', value: safeText(data.driverMobile), mono: true },
                { label: 'Licence No', value: safeText(data.driverLicence), mono: true },
                { label: 'Transporter', value: safeText(data.transporterName) },
                { label: isOut ? 'RO / Booking' : 'Return From', value: safeText(data.returnPartyOrBooking) },
                { label: 'Gate Pass Ref', value: safeText(data.gatePassNo), mono: true },
              ]}
            />
          </View>

          {/* Condition checklist: 190 x 30 mm */}
          <View style={{ width: mm(190), borderWidth: 0.4, borderColor: COLORS.borderStrong }}>
            <View
              style={{
                height: mm(5),
                backgroundColor: COLORS.navy,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'space-between',
                paddingHorizontal: mm(2),
              }}
            >
              <Text style={{ fontSize: 7.5, fontFamily: 'Inter', fontWeight: 700, color: COLORS.white }}>
                CONDITION CHECKLIST
              </Text>
              <Text style={{ fontSize: 7, fontFamily: 'Inter', color: '#E2E8F0' }}>
                Overall: {data.damages.length > 0 ? `Damaged (${data.damages.length} pts)` : 'Sound'} · Cleanliness: {safeText(data.cleanliness)}
              </Text>
            </View>
            <View style={{ flexDirection: 'row' }}>
              {[CHECKLIST_LEFT, CHECKLIST_RIGHT].map((col, ci) => (
                <View
                  key={ci}
                  style={{
                    width: '50%',
                    borderLeftWidth: ci === 1 ? 0.3 : 0,
                    borderLeftColor: COLORS.border,
                  }}
                >
                  {col.map((item, ri) => {
                    const status = buildChecklistStatus(item, data);
                    return (
                      <View
                        key={item}
                        style={{
                          height: mm(4.1),
                          flexDirection: 'row',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          paddingHorizontal: mm(2),
                          borderTopWidth: ri === 0 ? 0 : 0.2,
                          borderTopColor: COLORS.border,
                        }}
                      >
                        <Text style={{ fontSize: 7.2, color: COLORS.navy }}>{item}</Text>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: mm(1) }}>
                          <StatusMark ok={status} />
                          <Text
                            style={{
                              fontSize: 6.5,
                              color: status === true ? COLORS.green : status === false ? COLORS.red : COLORS.slateLight,
                            }}
                          >
                            {status === true ? 'OK' : status === false ? 'DMG' : 'N/A'}
                          </Text>
                        </View>
                      </View>
                    );
                  })}
                </View>
              ))}
            </View>
          </View>

          {/* Damage diagram + table: 190 x 48 mm */}
          <View style={{ width: mm(190), height: mm(48), flexDirection: 'row', gap: mm(3) }}>
            <DamageDiagram6View damages={data.damages} />

            {data.damages.length === 0 ? (
              <View
                style={{
                  width: mm(109),
                  height: mm(48),
                  backgroundColor: COLORS.greenPale,
                  borderWidth: 0.5,
                  borderColor: COLORS.green,
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: mm(4),
                }}
              >
                <Text style={{ fontSize: 9.5, fontWeight: 700, color: COLORS.green }}>
                  No damage found — container sound
                </Text>
                <Text style={{ fontSize: 7, color: COLORS.slateMid, marginTop: mm(1) }}>
                  Survey mode: {safeText(data.surveyMode)} · Grade {safeText(data.grade)}
                </Text>
              </View>
            ) : (
              <View
                style={{
                  width: mm(109),
                  height: mm(48),
                  borderWidth: 0.4,
                  borderColor: COLORS.borderStrong,
                  overflow: 'hidden',
                }}
              >
                <View
                  style={{
                    height: mm(5),
                    flexDirection: 'row',
                    backgroundColor: COLORS.navy,
                    alignItems: 'center',
                    paddingHorizontal: mm(1),
                  }}
                >
                  <Text style={{ width: mm(8), fontSize: 6.5, fontWeight: 700, color: COLORS.white }}>No</Text>
                  <Text style={{ width: mm(38), fontSize: 6.5, fontWeight: 700, color: COLORS.white }}>Location</Text>
                  <Text style={{ width: mm(16), fontSize: 6.5, fontWeight: 700, color: COLORS.white }}>Code</Text>
                  <Text style={{ width: mm(15), fontSize: 6.5, fontWeight: 700, color: COLORS.white }}>Size cm</Text>
                  <Text style={{ flex: 1, fontSize: 6.5, fontWeight: 700, color: COLORS.white }}>Remark</Text>
                </View>
                {page1Damages.map((d, idx) => (
                  <View
                    key={idx}
                    style={{
                      minHeight: mm(6.8),
                      flexDirection: 'row',
                      alignItems: 'center',
                      paddingHorizontal: mm(1),
                      borderTopWidth: 0.2,
                      borderTopColor: COLORS.border,
                    }}
                  >
                    <Text style={{ width: mm(8), fontSize: 7, fontFamily: 'NotoSansMono', fontWeight: 700, color: COLORS.red }}>
                      {idx + 1}
                    </Text>
                    <Text style={{ width: mm(38), fontSize: 7, color: COLORS.navy }}>{safeText(d.face)}</Text>
                    <Text style={{ width: mm(16), fontSize: 7, fontFamily: 'NotoSansMono', color: COLORS.navy }}>{safeText(d.damageCode)}</Text>
                    <Text style={{ width: mm(15), fontSize: 7, fontFamily: 'NotoSansMono', color: COLORS.navy }}>{safeText(d.sizeCm)}</Text>
                    <Text style={{ flex: 1, fontSize: 6.5, color: COLORS.slateMid }}>{safeText(d.remark)}</Text>
                  </View>
                ))}
              </View>
            )}
          </View>

          {/* Photos 4 x 2 grid: 190 x 65 mm */}
          <View style={{ width: mm(190) }}>
            <Text style={{ fontSize: 7, fontWeight: 700, color: COLORS.navy, marginBottom: mm(1) }}>
              PHOTOS (8 FIXED ANGLES)
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: mm(3) }}>
              {orderedPhotos.map((ph) => (
                <View key={ph.code} style={{ width: mm(44.5) }}>
                  <View
                    style={{
                      width: mm(44.5),
                      height: mm(25.5),
                      borderWidth: 0.3,
                      borderColor: COLORS.borderStrong,
                      backgroundColor: '#F1F5F9',
                      alignItems: 'center',
                      justifyContent: 'center',
                      overflow: 'hidden',
                    }}
                  >
                    {ph.url ? (
                      // eslint-disable-next-line jsx-a11y/alt-text
                      <Image src={ph.url} style={{ width: mm(44.5), height: mm(25.5), objectFit: 'cover' }} />
                    ) : (
                      <Text style={{ fontSize: 6.5, color: COLORS.slateMid }}>
                        Photo not taken
                      </Text>
                    )}
                    {ph.url && ph.isSample && (
                      <View
                        style={{
                          position: 'absolute',
                          top: mm(1.2),
                          right: mm(1.2),
                          backgroundColor: COLORS.amber,
                          paddingHorizontal: mm(1),
                          paddingVertical: mm(0.2),
                        }}
                      >
                        <Text style={{ fontSize: 5.5, fontWeight: 700, color: COLORS.navy }}>Sample</Text>
                      </View>
                    )}
                  </View>
                  <Text style={{ fontSize: 6.2, color: COLORS.slateMid, marginTop: mm(0.5), maxLines: 1 }}>
                    {ph.label}
                  </Text>
                </View>
              ))}
            </View>
          </View>

          {/* Charges + Remarks: 110 + 3 + 77 = 190 mm */}
          <View style={{ width: mm(190), flexDirection: 'row', gap: mm(3), alignItems: 'stretch' }}>
            <ChargeLine
              widthMm={110}
              chargeCode={data.liftChargeCode}
              ratePaise={data.liftRatePaise}
              gstPct={data.liftGstPct}
              billTo={data.liftBillTo}
            />
            <View
              style={{
                width: mm(77),
                borderWidth: 0.3,
                borderColor: COLORS.borderStrong,
                paddingHorizontal: mm(2),
                paddingVertical: mm(0.8),
                justifyContent: 'center',
              }}
            >
              <Text style={{ fontSize: 6.2, fontWeight: 700, color: COLORS.slateMid }}>REMARKS</Text>
              <Text style={{ fontSize: 7, color: COLORS.navy }}>{safeText(data.remarks)}</Text>
              {data.source === 'excel_backup' && (
                <Text style={{ fontSize: 6.2, fontWeight: 700, color: '#B45309', marginTop: mm(0.5) }}>
                  Entered from backup sheet · paper no. {eirNo}
                </Text>
              )}
            </View>
          </View>

          {/* 3 Signatures: 3 x 60 mm + 2 gaps of 5 mm = 190 mm */}
          <View style={{ width: mm(190), flexDirection: 'row', gap: mm(5) }}>
            <SignatureBox label="Surveyor" name={data.surveyorName ?? 'Yard Surveyor'} widthMm={60} heightMm={18} />
            <SignatureBox label="Driver" name={data.driverName} widthMm={60} heightMm={18} />
            <SignatureBox label="Gate Clerk / Depot" name={data.header.generatedBy} widthMm={60} heightMm={18} />
          </View>
        </View>

        <Footer header={data.header} widthMm={190} />
      </Page>

      {needsPage2 && (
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
              header={data.header}
              widthMm={190}
              title="EIR — CONTINUATION SHEET"
              number={eirNo}
              subtitleDate={data.occurredAt}
              copyPill="YARD COPY"
              directionBadge={isOut ? 'OUT' : 'IN'}
              reprint={data.reprint}
            />

            {extraDamages.length > 0 && (
              <View style={{ borderWidth: 0.4, borderColor: COLORS.borderStrong }}>
                <View style={{ height: mm(5), backgroundColor: COLORS.navy, justifyContent: 'center', paddingHorizontal: mm(2) }}>
                  <Text style={{ fontSize: 7.5, fontWeight: 700, color: COLORS.white }}>
                    ADDITIONAL DAMAGE POINTS (7+)
                  </Text>
                </View>
                {extraDamages.map((d, idx) => (
                  <View key={idx} style={{ flexDirection: 'row', padding: mm(1.5), borderTopWidth: 0.2, borderTopColor: COLORS.border }}>
                    <Text style={{ width: mm(10), fontSize: 7.5, fontFamily: 'NotoSansMono', color: COLORS.red }}>{idx + 7}</Text>
                    <Text style={{ width: mm(35), fontSize: 7.5 }}>{safeText(d.face)}</Text>
                    <Text style={{ width: mm(20), fontSize: 7.5, fontFamily: 'NotoSansMono' }}>{safeText(d.damageCode)}</Text>
                    <Text style={{ width: mm(20), fontSize: 7.5, fontFamily: 'NotoSansMono' }}>{safeText(d.sizeCm)} cm</Text>
                    <Text style={{ flex: 1, fontSize: 7.5 }}>{safeText(d.remark)}</Text>
                  </View>
                ))}
              </View>
            )}

            {extraPhotos.length > 0 && (
              <View style={{ gap: mm(2) }}>
                <Text style={{ fontSize: 7.5, fontWeight: 700, color: COLORS.navy }}>ADDITIONAL PHOTOS</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: mm(3) }}>
                  {extraPhotos.map((ph, idx) => (
                    <View key={idx} style={{ width: mm(44.5) }}>
                      <View style={{ width: mm(44.5), height: mm(26), borderWidth: 0.3, borderColor: COLORS.borderStrong, alignItems: 'center', justifyContent: 'center' }}>
                        {ph.url ? (
                          // eslint-disable-next-line jsx-a11y/alt-text
                          <Image src={ph.url} style={{ width: mm(44.5), height: mm(26), objectFit: 'cover' }} />
                        ) : (
                          <Text style={{ fontSize: 6.5, color: COLORS.slateMid }}>Photo not taken</Text>
                        )}
                      </View>
                      <Text style={{ fontSize: 6.5, color: COLORS.slateMid }}>{safeText(ph.label)}</Text>
                    </View>
                  ))}
                </View>
              </View>
            )}
          </View>
          <Footer header={data.header} widthMm={190} />
        </Page>
      )}
    </Document>
  );
}
