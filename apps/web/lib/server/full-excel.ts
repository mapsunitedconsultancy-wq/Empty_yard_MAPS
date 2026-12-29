import ExcelJS from 'exceljs';
import { formatIstDateTime } from '@/lib/domain/dates';

export interface ExcelSheetDataset {
  name: string;
  label: string;
  rows: Array<Record<string, unknown>>;
  error?: string | null;
}

export interface FullExcelMeta {
  depotName: string;
  depotCode: string;
  exportedBy: string;
  exportedAtIso: string;
}

const SENSITIVE_KEY_PATTERN = /(password|pin_hash|hash|secret|token|api_key|private_key)/i;
const ISO_TS_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/;

function safeSheetName(raw: string): string {
  return raw.replace(/[:\\/?*[\]]/g, ' ').trim().slice(0, 31) || 'Sheet';
}

function humanizeHeader(key: string): string {
  if (key.endsWith('_paise')) {
    const base = key.slice(0, -6);
    return `${base.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())} (INR)`;
  }
  return key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

function formatCellValue(key: string, raw: unknown): string | number | boolean | null {
  if (raw === null || raw === undefined) return null;
  if (key.endsWith('_paise')) {
    const num = Number(raw);
    return Number.isFinite(num) ? Math.round(num) / 100 : null;
  }
  if (typeof raw === 'number' || typeof raw === 'boolean') return raw;
  if (typeof raw === 'string') {
    if (ISO_TS_PATTERN.test(raw)) {
      return formatIstDateTime(raw);
    }
    return raw;
  }
  try {
    return JSON.stringify(raw);
  } catch {
    return String(raw);
  }
}

export function sanitizeExportRows(
  rows: Array<Record<string, unknown>>
): Array<Record<string, unknown>> {
  return rows.map((row) => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) {
      if (SENSITIVE_KEY_PATTERN.test(k)) continue;
      out[k] = v;
    }
    return out;
  });
}

function computeColumns(rows: Array<Record<string, unknown>>): string[] {
  const seen = new Set<string>();
  const cols: string[] = [];
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (seen.has(key) || SENSITIVE_KEY_PATTERN.test(key)) continue;
      seen.add(key);
      cols.push(key);
    }
  }
  return cols;
}

/**
 * Builds a styled multi-sheet Excel (.xlsx) workbook containing all depot data.
 * Pure Node/ExcelJS helper — zero Supabase dependency, fully unit-testable.
 */
export async function buildFullDepotExcelBuffer(
  meta: FullExcelMeta,
  datasets: ExcelSheetDataset[]
): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'MAPS Empty Yard Pro';
  workbook.created = new Date(meta.exportedAtIso);
  workbook.modified = new Date(meta.exportedAtIso);

  // 1. Summary Cover Sheet
  const summary = workbook.addWorksheet('Summary', {
    views: [{ state: 'frozen', ySplit: 6 }],
    properties: { tabColor: { argb: 'FFE88B2A' } },
  });

  summary.columns = [
    { width: 26 },
    { width: 34 },
    { width: 14 },
    { width: 26 },
  ];

  summary.mergeCells('A1:D1');
  const titleCell = summary.getCell('A1');
  titleCell.value = `MAPS Empty Yard Pro — Full Depot Data Export`;
  titleCell.font = { bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
  titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0A1628' } };
  titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
  summary.getRow(1).height = 28;

  summary.getCell('A2').value = 'Depot';
  summary.getCell('B2').value = `${meta.depotName} (${meta.depotCode})`;
  summary.getCell('A3').value = 'Exported By';
  summary.getCell('B3').value = meta.exportedBy;
  summary.getCell('A4').value = 'Exported At (IST)';
  summary.getCell('B4').value = formatIstDateTime(meta.exportedAtIso);
  for (let r = 2; r <= 4; r += 1) {
    summary.getCell(`A${r}`).font = { bold: true, color: { argb: 'FF334155' } };
  }

  const hdrRow = summary.getRow(6);
  hdrRow.values = ['Sheet Name', 'Module / Table', 'Rows', 'Status'];
  hdrRow.height = 22;
  hdrRow.eachCell((cell) => {
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0A1628' } };
    cell.alignment = { vertical: 'middle', horizontal: 'left' };
  });

  let totalRows = 0;
  for (const ds of datasets) {
    const rowCount = ds.rows.length;
    totalRows += rowCount;
    const r = summary.addRow([
      safeSheetName(ds.name),
      ds.label,
      rowCount,
      ds.error ? `Skipped: ${ds.error}` : rowCount === 0 ? 'Empty' : 'Included',
    ]);
    r.getCell(3).numFmt = '#,##0';
    if (ds.error) {
      r.getCell(4).font = { color: { argb: 'FFB91C1C' } };
    } else if (rowCount > 0) {
      r.getCell(4).font = { color: { argb: 'FF047857' } };
    }
  }

  const totalRow = summary.addRow(['TOTAL', `${datasets.length} sheets`, totalRows, 'Complete']);
  totalRow.font = { bold: true };
  totalRow.getCell(3).numFmt = '#,##0';

  // 2. Data Sheets
  for (const ds of datasets) {
    const sheetName = safeSheetName(ds.name);
    const ws = workbook.addWorksheet(sheetName, {
      views: [{ state: 'frozen', ySplit: 1 }],
    });

    const cleanRows = sanitizeExportRows(ds.rows);
    const cols = computeColumns(cleanRows);

    if (cols.length === 0) {
      ws.columns = [{ header: 'Info', key: 'info', width: 48 }];
      ws.addRow({ info: ds.error ? `Unavailable: ${ds.error}` : 'No records found for this depot.' });
      ws.getRow(1).eachCell((cell) => {
        cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0A1628' } };
      });
      continue;
    }

    ws.columns = cols.map((key) => {
      const header = humanizeHeader(key);
      let maxLen = header.length;
      for (const row of cleanRows.slice(0, 100)) {
        const val = formatCellValue(key, row[key]);
        const len = val === null ? 0 : String(val).length;
        if (len > maxLen) maxLen = len;
      }
      return {
        header,
        key,
        width: Math.min(44, Math.max(12, maxLen + 2)),
      };
    });

    const headerRow = ws.getRow(1);
    headerRow.height = 22;
    headerRow.eachCell((cell) => {
      cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0A1628' } };
      cell.alignment = { vertical: 'middle', horizontal: 'left' };
    });

    for (const row of cleanRows) {
      const formatted: Record<string, string | number | boolean | null> = {};
      for (const key of cols) {
        formatted[key] = formatCellValue(key, row[key]);
      }
      const added = ws.addRow(formatted);
      cols.forEach((key, idx) => {
        if (key.endsWith('_paise')) {
          added.getCell(idx + 1).numFmt = '#,##0.00';
        }
      });
    }

    ws.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: 1, column: cols.length },
    };
  }

  const out = await workbook.xlsx.writeBuffer();
  return Buffer.from(out);
}
