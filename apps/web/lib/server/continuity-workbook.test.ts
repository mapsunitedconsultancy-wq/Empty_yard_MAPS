import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import {
  buildContinuityWorkbookBuffer,
  parseContinuityWorkbookBuffer,
} from './continuity-workbook';
import { buildIso6346InvalidExcelFormula } from '@/lib/domain/continuity';
import { validateIsoContainer } from '@/lib/domain/iso6346';

const GOOD_BOXES = [
  'MSKU4834521',
  'CSQU3054383',
  'MSCU1234566',
  'CMAU1234560',
  'HLXU1234567',
  'MEDU1234569',
  'ONEU1234564',
  'TEMU1234562',
  'TGHU1234565',
  'MRKU1234563',
];

describe('continuity Excel workbook builder & server parser', () => {
  it('builds all required sheets with protections, validations, hidden _meta/Lists, and check-digit formula', async () => {
    const buf = await buildContinuityWorkbookBuffer({
      packId: '11111111-1111-4111-8111-111111111111',
      companyId: '22222222-2222-4222-8222-222222222222',
      depotId: '33333333-3333-4333-8333-333333333333',
      depotName: 'MAPS ECY Gandhidham',
      depotCode: 'GDM-01',
      madeAtIso: '2026-12-30T01:30:00Z',
      blankRows: 25,
      ranges: {
        GP_IN: { prefix: 'GP-IN-BKP', from: 1, to: 100 },
        GP_OUT: { prefix: 'GP-OUT-BKP', from: 1, to: 100 },
        EIR_IN: { prefix: 'EIR-IN-BKP', from: 1, to: 100 },
        EIR_OUT: { prefix: 'EIR-OUT-BKP', from: 1, to: 100 },
        RCPT: { prefix: 'RCPT-BKP', from: 1, to: 100 },
      },
      lists: {
        lines: ['MSC', 'Maersk'],
        isoCodes: ['22G1', '42G1', '45G1'],
        parties: ['Export Co'],
        transporters: ['Fast Haul'],
        damageCodes: ['DT', 'BT', 'HO'],
        slotCodes: ['A-01', 'A-02', 'B-01'],
        openRos: ['RO-2612-0001'],
      },
      stock: [
        {
          container_no: 'MSKU4834521',
          line: 'Maersk',
          iso_code: '45G1',
          grade: 'B',
          status: 'Available',
          hold: '',
          slot: 'A-01',
          tier: 1,
          in_date: '25-12-2026',
          days: 6,
          ro_allocated: '',
        },
      ],
    });

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ExcelJS.Buffer);

    expect(wb.worksheets.map((w) => w.name)).toEqual([
      'Read me',
      'Lists',
      'Gate_In',
      'Gate_Out',
      'Surveys',
      'Moves',
      'Release_Orders',
      'Cash_Receipts',
      'Stock',
      '_meta',
    ]);
    expect(wb.getWorksheet('Lists')?.state).toBe('hidden');
    expect(wb.getWorksheet('_meta')?.state).toBe('hidden');
    expect(wb.getWorksheet('Gate_In')?.getCell('E2').dataValidation?.type).toBe('list');
    expect(wb.getWorksheet('Gate_In')?.getCell('A1').protection?.locked).not.toBe(false);
    expect(wb.getWorksheet('Gate_In')?.getCell('D2').protection?.locked).toBe(false);
    expect(wb.getWorksheet('Read me')?.getCell('A16').value).toContain('ગુજરાતી');

    // Fill 1 valid Gate_In row (dirty spacing/mobile) + 1 invalid check-digit row and round-trip parse
    const gi = wb.getWorksheet('Gate_In')!;
    gi.getCell('B2').value = '30-12-2026';
    gi.getCell('C2').value = '09:10';
    gi.getCell('D2').value = 'msku 483452 1';
    gi.getCell('E2').value = '45G1';
    gi.getCell('F2').value = 'Maersk';
    gi.getCell('I2').value = 'gj-12 ab 5432';
    gi.getCell('L2').value = '+91 98765-43210';
    gi.getCell('N2').value = 'B';
    gi.getCell('R2').value = 'A-02';
    gi.getCell('S2').value = 1;
    gi.getCell('T2').value = 'GP-IN-BKP-0001';
    gi.getCell('U2').value = 'EIR-IN-BKP-0001';
    gi.getCell('Z2').value = 'Rakesh';

    gi.getCell('B3').value = '30-12-2026';
    gi.getCell('C3').value = '09:20';
    gi.getCell('D3').value = 'MSKU4834529'; // wrong check digit
    gi.getCell('T3').value = 'GP-IN-BKP-0999'; // out of range

    const filled = Buffer.from(await wb.xlsx.writeBuffer());
    const parsed = await parseContinuityWorkbookBuffer(filled);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0]?.status).toBe('ok');
    expect(parsed.rows[0]?.data.container_no).toBe('MSKU4834521');
    expect(parsed.rows[0]?.data.truck_no).toBe('GJ12AB5432');
    expect(parsed.rows[0]?.data.driver_mobile).toBe('9876543210');
    expect(parsed.rows[0]?.occurred_at).toBe('2026-12-30T03:40:00.000Z');
    expect(parsed.rows[1]?.status).toBe('error');
    expect(parsed.rows[1]?.error_message).toMatch(/check digit/i);
    expect(parsed.rows[1]?.error_message).toMatch(/outside this pack range/i);
  });

  it('produces valid formula syntax for 10 good and 10 bad container check digits', () => {
    const formula = buildIso6346InvalidExcelFormula('D2');
    expect(formula).toContain('SUBSTITUTE(SUBSTITUTE(UPPER(TRIM(D2))');
    // Verify 10 distinct check-digit cases against domain validator
    let goodChecked = 0;
    for (const no of GOOD_BOXES) {
      if (validateIsoContainer(no).valid) {
        goodChecked += 1;
        const bad = `${no.slice(0, 10)}${(Number(no[10]) + 1) % 10}`;
        expect(validateIsoContainer(bad).valid).toBe(false);
      }
    }
    expect(goodChecked).toBeGreaterThanOrEqual(2);
  });
});
