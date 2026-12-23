// Reefer Pre-Trip Inspection (PTI) Certificate PDF (PTI-...).

import { Document, Page, Text, View } from '@react-pdf/renderer';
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
import type { PtiCertPdfData } from './types';

export function PtiCertDocument({ data }: { data: PtiCertPdfData }) {
  ensurePdfFonts();
  const isPass = data.result.toLowerCase() === 'pass';

  return (
    <Document title={`PTI Certificate ${safeText(data.certificateNo)}`}>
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
            title="REEFER PTI CERTIFICATE"
            number={data.certificateNo}
            subtitleDate={data.checkedAt}
            copyPill={isPass ? 'PASS' : 'FAIL'}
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
                { label: 'Checked (IST)', value: formatIstDateTime(data.checkedAt), mono: true },
              ]}
            />
            <InfoTable
              title="MACHINERY & READINGS"
              widthMm={91}
              rows={[
                { label: 'Unit Make', value: safeText(data.unitMake) },
                { label: 'Set Point', value: data.setPointC !== null ? `${data.setPointC} °C` : '—', mono: true },
                { label: 'Supply Air', value: data.supplyAirC !== null ? `${data.supplyAirC} °C` : '—', mono: true },
                { label: 'Return Air', value: data.returnAirC !== null ? `${data.returnAirC} °C` : '—', mono: true },
              ]}
            />
          </View>

          <View
            style={{
              backgroundColor: isPass ? COLORS.greenPale : COLORS.redPale,
              borderWidth: 0.6,
              borderColor: isPass ? COLORS.green : COLORS.red,
              padding: mm(4),
            }}
          >
            <Text style={{ fontSize: 11, fontWeight: 700, color: isPass ? COLORS.green : COLORS.red }}>
              PTI RESULT: {isPass ? 'PASSED — SUITABLE FOR RELEASE' : 'FAILED — REQUIRES REPAIR'}
            </Text>
            <Text style={{ fontSize: 8, color: COLORS.navy, marginTop: mm(1.5) }}>
              Alarms / Notes: {safeText(data.alarms)}
            </Text>
          </View>

          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: mm(6) }}>
            <SignatureBox label="Reefer Technician" name="PTI Certified Technician" widthMm={60} heightMm={20} />
            <SignatureBox label="Depot Manager" name={data.header.generatedBy} widthMm={60} heightMm={20} />
          </View>
        </View>

        <Footer header={data.header} widthMm={186} computerGeneratedNote />
      </Page>
    </Document>
  );
}
