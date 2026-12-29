import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { buildFullDepotExcelBuffer } from './full-excel';

describe('full depot Excel (.xlsx) export builder', () => {
  it('builds a valid multi-sheet workbook, converts paise to INR, and strips sensitive keys', async () => {
    const buf = await buildFullDepotExcelBuffer(
      {
        depotName: 'MAPS ECY Gandhidham',
        depotCode: 'GDM-01',
        exportedBy: 'admin@test.in',
        exportedAtIso: '2026-12-29T10:30:00Z',
      },
      [
        {
          name: 'Invoices',
          label: 'Tax Invoices',
          rows: [
            {
              number: 'INV-2612-0001',
              taxable_paise: 125000,
              total_paise: 147500,
              created_at: '2026-12-29T10:30:00Z',
              api_key: 'SECRET-SHOULD-NOT-EXPORT',
              pin_hash: '$2b$hidden',
            },
          ],
        },
        {
          name: 'Washing Jobs',
          label: 'Washing Jobs',
          rows: [],
        },
      ]
    );

    expect(buf.byteLength).toBeGreaterThan(1000);

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ExcelJS.Buffer);

    expect(wb.worksheets.map((w) => w.name)).toEqual([
      'Summary',
      'Invoices',
      'Washing Jobs',
    ]);

    const invSheet = wb.getWorksheet('Invoices');
    expect(invSheet).toBeDefined();
    const headers = (invSheet!.getRow(1).values as Array<string | undefined>).filter(Boolean);
    expect(headers).toContain('Taxable (INR)');
    expect(headers).toContain('Total (INR)');
    expect(headers.some((h) => /api|pin/i.test(h ?? ''))).toBe(false);

    expect(invSheet!.getRow(2).getCell(2).value).toBe(1250);
    expect(invSheet!.getRow(2).getCell(3).value).toBe(1475);
    expect(invSheet!.getRow(2).getCell(4).value).toBe('29-12-2026 16:00');
  });
});
