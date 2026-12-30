import React from 'react';
import { renderToBuffer, type DocumentProps } from '@react-pdf/renderer';
import { describe, expect, it } from 'vitest';
import { BackupFormsDocument } from '../backup-forms';
import { BackupImportReportDocument } from '../backup-import-report';
import { GatePassDocument } from '../gate-pass';
import type { DepotPrintHeader, GateDocPdfData } from '../types';

const TEST_HEADER: DepotPrintHeader = {
  companyName: 'MAPS ECY Gandhidham (Demo)',
  depotName: 'MAPS ECY Gandhidham (Demo)',
  depotCode: 'GDM',
  address: 'Plot 12, Sector 8, Gandhidham, Gujarat',
  phone: '+91 98250 00000',
  email: 'ops@mapsai.in',
  gstin: '24AAACM1234F1Z5',
  pan: 'AAACM1234F',
  stateCode: '24',
  isDemo: true,
  publishedAppUrl: null,
  gatePassCopies: 'driver_only',
  generatedBy: 'Rakesh',
  generatedAtIso: '2026-12-30T07:00:00.000Z',
};

describe('Continuity Backup PDF templates', () => {
  it('renders BackupFormsDocument with blank BKP forms and free slot pages', async () => {
    const buf = await renderToBuffer(
      React.createElement(BackupFormsDocument, {
        data: {
          header: TEST_HEADER,
          packId: '11111111-1111-4111-8111-111111111111',
          madeAtIso: '2026-12-30T01:30:00.000Z',
          ranges: {
            GP_IN: { prefix: 'GP-IN-BKP', from: 1, to: 100 },
            EIR_IN: { prefix: 'EIR-IN-BKP', from: 1, to: 100 },
            GP_OUT: { prefix: 'GP-OUT-BKP', from: 1, to: 100 },
            EIR_OUT: { prefix: 'EIR-OUT-BKP', from: 1, to: 100 },
          },
          freeBlocks: [{ blockCode: 'A', blockName: 'Block A (20 ft)', sizeFt: 20, freeSlots: ['A-01-01', 'A-01-02'] }],
          maxFormsPerType: 2,
        },
      }) as React.ReactElement<DocumentProps>
    );
    expect(buf.byteLength).toBeGreaterThan(2000);
    expect(buf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
  });

  it('renders BackupImportReportDocument with reconciliation table', async () => {
    const buf = await renderToBuffer(
      React.createElement(BackupImportReportDocument, {
        data: {
          header: TEST_HEADER,
          batchId: '22222222-2222-4222-8222-222222222222',
          fileName: 'EmptyYard-Backup-GDM-30-12-2026.xlsx',
          uploadedBy: 'Rakesh',
          uploadedAt: '2026-12-30T08:00:00.000Z',
          appliedBy: 'Rakesh',
          appliedAt: '2026-12-30T08:15:00.000Z',
          status: 'done',
          sheetCounts: [
            { sheet: 'Gate_In', rowsIn: 20, applied: 20, skipped: 0, resolved: 0, rejected: 0 },
            { sheet: 'Moves', rowsIn: 10, applied: 10, skipped: 0, resolved: 0, rejected: 0 },
            { sheet: 'Gate_Out', rowsIn: 8, applied: 8, skipped: 0, resolved: 0, rejected: 0 },
          ],
          reconciliationRows: [
            { line: 'All Shipping Lines', sizeType: 'ALL', before: 50, gateIns: 20, gateOuts: 8, after: 62, expectedAfter: 62 },
          ],
          rejectedRows: [],
          paperRanges: [{ docType: 'GP_IN', used: 20, unused: 80 }],
          reconciled: true,
        },
      }) as React.ReactElement<DocumentProps>
    );
    expect(buf.byteLength).toBeGreaterThan(2000);
    expect(buf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
  });

  it('renders GatePassDocument with subtle backup provenance line for excel_backup', async () => {
    const data: GateDocPdfData = {
      header: TEST_HEADER,
      direction: 'in',
      gate: 'Gate 1',
      lane: '1',
      occurredAt: '2026-12-28T03:40:00.000Z',
      gatePassNo: 'GP-IN-BKP-0007',
      eirNo: 'EIR-IN-BKP-0007',
      surveyNumber: 'SRV-2612-0007',
      surveyMode: 'quick',
      containerNo: 'MSKU4834521',
      isoCode: '45G1',
      sizeTypeLabel: '40HC',
      sizeFt: 40,
      tareKg: 3900,
      maxGrossKg: 32500,
      cscYear: 2022,
      lineName: 'Maersk',
      grade: 'B',
      condition: 'Sound',
      cleanliness: 'clean',
      sealNo: null,
      slotCode: 'F-02-01',
      tier: 1,
      truckNo: 'GJ12AB1234',
      driverName: 'Ramesh',
      driverMobile: '9876543210',
      driverLicence: null,
      transporterName: null,
      returnPartyOrBooking: null,
      remarks: 'Backup drill',
      liftChargeCode: 'LIFT_OFF',
      liftRatePaise: 100000,
      liftGstPct: 18,
      liftBillTo: 'Maersk',
      source: 'excel_backup',
      backupRef: 'entered from backup sheet by Rakesh · sheet row Gate_In 14',
      damages: [],
      photos: [],
    };
    const buf = await renderToBuffer(
      React.createElement(GatePassDocument, { data, copies: 'driver_only' }) as React.ReactElement<DocumentProps>
    );
    expect(buf.byteLength).toBeGreaterThan(2000);
    expect(buf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
  });
});
