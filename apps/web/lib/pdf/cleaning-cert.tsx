// Cleaning Certificate PDF (CC-...).

import { Document, Image, Page, Text, View } from '@react-pdf/renderer';
import { formatIstDateTime } from '@/lib/domain/dates';
import {
  A4_PORTRAIT,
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
import type { CleaningCertPdfData } from './types';

export function CleaningCertDocument({ data }: { data: CleaningCertPdfData }) {
  ensurePdfFonts();
  return (
    <Document title={`Cleaning Certificate ${safeText(data.certificateNo)}`}>
      <Page
        size={A4_PORTRAIT}
        style={{
          fontFamily: 'Inter',
          backgroundColor: COLORS.white,
          padding: mm(12),
          justifyContent: 'space-between',
        }}
      >
        <View style={{ width: mm(186), gap: mm(4) }}>
          <HeaderStrip
            header={data.header}
            widthMm={186}
            title="CLEANING CERTIFICATE"
            number={data.certificateNo}
            subtitleDate={data.doneAt ?? data.startedAt}
            reprint={data.reprint}
          />

          <View style={{ flexDirection: 'row', gap: mm(4) }}>
            <InfoTable
              title="CONTAINER"
              widthMm={91}
              rows={[
                { label: 'Container No', value: formatContainerDisplay(data.containerNo), mono: true, bold: true },
                { label: 'ISO Type', value: safeText(data.isoCode), mono: true },
                { label: 'Shipping Line', value: safeText(data.lineName) },
              ]}
            />
            <InfoTable
              title="WASH DETAILS"
              widthMm={91}
              rows={[
                { label: 'Wash Type', value: `${safeText(data.washTypeCode)} — ${safeText(data.washTypeName)}` },
                { label: 'Grade Change', value: `${safeText(data.beforeGrade)} → ${safeText(data.afterGrade)}`, bold: true },
                { label: 'Completed (IST)', value: data.doneAt ? formatIstDateTime(data.doneAt) : 'In progress', mono: true },
              ]}
            />
          </View>

          <View style={{ flexDirection: 'row', gap: mm(6), justifyContent: 'center', marginTop: mm(2) }}>
            {[
              { label: 'Before Wash Photo', url: data.beforePhotoUrl },
              { label: 'After Wash Photo', url: data.afterPhotoUrl },
            ].map((slot) => (
              <View key={slot.label} style={{ width: mm(60) }}>
                <View
                  style={{
                    width: mm(60),
                    height: mm(40),
                    borderWidth: 0.4,
                    borderColor: COLORS.borderStrong,
                    backgroundColor: '#F1F5F9',
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  {slot.url ? (
                    // eslint-disable-next-line jsx-a11y/alt-text
                    <Image src={slot.url} style={{ width: mm(60), height: mm(40), objectFit: 'cover' }} />
                  ) : (
                    <Text style={{ fontSize: 7, color: COLORS.slateMid }}>Photo not taken</Text>
                  )}
                </View>
                <Text style={{ fontSize: 7, color: COLORS.slateMid, marginTop: mm(1), textAlign: 'center' }}>
                  {slot.label}
                </Text>
              </View>
            ))}
          </View>

          <View
            style={{
              backgroundColor: COLORS.greenPale,
              borderWidth: 0.5,
              borderColor: COLORS.green,
              padding: mm(3.5),
            }}
          >
            <Text style={{ fontSize: 8.5, fontWeight: 700, color: COLORS.green }}>
              Certification Statement
            </Text>
            <Text style={{ fontSize: 8, color: COLORS.navy, marginTop: mm(1) }}>
              This certifies that the above empty container has been cleaned, inspected, and found clean, dry, and odour-free in accordance with depot washing standards.
            </Text>
          </View>

          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: mm(6) }}>
            <SignatureBox label="Washing Operator" name="Wash Bay Staff" widthMm={60} heightMm={20} />
            <SignatureBox label="Depot Supervisor" name={data.header.generatedBy} widthMm={60} heightMm={20} />
          </View>
        </View>

        <Footer header={data.header} widthMm={186} computerGeneratedNote />
      </Page>
    </Document>
  );
}
