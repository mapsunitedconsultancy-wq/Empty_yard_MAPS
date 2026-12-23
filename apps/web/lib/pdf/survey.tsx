// Survey Report PDF (SRV-... — built from v_gate_doc).

import { Document, Image, Page, Text, View } from '@react-pdf/renderer';
import { formatIstDateTime } from '@/lib/domain/dates';
import {
  A4_PORTRAIT,
  COLORS,
  FIXED_PHOTO_ANGLES,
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

function normalizePhotoAngle(slotCode: string): string {
  const key = slotCode.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_');
  return PHOTO_SLOT_ALIASES[key] ?? key;
}

export function SurveyReportDocument({ data }: { data: GateDocPdfData }) {
  ensurePdfFonts();
  const srvNo = data.surveyNumber ?? 'SRV-DRAFT';
  const qr = buildSignedQrCode(srvNo);
  const slot = formatSlotWithLongForm(data.slotCode, data.tier);
  const usedIdx = new Set<number>();
  const orderedPhotos = FIXED_PHOTO_ANGLES.map((angle) => {
    const idx = data.photos.findIndex(
      (p, i) => !usedIdx.has(i) && normalizePhotoAngle(p.slotCode) === angle.code
    );
    if (idx >= 0) {
      usedIdx.add(idx);
      const matched = data.photos[idx]!;
      return { ...angle, url: matched.url ?? null, isSample: matched.isSample ?? false };
    }
    return { ...angle, url: null as string | null, isSample: false };
  });

  // Fallback: place any remaining photos with custom slot codes into unused angle boxes so none are hidden.
  const leftovers = data.photos.filter((_, i) => !usedIdx.has(i));
  for (const extra of leftovers) {
    const emptyIdx = orderedPhotos.findIndex((p) => !p.url);
    if (emptyIdx < 0) break;
    orderedPhotos[emptyIdx] = {
      ...orderedPhotos[emptyIdx]!,
      url: extra.url ?? null,
      isSample: extra.isSample ?? false,
    };
  }

  return (
    <Document title={`Survey Report ${srvNo}`}>
      <Page
        size={A4_PORTRAIT}
        style={{
          fontFamily: 'Inter',
          backgroundColor: COLORS.white,
          padding: mm(10),
          justifyContent: 'space-between',
        }}
      >
        <View style={{ width: mm(190), gap: mm(2.5) }}>
          <HeaderStrip
            header={data.header}
            widthMm={190}
            title="SURVEY REPORT"
            number={srvNo}
            subtitleDate={data.occurredAt}
            reprint={data.reprint}
          />

          <View
            style={{
              flexDirection: 'row',
              justifyContent: 'space-between',
              alignItems: 'center',
              backgroundColor: COLORS.bgLight,
              borderWidth: 0.4,
              borderColor: COLORS.border,
              padding: mm(2.5),
            }}
          >
            <View style={{ flexDirection: 'row', gap: mm(8) }}>
              <View>
                <Text style={{ fontSize: 6.5, color: COLORS.slateMid }}>SURVEY MODE</Text>
                <Text style={{ fontSize: 8.5, fontWeight: 700 }}>{safeText(data.surveyMode).toUpperCase()}</Text>
              </View>
              <View>
                <Text style={{ fontSize: 6.5, color: COLORS.slateMid }}>DATE &amp; TIME</Text>
                <Text style={{ fontSize: 8.5, fontFamily: 'NotoSansMono', fontWeight: 700 }}>
                  {formatIstDateTime(data.occurredAt)} IST
                </Text>
              </View>
              <View>
                <Text style={{ fontSize: 6.5, color: COLORS.slateMid }}>GATE</Text>
                <Text style={{ fontSize: 8.5, fontFamily: 'NotoSansMono' }}>{safeText(data.gate)} / {safeText(data.lane)}</Text>
              </View>
            </View>
            <QrBlock value={qr} sizeMm={20} />
          </View>

          <View style={{ flexDirection: 'row', gap: mm(4) }}>
            <InfoTable
              title="CONTAINER"
              widthMm={93}
              rows={[
                { label: 'Container No', value: formatContainerDisplay(data.containerNo), mono: true, bold: true },
                { label: 'Size / Type', value: `${safeText(data.sizeTypeLabel)} (${safeText(data.isoCode)})`, mono: true },
                { label: 'Shipping Line', value: safeText(data.lineName) },
                { label: 'Seal No', value: safeText(data.sealNo), mono: true },
              ]}
            />
            <InfoTable
              title="PLACEMENT & VEHICLE"
              widthMm={93}
              rows={[
                { label: 'Yard Slot', value: data.slotCode ? slot.short : 'Place later', subValue: slot.long, mono: true },
                { label: 'Truck No', value: safeText(data.truckNo), mono: true },
                { label: 'Driver', value: safeText(data.driverName) },
                { label: 'Transporter', value: safeText(data.transporterName) },
              ]}
            />
          </View>

          {/* Grade, condition, cleanliness row: 8 mm */}
          <View
            style={{
              height: mm(8),
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-around',
              backgroundColor: COLORS.amberPale,
              borderWidth: 0.4,
              borderColor: COLORS.amber,
            }}
          >
            <Text style={{ fontSize: 8.5, fontWeight: 700 }}>Grade: {safeText(data.grade)}</Text>
            <Text style={{ fontSize: 8.5, fontWeight: 700 }}>Condition: {safeText(data.condition)}</Text>
            <Text style={{ fontSize: 8.5, fontWeight: 700 }}>Cleanliness: {safeText(data.cleanliness)}</Text>
          </View>

          {/* Damage list */}
          {data.damages.length === 0 ? (
            <View
              style={{
                padding: mm(5),
                backgroundColor: COLORS.greenPale,
                borderWidth: 0.5,
                borderColor: COLORS.green,
                alignItems: 'center',
              }}
            >
              <Text style={{ fontSize: 10, fontWeight: 700, color: COLORS.green }}>
                Sound, no damage found
              </Text>
              <Text style={{ fontSize: 7.5, color: COLORS.slateMid, marginTop: mm(1) }}>
                Remarks: {safeText(data.remarks)}
              </Text>
            </View>
          ) : (
            <View style={{ borderWidth: 0.4, borderColor: COLORS.borderStrong }}>
              <View style={{ height: mm(5.5), backgroundColor: COLORS.navy, flexDirection: 'row', alignItems: 'center', paddingHorizontal: mm(2) }}>
                <Text style={{ width: mm(10), fontSize: 7, fontWeight: 700, color: COLORS.white }}>#</Text>
                <Text style={{ width: mm(32), fontSize: 7, fontWeight: 700, color: COLORS.white }}>Location</Text>
                <Text style={{ width: mm(24), fontSize: 7, fontWeight: 700, color: COLORS.white }}>Damage Code</Text>
                <Text style={{ width: mm(20), fontSize: 7, fontWeight: 700, color: COLORS.white }}>Size (cm)</Text>
                <Text style={{ flex: 1, fontSize: 7, fontWeight: 700, color: COLORS.white }}>Remark</Text>
              </View>
              {data.damages.map((d, i) => (
                <View key={i} wrap={false} style={{ flexDirection: 'row', padding: mm(1.5), borderTopWidth: 0.2, borderTopColor: COLORS.border }}>
                  <Text style={{ width: mm(10), fontSize: 7.5, fontFamily: 'NotoSansMono', color: COLORS.red }}>{i + 1}</Text>
                  <Text style={{ width: mm(32), fontSize: 7.5 }}>{safeText(d.face)}</Text>
                  <Text style={{ width: mm(24), fontSize: 7.5, fontFamily: 'NotoSansMono' }}>{safeText(d.damageCode)}</Text>
                  <Text style={{ width: mm(20), fontSize: 7.5, fontFamily: 'NotoSansMono' }}>{safeText(d.sizeCm)}</Text>
                  <Text style={{ flex: 1, fontSize: 7.5 }}>{safeText(d.remark)}</Text>
                </View>
              ))}
            </View>
          )}

          {/* 8 fixed-order thumbnails */}
          <View>
            <Text style={{ fontSize: 7.5, fontWeight: 700, color: COLORS.navy, marginBottom: mm(1.2) }}>
              SURVEY PHOTOS (8 FIXED ANGLES)
            </Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: mm(3) }}>
              {orderedPhotos.map((ph) => (
                <View key={ph.code} style={{ width: mm(44.5) }}>
                  <View
                    style={{
                      width: mm(44.5),
                      height: mm(26),
                      borderWidth: 0.3,
                      borderColor: COLORS.borderStrong,
                      backgroundColor: '#F1F5F9',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {ph.url ? (
                      // eslint-disable-next-line jsx-a11y/alt-text
                      <Image src={ph.url} style={{ width: mm(44.5), height: mm(26), objectFit: 'cover' }} />
                    ) : (
                      <Text style={{ fontSize: 6.5, color: COLORS.slateMid }}>Photo not taken</Text>
                    )}
                  </View>
                  <Text style={{ fontSize: 6.2, color: COLORS.slateMid, marginTop: mm(0.5) }}>{ph.label}</Text>
                </View>
              ))}
            </View>
          </View>

          <View style={{ alignItems: 'flex-end', marginTop: mm(2) }}>
            <SignatureBox label="Surveyor" name={data.surveyorName ?? 'Yard Surveyor'} widthMm={60} heightMm={20} />
          </View>
        </View>

        <Footer header={data.header} widthMm={190} />
      </Page>
    </Document>
  );
}
