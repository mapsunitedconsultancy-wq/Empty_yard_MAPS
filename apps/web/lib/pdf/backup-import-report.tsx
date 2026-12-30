// Backup Import Reconciliation Report PDF (A4 portrait, shared HeaderStrip + Footer).

import { Document, Page, Text, View } from '@react-pdf/renderer';
import { formatIstDateTime } from '@/lib/domain/dates';
import { A4_PORTRAIT, COLORS, Footer, HeaderStrip, ensurePdfFonts, mm, safeText } from './parts';
import type { DepotPrintHeader } from './types';

export interface BackupReportSheetCount {
  sheet: string;
  rowsIn: number;
  applied: number;
  skipped: number;
  resolved: number;
  rejected: number;
}

export interface BackupReportReconciliationRow {
  line: string;
  sizeType: string;
  before: number;
  gateIns: number;
  gateOuts: number;
  after: number;
  expectedAfter: number;
}

export interface BackupImportReportPdfData {
  header: DepotPrintHeader;
  batchId: string;
  fileName: string;
  uploadedBy: string;
  uploadedAt: string;
  appliedBy: string | null;
  appliedAt: string | null;
  status: string;
  sheetCounts: BackupReportSheetCount[];
  reconciliationRows: BackupReportReconciliationRow[];
  rejectedRows: Array<{ sheet: string; rowNo: number; containerNo: string; reason: string }>;
  paperRanges: Array<{ docType: string; used: number; unused: number }>;
  reconciled: boolean;
}

export function BackupImportReportDocument({ data }: { data: BackupImportReportPdfData }) {
  ensurePdfFonts();
  return (
    <Document title={`Backup Import Report ${data.batchId.slice(0, 8)}`}>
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
            title="BACKUP IMPORT REPORT"
            number={`IMP-${data.batchId.slice(0, 8).toUpperCase()}`}
            subtitleDate={data.appliedAt ?? data.uploadedAt}
            copyPill={data.reconciled ? 'RECONCILED' : 'CHECK COUNTS'}
          />

          <View style={{ flexDirection: 'row', justifyContent: 'space-between', borderWidth: 0.3, borderColor: COLORS.border, padding: mm(2.5), backgroundColor: COLORS.bgLight }}>
            <View style={{ gap: mm(1) }}>
              <Text style={{ fontSize: 7.5, color: COLORS.navy }}>File: {safeText(data.fileName)}</Text>
              <Text style={{ fontSize: 7.5, color: COLORS.navy }}>Uploaded by: {safeText(data.uploadedBy)} ({formatIstDateTime(data.uploadedAt)} IST)</Text>
            </View>
            <View style={{ gap: mm(1), alignItems: 'flex-end' }}>
              <Text style={{ fontSize: 7.5, color: COLORS.navy }}>Status: {data.status.toUpperCase()}</Text>
              <Text style={{ fontSize: 7.5, color: COLORS.navy }}>Applied by: {safeText(data.appliedBy)} {data.appliedAt ? `(${formatIstDateTime(data.appliedAt)} IST)` : ''}</Text>
            </View>
          </View>

          {/* Counts per sheet */}
          <View>
            <Text style={{ fontSize: 8.5, fontWeight: 700, color: COLORS.navy, marginBottom: mm(1) }}>1. Rows per Sheet</Text>
            <View style={{ borderWidth: 0.3, borderColor: COLORS.border }}>
              <View style={{ flexDirection: 'row', backgroundColor: COLORS.navy, paddingVertical: mm(1.5), paddingHorizontal: mm(2) }}>
                {['Sheet', 'In', 'Applied', 'Skipped', 'Resolved', 'Rejected'].map((h, i) => (
                  <Text key={h} style={{ width: i === 0 ? mm(55) : mm(26), fontSize: 7.5, fontWeight: 700, color: COLORS.white, textAlign: i === 0 ? 'left' : 'right' }}>{h}</Text>
                ))}
              </View>
              {data.sheetCounts.map((s) => (
                <View key={s.sheet} style={{ flexDirection: 'row', borderTopWidth: 0.3, borderTopColor: COLORS.border, paddingVertical: mm(1.2), paddingHorizontal: mm(2) }}>
                  <Text style={{ width: mm(55), fontSize: 7.5 }}>{s.sheet}</Text>
                  <Text style={{ width: mm(26), fontSize: 7.5, textAlign: 'right', fontFamily: 'NotoSansMono' }}>{s.rowsIn}</Text>
                  <Text style={{ width: mm(26), fontSize: 7.5, textAlign: 'right', fontFamily: 'NotoSansMono' }}>{s.applied}</Text>
                  <Text style={{ width: mm(26), fontSize: 7.5, textAlign: 'right', fontFamily: 'NotoSansMono' }}>{s.skipped}</Text>
                  <Text style={{ width: mm(26), fontSize: 7.5, textAlign: 'right', fontFamily: 'NotoSansMono' }}>{s.resolved}</Text>
                  <Text style={{ width: mm(26), fontSize: 7.5, textAlign: 'right', fontFamily: 'NotoSansMono' }}>{s.rejected}</Text>
                </View>
              ))}
            </View>
          </View>

          {/* Yard reconciliation */}
          <View>
            <Text style={{ fontSize: 8.5, fontWeight: 700, color: COLORS.navy, marginBottom: mm(1) }}>
              2. Yard Reconciliation (Before + Ins - Outs = After) — {data.reconciled ? 'MATCHED' : 'MISMATCH'}
            </Text>
            <View style={{ borderWidth: 0.3, borderColor: COLORS.border }}>
              <View style={{ flexDirection: 'row', backgroundColor: COLORS.navy, paddingVertical: mm(1.5), paddingHorizontal: mm(2) }}>
                <Text style={{ width: mm(52), fontSize: 7.5, fontWeight: 700, color: COLORS.white }}>Line</Text>
                <Text style={{ width: mm(24), fontSize: 7.5, fontWeight: 700, color: COLORS.white }}>Size/Type</Text>
                <Text style={{ width: mm(22), fontSize: 7.5, fontWeight: 700, color: COLORS.white, textAlign: 'right' }}>Before</Text>
                <Text style={{ width: mm(22), fontSize: 7.5, fontWeight: 700, color: COLORS.white, textAlign: 'right' }}>+ Ins</Text>
                <Text style={{ width: mm(22), fontSize: 7.5, fontWeight: 700, color: COLORS.white, textAlign: 'right' }}>- Outs</Text>
                <Text style={{ width: mm(22), fontSize: 7.5, fontWeight: 700, color: COLORS.white, textAlign: 'right' }}>After</Text>
                <Text style={{ width: mm(22), fontSize: 7.5, fontWeight: 700, color: COLORS.white, textAlign: 'right' }}>Check</Text>
              </View>
              {data.reconciliationRows.length === 0 ? (
                <Text style={{ padding: mm(2), fontSize: 7.5, color: COLORS.slateMid }}>—</Text>
              ) : (
                data.reconciliationRows.map((r, i) => {
                  const ok = r.after === r.expectedAfter;
                  return (
                    <View key={`${r.line}-${r.sizeType}-${i}`} style={{ flexDirection: 'row', borderTopWidth: 0.3, borderTopColor: COLORS.border, paddingVertical: mm(1.2), paddingHorizontal: mm(2) }}>
                      <Text style={{ width: mm(52), fontSize: 7.5 }}>{safeText(r.line)}</Text>
                      <Text style={{ width: mm(24), fontSize: 7.5, fontFamily: 'NotoSansMono' }}>{safeText(r.sizeType)}</Text>
                      <Text style={{ width: mm(22), fontSize: 7.5, textAlign: 'right', fontFamily: 'NotoSansMono' }}>{r.before}</Text>
                      <Text style={{ width: mm(22), fontSize: 7.5, textAlign: 'right', fontFamily: 'NotoSansMono' }}>{r.gateIns}</Text>
                      <Text style={{ width: mm(22), fontSize: 7.5, textAlign: 'right', fontFamily: 'NotoSansMono' }}>{r.gateOuts}</Text>
                      <Text style={{ width: mm(22), fontSize: 7.5, textAlign: 'right', fontFamily: 'NotoSansMono' }}>{r.after}</Text>
                      <Text style={{ width: mm(22), fontSize: 7.5, textAlign: 'right', fontWeight: 700, color: ok ? '#047857' : '#B91C1C' }}>{ok ? 'OK' : 'DIFF'}</Text>
                    </View>
                  );
                })
              )}
            </View>
          </View>

          {/* Paper numbers */}
          <View>
            <Text style={{ fontSize: 8.5, fontWeight: 700, color: COLORS.navy, marginBottom: mm(1) }}>3. Backup Paper Numbers</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: mm(2) }}>
              {data.paperRanges.map((pr) => (
                <View key={pr.docType} style={{ width: mm(36), borderWidth: 0.3, borderColor: COLORS.border, padding: mm(1.5) }}>
                  <Text style={{ fontSize: 7, fontWeight: 700, color: COLORS.navy }}>{pr.docType}</Text>
                  <Text style={{ fontSize: 7, color: COLORS.slateMid }}>Used: {pr.used} · Free: {pr.unused}</Text>
                </View>
              ))}
            </View>
          </View>

          {/* Rejected rows */}
          {data.rejectedRows.length > 0 && (
            <View>
              <Text style={{ fontSize: 8.5, fontWeight: 700, color: '#B91C1C', marginBottom: mm(1) }}>4. Rejected Rows</Text>
              {data.rejectedRows.slice(0, 20).map((rr, idx) => (
                <Text key={idx} style={{ fontSize: 7.2, color: COLORS.navy }}>
                  • {rr.sheet} #{rr.rowNo} ({safeText(rr.containerNo)}): {rr.reason}
                </Text>
              ))}
            </View>
          )}
        </View>

        <Footer header={data.header} widthMm={190} />
      </Page>
    </Document>
  );
}
