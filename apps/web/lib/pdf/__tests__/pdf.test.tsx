// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { renderToBuffer } from '@react-pdf/renderer';
import {
  ChargesStatementDocument,
  CleaningCertDocument,
  EirDocument,
  EstimateDocument,
  GatePassDocument,
  PtiCertDocument,
  ReleaseOrderDocument,
  TaxInvoiceDocument,
  SurveyReportDocument,
  buildSignedQrCode,
  formatSlotWithLongForm,
  mm,
  safeText,
} from '../index';
import type {
  ChargesStatementPdfData,
  CleaningCertPdfData,
  DepotPrintHeader,
  EstimatePdfData,
  GateDocPdfData,
  PtiCertPdfData,
  ReleaseOrderPdfData,
  TaxInvoicePdfData,
} from '../types';
import { bufferToSafePdfImageDataUrl } from '../data';
import { computeLineTaxablePaise } from '@/lib/domain/money';

const SAMPLE_HEADER: DepotPrintHeader = {
  companyName: 'MAPS Empty Container Yard Private Limited (Gandhidham Terminal)',
  depotName: 'MAPS ECY Gandhidham',
  depotCode: 'MAPS-GDM',
  address: 'Plot 14-18, Sector 9, Kandla Port Link Road, Gandhidham, Gujarat 370201',
  phone: '+91-2836-221100',
  email: 'ops@mapsecy.example',
  gstin: '24AABCM1234F1Z5',
  pan: 'AABCM1234F',
  stateCode: '24',
  isDemo: false,
  publishedAppUrl: 'https://maps-eyp.example',
  gatePassCopies: 'driver_only',
  bankDetails: 'HDFC Bank Gandhidham · A/C 50200012345678 · IFSC HDFC0000123',
  generatedBy: 'ops@mapsecy.example',
  generatedAtIso: '2026-12-23T08:00:00Z',
};

const SAMPLE_GATE_DOC: GateDocPdfData = {
  header: SAMPLE_HEADER,
  direction: 'in',
  gate: 'Gate 1',
  lane: 'L2',
  occurredAt: '2026-12-23T07:45:00Z',
  gatePassNo: 'GP-IN-2612-0842',
  eirNo: 'EIR-IN-2612-0842',
  surveyNumber: 'SRV-2612-0842',
  surveyMode: 'full',
  containerNo: 'MSKU4834521',
  isoCode: '45G1',
  sizeTypeLabel: '40ft High Cube',
  sizeFt: 40,
  tareKg: 3900,
  maxGrossKg: 32500,
  cscYear: 2029,
  lineName: 'Mediterranean Shipping Company S.A. (India Agency)',
  grade: 'A',
  condition: 'Sound',
  cleanliness: 'Clean & odour-free',
  sealNo: 'SEAL-778899',
  slotCode: 'C-04-07-2',
  tier: 2,
  truckNo: 'GJ12AT5432',
  driverName: 'Rameshbhai Parmar',
  driverMobile: '+91 98250 12345',
  driverLicence: 'GJ12 20180004321',
  transporterName: 'Kutch Highway Logistics & Fleet Carriers Pvt Ltd',
  returnPartyOrBooking: 'Adani Mundra Exports Pvt Ltd',
  remarks: 'Long sample remark verifying text wraps cleanly inside the A4 box without overflowing margins.',
  liftChargeCode: 'LIFT_OFF',
  liftRatePaise: 95000,
  liftGstPct: 18,
  liftBillTo: 'MSC',
  damages: [],
  photos: [],
};

function countPdfPages(buffer: Buffer): number {
  const text = buffer.toString('latin1');
  const matches = text.match(/\/Type\s*\/Page\b(?!s)/g);
  return matches ? matches.length : 0;
}

describe('PDF Print Engine (mm-exact A4 templates)', () => {
  it('verifies mm() conversion, safeText(), slot long form, and signed QR short code', () => {
    expect(mm(25.4)).toBeCloseTo(72, 4);
    expect(safeText(null)).toBe('—');
    expect(safeText(undefined)).toBe('—');
    expect(safeText(Number.NaN)).toBe('—');
    expect(safeText('undefined')).toBe('—');
    expect(formatSlotWithLongForm('C-04-07', 2)).toEqual({
      short: 'C-04-07-2',
      long: 'Block C · Bay 04 · Row 07 · Tier 2',
    });

    const qr = buildSignedQrCode('GP-IN-2612-0842');
    expect(qr).toMatch(/^GP-IN-2612-0842\.[0-9A-F]{8}$/);
    expect(qr).not.toContain('950');
    expect(qr).not.toContain('98250');
  });

  it('embeds Inter and Noto Sans Mono TTF files cleanly', () => {
    const fontDir = path.join(process.cwd(), 'lib', 'pdf', 'fonts');
    for (const file of [
      'Inter-Regular.ttf',
      'Inter-SemiBold.ttf',
      'Inter-Bold.ttf',
      'NotoSansMono-Regular.ttf',
      'NotoSansMono-Bold.ttf',
    ]) {
      const fullPath = path.join(fontDir, file);
      expect(fs.existsSync(fullPath)).toBe(true);
      expect(fs.statSync(fullPath).size).toBeGreaterThan(100_000);
    }
  });

  it('renders Gate Pass strictly in A5 Horizontal (1 page driver_only, 2 pages two_per_a4)', async () => {
    const bufSingle = await renderToBuffer(
      <GatePassDocument data={SAMPLE_GATE_DOC} copies="driver_only" />
    );
    expect(bufSingle.subarray(0, 5).toString()).toBe('%PDF-');
    expect(countPdfPages(bufSingle)).toBe(1);
    const pdfSingleText = bufSingle.toString('latin1');
    expect(pdfSingleText).toContain('595.2');
    expect(pdfSingleText).toContain('419.5');

    const bufTwo = await renderToBuffer(
      <GatePassDocument data={{ ...SAMPLE_GATE_DOC, reprint: true }} copies="two_per_a4" />
    );
    expect(bufTwo.subarray(0, 5).toString()).toBe('%PDF-');
    expect(countPdfPages(bufTwo)).toBe(2);
  });

  it('renders EIR on 1 page for <=6 damages and 2 pages for >6 damages', async () => {
    const buf1 = await renderToBuffer(<EirDocument data={SAMPLE_GATE_DOC} />);
    expect(buf1.subarray(0, 5).toString()).toBe('%PDF-');
    expect(countPdfPages(buf1)).toBe(1);

    const manyDamages = Array.from({ length: 8 }, (_, i) => ({
      face: i % 2 === 0 ? 'LEFT' : 'RIGHT',
      x: 20 + i * 8,
      y: 30,
      damageCode: 'DT',
      sizeCm: 12,
      remark: `Dent ${i + 1}`,
    }));
    const buf2 = await renderToBuffer(
      <EirDocument data={{ ...SAMPLE_GATE_DOC, damages: manyDamages }} />
    );
    expect(countPdfPages(buf2)).toBe(2);
  });

  it('renders Charges Statement (CS-) with exact qty * rate = taxable lines', async () => {
    const csData: ChargesStatementPdfData = {
      header: SAMPLE_HEADER,
      statementNo: 'CS-2612-0012',
      containerNo: 'MSKU4834521',
      isoCode: '45G1',
      lineName: 'MSC',
      inAt: '2026-12-10T05:00:00Z',
      outAt: '2026-12-23T07:45:00Z',
      dwellDays: 14,
      lines: [
        {
          chargeCode: 'LIFT_OFF',
          tariffName: 'MSC Contract 2026',
          qty: 1,
          unit: 'per_box',
          ratePaise: 95000,
          taxablePaise: 95000,
          sac: '996719',
          gstPct: 18,
          cgstPaise: 8550,
          sgstPaise: 8550,
          igstPaise: 0,
          gstPaise: 17100,
          totalPaise: 112100,
          billTo: 'line',
          billToName: 'MSC',
          billToGstin: '24AABCM1234F1Z5',
        },
        {
          chargeCode: 'STORAGE',
          tariffName: 'MSC Contract 2026',
          qty: 7,
          unit: 'per_day',
          ratePaise: 12000,
          taxablePaise: 84000,
          sac: '996719',
          gstPct: 18,
          cgstPaise: 7560,
          sgstPaise: 7560,
          igstPaise: 0,
          gstPaise: 15120,
          totalPaise: 99120,
          billTo: 'party',
          billToName: 'Adani Exports',
          billToGstin: '24AAACA1234A1Z1',
        },
      ],
    };

    for (const line of csData.lines) {
      expect(computeLineTaxablePaise(line.qty, BigInt(line.ratePaise))).toBe(BigInt(line.taxablePaise));
    }

    const buf = await renderToBuffer(<ChargesStatementDocument data={csData} />);
    expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(countPdfPages(buf)).toBe(1);
  });

  it('renders Survey Report, Estimate, Cleaning Cert, PTI Cert, Tax Invoice (with IRN), and Release Order', async () => {
    const srvBuf = await renderToBuffer(<SurveyReportDocument data={SAMPLE_GATE_DOC} />);
    expect(srvBuf.subarray(0, 5).toString()).toBe('%PDF-');

    const estData: EstimatePdfData = {
      header: SAMPLE_HEADER,
      estimateNo: 'EST-2612-0005',
      status: 'sent',
      containerNo: 'MSKU4834521',
      isoCode: '45G1',
      partyName: 'MSC',
      totalPaise: 150000,
      approvedPaise: 0,
      sentAt: '2026-12-23T08:00:00Z',
      decidedAt: null,
      approvalRef: null,
      lines: [
        {
          locationCode: 'LS1N',
          component: 'SIDE PANEL',
          damageCode: 'DT',
          methodCode: 'STR',
          qty: 1,
          labourHrs: 1.5,
          labourPaise: 90000,
          materialPaise: 60000,
          lineTotalPaise: 150000,
          payer: 'line',
          lineStatus: 'pending',
        },
      ],
    };
    const estBuf = await renderToBuffer(<EstimateDocument data={estData} />);
    expect(estBuf.subarray(0, 5).toString()).toBe('%PDF-');

    const washData: CleaningCertPdfData = {
      header: SAMPLE_HEADER,
      certificateNo: 'CC-2612-0009',
      containerNo: 'MSKU4834521',
      isoCode: '45G1',
      lineName: 'MSC',
      washTypeCode: 'CHEM',
      washTypeName: 'Chemical Wash',
      beforeGrade: 'C',
      afterGrade: 'A',
      startedAt: '2026-12-23T06:00:00Z',
      doneAt: '2026-12-23T07:00:00Z',
    };
    const washBuf = await renderToBuffer(<CleaningCertDocument data={washData} />);
    expect(washBuf.subarray(0, 5).toString()).toBe('%PDF-');

    const ptiData: PtiCertPdfData = {
      header: SAMPLE_HEADER,
      certificateNo: 'PTI-2612-0004',
      containerNo: 'MSKU4834521',
      isoCode: '45R1',
      lineName: 'Maersk',
      unitMake: 'Carrier PrimeLINE',
      setPointC: -18,
      supplyAirC: -18.1,
      returnAirC: -17.6,
      alarms: '',
      result: 'pass',
      checkedAt: '2026-12-23T07:30:00Z',
    };
    const ptiBuf = await renderToBuffer(<PtiCertDocument data={ptiData} />);
    expect(ptiBuf.subarray(0, 5).toString()).toBe('%PDF-');

    const invData: TaxInvoicePdfData = {
      header: SAMPLE_HEADER,
      kind: 'tax',
      number: 'INV-2026-27-0001',
      fy: '2026-27',
      status: 'final',
      finalisedAt: '2026-12-23T08:00:00Z',
      dueDate: '2027-01-22',
      periodFrom: '2026-12-01',
      periodTo: '2026-12-23',
      buyerName: 'Mediterranean Shipping Company S.A.',
      buyerGstin: '24AABCM1234F1Z5',
      buyerStateCode: '24',
      buyerAddress: 'Gandhidham, Gujarat',
      placeOfSupply: '24',
      taxablePaise: 5320000,
      cgstPaise: 478800,
      sgstPaise: 478800,
      igstPaise: 0,
      roundOffPaise: 0,
      totalPaise: 6277600,
      irn: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2',
      ackNo: '122612345678901',
      ackAt: '23-12-2026 13:30 IST',
      signedQr: 'INV-2026-27-0001|24AABCM1234F1Z5',
      lines: [
        {
          description: 'Lift-off (Gate In) · 40HC',
          tariffName: 'MSC Contract 2026',
          sac: '996719',
          qty: 56,
          ratePaise: 95000,
          taxablePaise: 5320000,
          gstPct: 18,
          cgstPaise: 478800,
          sgstPaise: 478800,
          igstPaise: 0,
          totalPaise: 6277600,
        },
      ],
    };
    expect(computeLineTaxablePaise(56, 95000n)).toBe(5320000n);
    const invBuf = await renderToBuffer(<TaxInvoiceDocument data={invData} />);
    expect(invBuf.subarray(0, 5).toString()).toBe('%PDF-');

    const roData: ReleaseOrderPdfData = {
      header: SAMPLE_HEADER,
      number: 'RO-2612-0011',
      bookingNo: 'BKG-MUNDRA-9921',
      lineName: 'MSC',
      exporterName: 'Kutch Agro Exports',
      vessel: 'MSC ANNA',
      voyage: '2642W',
      pod: 'JEBEL ALI',
      validTill: '2026-12-31',
      status: 'open',
      lines: [{ sizeType: '40HC', grade: 'A', qty: 10, issued: 3 }],
      allocatedBoxes: [
        {
          containerNo: 'MSKU4834521',
          isoCode: '45G1',
          grade: 'A',
          slotCode: 'C-04-07',
          tier: 2,
          dwellDays: 14,
        },
      ],
    };
    const roBuf = await renderToBuffer(<ReleaseOrderDocument data={roData} />);
    expect(roBuf.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('validates PDF photo bytes strictly by JPEG/PNG magic headers', () => {
    const validPng = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
      'base64'
    );
    expect(bufferToSafePdfImageDataUrl(validPng)).toMatch(/^data:image\/png;base64,/);

    const fakeJpeg = Buffer.alloc(64);
    fakeJpeg[0] = 0xff;
    fakeJpeg[1] = 0xd8;
    expect(bufferToSafePdfImageDataUrl(fakeJpeg)).toMatch(/^data:image\/jpeg;base64,/);

    const webpLike = Buffer.from('RIFF0000WEBPVP8 00000000000000000000000000000000');
    expect(bufferToSafePdfImageDataUrl(webpLike)).toBeNull();
    expect(bufferToSafePdfImageDataUrl(Buffer.from('not an image'))).toBeNull();
    expect(bufferToSafePdfImageDataUrl(Buffer.alloc(0))).toBeNull();
  });

  it('renders Survey Report with real embedded PNG photos across alias slot codes', async () => {
    const pngDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const aliasCodes = [
      'front_no',
      'back',
      'left_side',
      'right_side',
      'roof_top',
      'door_closed',
      'inside',
      'csc_plate',
    ];
    const srvWithPhotos: GateDocPdfData = {
      ...SAMPLE_GATE_DOC,
      photos: aliasCodes.map((code) => ({
        slotCode: code,
        label: code,
        url: pngDataUrl,
        isSample: false,
      })),
    };

    const buf = await renderToBuffer(<SurveyReportDocument data={srvWithPhotos} />);
    expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(countPdfPages(buf)).toBeGreaterThanOrEqual(1);

    const eirBuf = await renderToBuffer(<EirDocument data={srvWithPhotos} />);
    expect(eirBuf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(countPdfPages(eirBuf)).toBe(1);
  });
});
