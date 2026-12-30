import ExcelJS from 'exceljs';
import {
  BACKUP_DOC_PREFIXES,
  CONTINUITY_CLEANLINESS,
  CONTINUITY_CONDITIONS,
  CONTINUITY_FACES,
  CONTINUITY_GRADES,
  CONTINUITY_IN_TYPES,
  CONTINUITY_PAYMENT_MODES,
  CONTINUITY_SHEETS,
  CONTINUITY_TEMPLATE_VERSION,
  SHEET_ORDER,
  buildIso6346InvalidExcelFormula,
  cleanContainerNo,
  cleanPaperNo,
  cleanRupeesToPaise,
  cleanTruckNo,
  formatBackupNumber,
  normalizeInMobile,
  parseBackupBool,
  parseBackupNumberSeq,
  parseIstDateOnly,
  parseIstDateTimeToIso,
  sortImportRowsByTime,
  validateBackupContainer,
  type BackupDocType,
  type BackupRangesMap,
  type ContinuitySheetName,
} from '@/lib/domain/continuity';
import { formatIstDateTime } from '@/lib/domain/dates';

export interface ContinuityPackLists {
  lines: string[];
  isoCodes: string[];
  parties: string[];
  transporters: string[];
  damageCodes: string[];
  slotCodes: string[];
  openRos: string[];
}

export interface ContinuityStockRow {
  container_no: string;
  line: string;
  iso_code: string;
  grade: string;
  status: string;
  hold: string;
  slot: string;
  tier: number | null;
  in_date: string;
  days: number;
  ro_allocated: string;
}

export interface BuildContinuityWorkbookInput {
  packId: string;
  companyId: string;
  depotId: string;
  depotName: string;
  depotCode: string;
  supportPhone?: string | null;
  madeAtIso: string;
  ranges: BackupRangesMap;
  lists: ContinuityPackLists;
  stock: ContinuityStockRow[];
  blankRows?: number;
}

const DATA_ROWS_DEFAULT = 500;
const HEADER_FILL = { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FFFEF08A' } };
const NAVY_FILL = { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FF0A1628' } };
const RED_FILL = { type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb: 'FFFEE2E2' } };
const RED_FONT = { color: { argb: 'FF991B1B' }, bold: true };
const THIN_BORDER = {
  top: { style: 'thin' as const, color: { argb: 'FFCBD5E1' } },
  left: { style: 'thin' as const, color: { argb: 'FFCBD5E1' } },
  bottom: { style: 'thin' as const, color: { argb: 'FFCBD5E1' } },
  right: { style: 'thin' as const, color: { argb: 'FFCBD5E1' } },
};

function colLetter(idx1Based: number): string {
  let n = idx1Based;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function setupSheetCommon(ws: ExcelJS.Worksheet, headers: string[], widths: number[], dataRows: number) {
  ws.columns = headers.map((header, i) => ({
    header,
    width: widths[i] ?? Math.max(14, header.length + 3),
  }));

  const hdr = ws.getRow(1);
  hdr.height = 24;
  hdr.eachCell((cell) => {
    cell.fill = HEADER_FILL;
    cell.font = { bold: true, size: 10, color: { argb: 'FF0A1628' } };
    cell.alignment = { vertical: 'middle', horizontal: 'left', wrapText: true };
    cell.border = THIN_BORDER;
    cell.protection = { locked: true };
  });

  // Pre-fill row numbers & unlock data entry cells
  for (let r = 2; r <= dataRows + 1; r += 1) {
    const row = ws.getRow(r);
    row.getCell(1).value = r - 1;
    row.getCell(1).protection = { locked: true };
    row.getCell(1).font = { color: { argb: 'FF64748B' }, size: 9 };
    for (let c = 2; c <= headers.length; c += 1) {
      const cell = row.getCell(c);
      cell.protection = { locked: false };
      cell.border = THIN_BORDER;
    }
  }

  ws.views = [{ state: 'frozen', ySplit: 1 }];
  ws.pageSetup = {
    paperSize: 9, // A4
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    printTitlesRow: '1:1',
  };
  ws.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: headers.length },
  };
}

function applyListValidation(
  ws: ExcelJS.Worksheet,
  colIdx: number,
  dataRows: number,
  formula: string,
  allowBlank = true,
  errorStyle: 'stop' | 'warning' | 'information' = 'warning'
) {
  const letter = colLetter(colIdx);
  for (let r = 2; r <= dataRows + 1; r += 1) {
    ws.getCell(`${letter}${r}`).dataValidation = {
      type: 'list',
      allowBlank,
      formulae: [formula],
      errorStyle,
      showErrorMessage: true,
      errorTitle: 'Check value',
      error: 'Choose a value from the dropdown list.',
    };
  }
}

function addDupAndRangeRule(
  ws: ExcelJS.Worksheet,
  colIdx: number,
  dataRows: number,
  docType: BackupDocType,
  range: { prefix: string; from: number; to: number } | undefined
) {
  const letter = colLetter(colIdx);
  const ref = `${letter}2:${letter}${dataRows + 1}`;
  const first = `${letter}2`;
  const parts = [`COUNTIF($${letter}$2:$${letter}$${dataRows + 1},${first})>1`];
  if (range) {
    const pfxLen = range.prefix.length + 1;
    parts.push(
      `LEFT(UPPER(TRIM(${first})),${pfxLen})<>"${range.prefix}-"`,
      `VALUE(MID(TRIM(${first}),${pfxLen + 1},10))<${range.from}`,
      `VALUE(MID(TRIM(${first}),${pfxLen + 1},10))>${range.to}`
    );
  }
  ws.addConditionalFormatting({
    ref,
    rules: [
      {
        type: 'expression',
        priority: 2,
        formulae: [`AND(LEN(TRIM(${first}))>0,OR(${parts.join(',')}))`],
        style: { fill: RED_FILL, font: RED_FONT },
      },
    ],
  });
}

function addDateTimeMobileRules(
  ws: ExcelJS.Worksheet,
  dataRows: number,
  opts: { dateCol?: number; timeCol?: number; containerCol?: number; mobileCol?: number }
) {
  if (opts.containerCol) {
    const l = colLetter(opts.containerCol);
    ws.addConditionalFormatting({
      ref: `${l}2:${l}${dataRows + 1}`,
      rules: [
        {
          type: 'expression',
          priority: 1,
          formulae: [buildIso6346InvalidExcelFormula(`${l}2`)],
          style: { fill: RED_FILL, font: RED_FONT },
        },
      ],
    });
  }
  if (opts.dateCol) {
    const l = colLetter(opts.dateCol);
    for (let r = 2; r <= dataRows + 1; r += 1) {
      ws.getCell(`${l}${r}`).numFmt = 'dd-mm-yyyy';
    }
    ws.addConditionalFormatting({
      ref: `${l}2:${l}${dataRows + 1}`,
      rules: [
        {
          type: 'expression',
          priority: 3,
          formulae: [
            `AND(LEN(TRIM(${l}2))>0,NOT(ISNUMBER(${l}2)),NOT(ISNUMBER(DATEVALUE(${l}2))))`,
          ],
          style: { fill: RED_FILL, font: RED_FONT },
        },
      ],
    });
  }
  if (opts.timeCol) {
    const l = colLetter(opts.timeCol);
    for (let r = 2; r <= dataRows + 1; r += 1) {
      ws.getCell(`${l}${r}`).numFmt = 'hh:mm';
    }
  }
  if (opts.mobileCol) {
    const l = colLetter(opts.mobileCol);
    ws.addConditionalFormatting({
      ref: `${l}2:${l}${dataRows + 1}`,
      rules: [
        {
          type: 'expression',
          priority: 4,
          formulae: [`AND(LEN(TRIM(${l}2))>0,LEN(SUBSTITUTE(SUBSTITUTE(SUBSTITUTE(TRIM(${l}2)," ",""),"-",""),"+91",""))<>10)`],
          style: { fill: RED_FILL, font: RED_FONT },
        },
      ],
    });
  }
}

export async function buildContinuityWorkbookBuffer(
  input: BuildContinuityWorkbookInput
): Promise<Buffer> {
  const dataRows = input.blankRows ?? DATA_ROWS_DEFAULT;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'MAPS Empty Yard Pro';
  wb.created = new Date(input.madeAtIso);
  wb.modified = new Date(input.madeAtIso);

  // 1. Read me (English + Gujarati)
  const readme = wb.addWorksheet('Read me', {
    properties: { tabColor: { argb: 'FFE88B2A' } },
  });
  readme.columns = [{ width: 90 }];
  readme.mergeCells('A1:A1');
  const title = readme.getCell('A1');
  title.value = `MAPS Empty Yard Pro — Emergency Backup Pack (${input.depotName} · ${input.depotCode})`;
  title.font = { bold: true, size: 15, color: { argb: 'FFFFFFFF' } };
  title.fill = NAVY_FILL;
  readme.getRow(1).height = 30;

  const rangeSummary = (['GP_IN', 'GP_OUT', 'EIR_IN', 'EIR_OUT', 'RCPT'] as BackupDocType[])
    .map((dt) => {
      const r = input.ranges[dt];
      if (!r) return `${dt}: —`;
      return `${dt}: ${formatBackupNumber(dt, r.from)} to ${formatBackupNumber(dt, r.to)}`;
    })
    .join('   |   ');

  const lines: Array<[string, boolean?]> = [
    [`Pack Made (IST): ${formatIstDateTime(input.madeAtIso)}  |  Template Version: ${CONTINUITY_TEMPLATE_VERSION}  |  Pack ID: ${input.packId}`],
    [`Paper Number Ranges: ${rangeSummary}`, true],
    [`Support / Emergency Call: ${input.supportPhone || 'Depot Manager / Support Desk'}`],
    [''],
    ['HOW TO USE THIS FILE (ENGLISH)', true],
    ['1. If the software is down and you do not have today\'s pack, use the latest pack you have. Old packs still import correctly.'],
    ['2. DO NOT change the yellow header rows or rename any sheet tabs.'],
    ['3. Write one truck per row in Gate_In or Gate_Out. Write Date as DD-MM-YYYY and Time as 24h HH:MM (IST).'],
    ['4. Use the dropdown lists for Size/Type, Line, Grade, Slot, In Type, Condition, Cleanliness, and Release Order.'],
    ['5. A RED cell means a mistake: wrong container check digit, bad date, mobile not 10 digits, or duplicate/out-of-range paper number.'],
    ['6. Give the driver the blank paper Gate Pass with the matching BKP number. Keep the EIR copy at the gate.'],
    ['7. For damages, add rows in Surveys (linked by Container No + Gate In / Gate Out). For yard shifts, use Moves.'],
    ['8. When the software is back, open Backup -> Import backup sheet and upload this Excel file.'],
    [''],
    ['આ ફાઇલ કેવી રીતે વાપરવી (ગુજરાતી)', true],
    ['1. જો સોફ્ટવેર બંધ હોય અને આજનું પેક ન હોય, તો છેલ્લું જૂનું પેક વાપરો. જૂના પેક પણ યોગ્ય રીતે ઇમ્પોર્ટ થશે.'],
    ['2. પીળી હેડર લાઇન કે શીટના નામ બદલશો નહીં.'],
    ['3. દરેક ટ્રક માટે Gate_In અથવા Gate_Out માં એક લાઇન ભરો. તારીખ DD-MM-YYYY અને સમય 24-કલાક HH:MM (IST) માં લખો.'],
    ['4. Size/Type, Line, Grade, Slot અને RO માટે ડ્રોપડાઉન લિસ્ટ વાપરો.'],
    ['5. લાલ (RED) સેલ એટલે ભૂલ: ખોટો કન્ટેનર ચેક ડિજિટ, ખોટી તારીખ, 10 અંકથી ઓછો મોબાઇલ, અથવા ડુપ્લિકેટ BKP નંબર.'],
    ['6. ડ્રાઇવરને BKP નંબરવાળો કાગળનો Gate Pass આપો અને EIR નકલ ગેટ પર રાખો.'],
    ['7. નુકસાન માટે Surveys શીટમાં અને શિફ્ટિંગ માટે Moves શીટમાં એન્ટ્રી કરો.'],
    ['8. સોફ્ટવેર ચાલુ થતાં Backup -> Import backup sheet માં આ Excel ફાઇલ અપલોડ કરો.'],
  ];

  lines.forEach(([txt, bold], idx) => {
    const row = readme.getRow(idx + 2);
    const cell = row.getCell(1);
    cell.value = txt;
    cell.font = { size: bold ? 12 : 11, bold: Boolean(bold), color: { argb: 'FF0A1628' } };
    cell.alignment = { wrapText: true, vertical: 'middle' };
    row.height = txt ? (bold ? 22 : 20) : 10;
  });
  await readme.protect('', { selectLockedCells: true, selectUnlockedCells: true });

  // 2. Hidden protected Lists sheet (data validations read from here)
  const listsWs = wb.addWorksheet('Lists', { state: 'hidden' });
  const listCols: Array<{ header: string; values: readonly string[] }> = [
    { header: 'Lines', values: input.lists.lines.length ? input.lists.lines : ['MSC'] },
    { header: 'ISO_Codes', values: input.lists.isoCodes.length ? input.lists.isoCodes : ['22G1', '42G1', '45G1', '22R1', '45R1'] },
    { header: 'Grades', values: CONTINUITY_GRADES },
    { header: 'In_Types', values: CONTINUITY_IN_TYPES },
    { header: 'Conditions', values: CONTINUITY_CONDITIONS },
    { header: 'Cleanliness', values: CONTINUITY_CLEANLINESS },
    { header: 'Faces', values: CONTINUITY_FACES },
    { header: 'Damage_Codes', values: input.lists.damageCodes.length ? input.lists.damageCodes : ['DT', 'BT', 'HO', 'CU', 'BR', 'MS', 'CO', 'DY'] },
    { header: 'Parties', values: input.lists.parties.length ? input.lists.parties : ['—'] },
    { header: 'Transporters', values: input.lists.transporters.length ? input.lists.transporters : ['—'] },
    { header: 'Slot_Codes', values: input.lists.slotCodes.length ? input.lists.slotCodes : ['A-01'] },
    { header: 'Open_ROs', values: input.lists.openRos.length ? input.lists.openRos : [''] },
    { header: 'YesNo', values: ['Yes', 'No'] },
    { header: 'Directions', values: ['Gate In', 'Gate Out'] },
    { header: 'Payment_Modes', values: CONTINUITY_PAYMENT_MODES },
  ];

  listCols.forEach((col, i) => {
    const c = i + 1;
    listsWs.getCell(1, c).value = col.header;
    col.values.forEach((val, rIdx) => {
      listsWs.getCell(rIdx + 2, c).value = val;
    });
  });
  await listsWs.protect('', { selectLockedCells: true });

  const listRange = (colIdx1: number) => {
    const letter = colLetter(colIdx1);
    const len = Math.max(1, listCols[colIdx1 - 1]!.values.length);
    return `Lists!$${letter}$2:$${letter}$${len + 1}`;
  };

  // 3. Gate_In sheet
  const gateInHeaders = [
    'Row No', 'Date (DD-MM-YYYY)', 'Time (HH:MM)', 'Container No', 'Size/Type',
    'Line', 'In Type', 'From (Party)', 'Truck No', 'Transporter',
    'Driver Name', 'Driver Mobile', 'Driver Licence', 'Grade', 'Condition',
    'Cleanliness', 'Seal No', 'Slot', 'Tier', 'Gate Pass No (BKP)',
    'EIR No (BKP)', 'Photos on Phone', 'LOLO Cash (Rs)', 'Receipt No (BKP)',
    'Remarks', 'Entered by',
  ];
  const gi = wb.addWorksheet('Gate_In', { properties: { tabColor: { argb: 'FF2C7A72' } } });
  setupSheetCommon(gi, gateInHeaders, [8, 15, 11, 16, 11, 16, 14, 18, 14, 16, 16, 14, 14, 8, 11, 13, 13, 10, 7, 18, 18, 13, 12, 18, 24, 15], dataRows);
  applyListValidation(gi, 5, dataRows, listRange(2));
  applyListValidation(gi, 6, dataRows, listRange(1));
  applyListValidation(gi, 7, dataRows, listRange(4));
  applyListValidation(gi, 8, dataRows, listRange(9));
  applyListValidation(gi, 10, dataRows, listRange(10));
  applyListValidation(gi, 14, dataRows, listRange(3));
  applyListValidation(gi, 15, dataRows, listRange(5));
  applyListValidation(gi, 16, dataRows, listRange(6));
  applyListValidation(gi, 18, dataRows, listRange(11));
  applyListValidation(gi, 22, dataRows, listRange(13));
  addDateTimeMobileRules(gi, dataRows, { dateCol: 2, timeCol: 3, containerCol: 4, mobileCol: 12 });
  addDupAndRangeRule(gi, 20, dataRows, 'GP_IN', input.ranges.GP_IN);
  addDupAndRangeRule(gi, 21, dataRows, 'EIR_IN', input.ranges.EIR_IN);
  addDupAndRangeRule(gi, 24, dataRows, 'RCPT', input.ranges.RCPT);
  await gi.protect('', { selectLockedCells: true, selectUnlockedCells: true, autoFilter: true });

  // 4. Gate_Out sheet
  const gateOutHeaders = [
    'Row No', 'Date (DD-MM-YYYY)', 'Time (HH:MM)', 'Container No', 'Release Order No',
    'Booking No', 'Truck No', 'Transporter', 'Driver Name', 'Driver Mobile',
    'Driver Licence', 'Grade at Out', 'Seal No Issued', 'Gate Pass No (BKP)',
    'EIR No (BKP)', 'Photos on Phone', 'Cash Paid (Rs)', 'Receipt No (BKP)',
    'Remarks', 'Entered by',
  ];
  const go = wb.addWorksheet('Gate_Out', { properties: { tabColor: { argb: 'FF0A1628' } } });
  setupSheetCommon(go, gateOutHeaders, [8, 15, 11, 16, 18, 14, 14, 16, 16, 14, 14, 10, 14, 18, 18, 13, 12, 18, 24, 15], dataRows);
  applyListValidation(go, 5, dataRows, listRange(12), true, 'information');
  applyListValidation(go, 8, dataRows, listRange(10));
  applyListValidation(go, 12, dataRows, listRange(3));
  applyListValidation(go, 16, dataRows, listRange(13));
  addDateTimeMobileRules(go, dataRows, { dateCol: 2, timeCol: 3, containerCol: 4, mobileCol: 10 });
  addDupAndRangeRule(go, 14, dataRows, 'GP_OUT', input.ranges.GP_OUT);
  addDupAndRangeRule(go, 15, dataRows, 'EIR_OUT', input.ranges.EIR_OUT);
  addDupAndRangeRule(go, 18, dataRows, 'RCPT', input.ranges.RCPT);
  await go.protect('', { selectLockedCells: true, selectUnlockedCells: true, autoFilter: true });

  // 5. Surveys (damage lines only)
  const surveyHeaders = ['Row No', 'Container No', 'Gate In or Gate Out', 'Face', 'Damage Code', 'Size cm', 'Remark'];
  const sv = wb.addWorksheet('Surveys');
  setupSheetCommon(sv, surveyHeaders, [8, 16, 18, 12, 12, 10, 32], dataRows);
  applyListValidation(sv, 3, dataRows, listRange(14));
  applyListValidation(sv, 4, dataRows, listRange(7));
  applyListValidation(sv, 5, dataRows, listRange(8));
  addDateTimeMobileRules(sv, dataRows, { containerCol: 2 });
  await sv.protect('', { selectLockedCells: true, selectUnlockedCells: true, autoFilter: true });

  // 6. Moves
  const moveHeaders = ['Row No', 'Date (DD-MM-YYYY)', 'Time (HH:MM)', 'Container No', 'From Slot', 'From Tier', 'To Slot', 'To Tier', 'Moved by'];
  const mv = wb.addWorksheet('Moves');
  setupSheetCommon(mv, moveHeaders, [8, 15, 11, 16, 12, 9, 12, 9, 18], dataRows);
  applyListValidation(mv, 5, dataRows, listRange(11));
  applyListValidation(mv, 7, dataRows, listRange(11));
  addDateTimeMobileRules(mv, dataRows, { dateCol: 2, timeCol: 3, containerCol: 4 });
  await mv.protect('', { selectLockedCells: true, selectUnlockedCells: true, autoFilter: true });

  // 7. Release_Orders
  const roHeaders = ['Row No', 'RO No', 'Line', 'Booking No', 'Exporter', 'CHA', 'Vessel', 'Voyage', 'POD', 'Valid Till (DD-MM-YYYY)', 'Size/Type', 'Grade', 'Qty'];
  const ro = wb.addWorksheet('Release_Orders');
  setupSheetCommon(ro, roHeaders, [8, 16, 16, 15, 18, 16, 16, 11, 12, 16, 12, 9, 8], dataRows);
  applyListValidation(ro, 3, dataRows, listRange(1));
  applyListValidation(ro, 11, dataRows, listRange(2));
  applyListValidation(ro, 12, dataRows, listRange(3));
  addDateTimeMobileRules(ro, dataRows, { dateCol: 10 });
  await ro.protect('', { selectLockedCells: true, selectUnlockedCells: true, autoFilter: true });

  // 8. Cash_Receipts
  const crHeaders = ['Row No', 'Date (DD-MM-YYYY)', 'Time (HH:MM)', 'Receipt No (BKP)', 'Container No', 'Party', 'Mode', 'Amount (Rs)', 'Reference', 'Remarks'];
  const cr = wb.addWorksheet('Cash_Receipts');
  setupSheetCommon(cr, crHeaders, [8, 15, 11, 18, 16, 18, 11, 13, 18, 24], dataRows);
  applyListValidation(cr, 7, dataRows, listRange(15));
  addDateTimeMobileRules(cr, dataRows, { dateCol: 2, timeCol: 3, containerCol: 5 });
  addDupAndRangeRule(cr, 4, dataRows, 'RCPT', input.ranges.RCPT);
  await cr.protect('', { selectLockedCells: true, selectUnlockedCells: true, autoFilter: true });

  // 9. Stock (read-only snapshot)
  const stockHeaders = ['Container', 'Line', 'Size/Type', 'Grade', 'Status', 'Hold', 'Slot', 'Tier', 'In Date', 'Days', 'RO Allocated'];
  const st = wb.addWorksheet('Stock', { properties: { tabColor: { argb: 'FF3F8FB0' } } });
  st.columns = stockHeaders.map((h) => ({ header: h, width: Math.max(12, h.length + 4) }));
  st.getRow(1).eachCell((cell) => {
    cell.fill = NAVY_FILL;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
  });
  const sortedStock = [...input.stock].sort((a, b) => a.slot.localeCompare(b.slot) || a.container_no.localeCompare(b.container_no));
  for (const r of sortedStock) {
    st.addRow([r.container_no, r.line, r.iso_code, r.grade, r.status, r.hold, r.slot, r.tier ?? '', r.in_date, r.days, r.ro_allocated]);
  }
  st.views = [{ state: 'frozen', ySplit: 1 }];
  st.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: stockHeaders.length } };
  await st.protect('', { selectLockedCells: true });

  // 10. Hidden _meta sheet
  const metaWs = wb.addWorksheet('_meta', { state: 'hidden' });
  metaWs.addRows([
    ['template_version', CONTINUITY_TEMPLATE_VERSION],
    ['pack_id', input.packId],
    ['company_id', input.companyId],
    ['depot_id', input.depotId],
    ['depot_code', input.depotCode],
    ['made_at', input.madeAtIso],
    ['ranges', JSON.stringify(input.ranges)],
  ]);
  await metaWs.protect('', { selectLockedCells: true });

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

// ---------- Server-Side Import Parser ----------

export interface ParsedImportRow {
  sheet: ContinuitySheetName;
  sheet_order: number;
  row_no: number;
  row_key: string;
  occurred_at: string | null;
  status: 'ok' | 'warning' | 'error';
  error_message: string | null;
  entered_by_name: string | null;
  data: Record<string, unknown>;
}

export interface ParsedContinuityWorkbook {
  templateVersion: string;
  packId: string | null;
  depotId: string | null;
  madeAtIso: string | null;
  ranges: BackupRangesMap;
  rows: ParsedImportRow[];
}

function cellVal(row: ExcelJS.Row, colIdx: number): unknown {
  const v = row.getCell(colIdx).value;
  if (v === null || v === undefined) return '';
  if (typeof v === 'object' && !(v instanceof Date)) {
    if ('result' in v && v.result !== undefined) return v.result;
    if ('text' in v && typeof v.text === 'string') return v.text;
    if ('richText' in v && Array.isArray(v.richText)) {
      return v.richText.map((part) => part.text).join('');
    }
    return String(v);
  }
  return v;
}

function strVal(row: ExcelJS.Row, colIdx: number): string {
  return String(cellVal(row, colIdx) ?? '').trim();
}

function isDataRowEmpty(row: ExcelJS.Row, fromCol: number, toCol: number): boolean {
  for (let c = fromCol; c <= toCol; c += 1) {
    if (strVal(row, c) !== '') return false;
  }
  return true;
}

export async function parseContinuityWorkbookBuffer(
  buffer: Buffer,
  expectedTemplateVersion: string = CONTINUITY_TEMPLATE_VERSION
): Promise<ParsedContinuityWorkbook> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer as unknown as ExcelJS.Buffer);

  const metaWs = wb.getWorksheet('_meta');
  if (!metaWs) {
    throw new Error('This file is not a valid MAPS Empty Yard Pro backup workbook (missing _meta sheet).');
  }

  const metaMap = new Map<string, string>();
  metaWs.eachRow((row) => {
    const k = strVal(row, 1);
    const v = strVal(row, 2);
    if (k) metaMap.set(k, v);
  });

  const templateVersion = metaMap.get('template_version') ?? '';
  if (templateVersion !== expectedTemplateVersion) {
    throw new Error(
      `Unsupported backup template version "${templateVersion || 'unknown'}". Expected "${expectedTemplateVersion}". Please download the current template.`
    );
  }

  const packId = metaMap.get('pack_id') || null;
  const depotId = metaMap.get('depot_id') || null;
  const madeAtIso = metaMap.get('made_at') || null;
  let ranges: BackupRangesMap = {};
  try {
    ranges = JSON.parse(metaMap.get('ranges') ?? '{}') as BackupRangesMap;
  } catch {
    ranges = {};
  }

  const keyPrefix = packId ?? 'nopack';
  const rows: ParsedImportRow[] = [];
  const usedPapers = new Map<string, string>();

  const checkPaperDupAndRange = (
    docType: BackupDocType,
    rawNo: string | null,
    where: string,
    errs: string[]
  ) => {
    if (!rawNo) return;
    const prev = usedPapers.get(`${docType}:${rawNo}`);
    if (prev) {
      errs.push(`Paper number ${rawNo} used twice (${prev} and ${where})`);
      return;
    }
    usedPapers.set(`${docType}:${rawNo}`, where);
    const seq = parseBackupNumberSeq(docType, rawNo);
    const r = ranges[docType];
    if (seq === null) {
      errs.push(`Paper number ${rawNo} must match ${BACKUP_DOC_PREFIXES[docType]}-0001 format`);
    } else if (r && (seq < r.from || seq > r.to)) {
      errs.push(`Paper number ${rawNo} is outside this pack range (${r.from}–${r.to})`);
    }
  };

  // Gate_In
  const gi = wb.getWorksheet('Gate_In');
  if (gi) {
    gi.eachRow({ includeEmpty: false }, (row, idx) => {
      if (idx === 1 || isDataRowEmpty(row, 2, 26)) return;
      const rowNo = Number(cellVal(row, 1)) || idx - 1;
      const rawContainer = strVal(row, 4);
      const isoCheck = validateBackupContainer(rawContainer);
      const occurredAt = parseIstDateTimeToIso(cellVal(row, 2), cellVal(row, 3));
      const gpNo = cleanPaperNo(strVal(row, 20));
      const eirNo = cleanPaperNo(strVal(row, 21));
      const rcptNo = cleanPaperNo(strVal(row, 24));
      const mobile = normalizeInMobile(strVal(row, 12));
      const errs: string[] = [];
      if (!occurredAt) errs.push('Invalid date/time (use DD-MM-YYYY and HH:MM)');
      if (!isoCheck.valid) errs.push(isoCheck.message ?? 'Invalid container check digit');
      checkPaperDupAndRange('GP_IN', gpNo, `Gate_In ${rowNo}`, errs);
      checkPaperDupAndRange('EIR_IN', eirNo, `Gate_In ${rowNo}`, errs);
      checkPaperDupAndRange('RCPT', rcptNo, `Gate_In ${rowNo}`, errs);

      const status: ParsedImportRow['status'] = errs.length > 0 ? 'error' : !strVal(row, 18) ? 'warning' : 'ok';
      const enteredBy = strVal(row, 26) || null;
      rows.push({
        sheet: 'Gate_In',
        sheet_order: SHEET_ORDER.Gate_In,
        row_no: rowNo,
        row_key: `${keyPrefix}:Gate_In:${rowNo}`,
        occurred_at: occurredAt,
        status,
        error_message: errs.length > 0 ? errs.join('; ') : !strVal(row, 18) ? 'Missing slot' : null,
        entered_by_name: enteredBy,
        data: {
          container_no: isoCheck.normalized,
          iso_code: strVal(row, 5).toUpperCase(),
          line: strVal(row, 6),
          in_type: strVal(row, 7) || 'empty_return',
          from_party: strVal(row, 8) || null,
          truck_no: cleanTruckNo(strVal(row, 9)),
          transporter: strVal(row, 10) || null,
          driver_name: strVal(row, 11),
          driver_mobile: mobile ?? (strVal(row, 12) || null),
          driver_licence: strVal(row, 13) || null,
          grade: (strVal(row, 14) || 'B').toUpperCase(),
          condition: strVal(row, 15) || 'Sound',
          cleanliness: strVal(row, 16) || 'clean',
          seal_no: strVal(row, 17).toUpperCase() || null,
          slot: strVal(row, 18).toUpperCase(),
          tier: Number(cellVal(row, 19)) || 1,
          gate_pass_no: gpNo,
          eir_no: eirNo,
          photos_taken: parseBackupBool(cellVal(row, 22)),
          cash_amount_paise: cleanRupeesToPaise(cellVal(row, 23)),
          receipt_no: rcptNo,
          remarks: strVal(row, 25),
          entered_by: enteredBy,
        },
      });
    });
  }

  // Gate_Out
  const go = wb.getWorksheet('Gate_Out');
  if (go) {
    go.eachRow({ includeEmpty: false }, (row, idx) => {
      if (idx === 1 || isDataRowEmpty(row, 2, 20)) return;
      const rowNo = Number(cellVal(row, 1)) || idx - 1;
      const isoCheck = validateBackupContainer(strVal(row, 4));
      const occurredAt = parseIstDateTimeToIso(cellVal(row, 2), cellVal(row, 3));
      const gpNo = cleanPaperNo(strVal(row, 14));
      const eirNo = cleanPaperNo(strVal(row, 15));
      const rcptNo = cleanPaperNo(strVal(row, 18));
      const errs: string[] = [];
      if (!occurredAt) errs.push('Invalid date/time (use DD-MM-YYYY and HH:MM)');
      if (!isoCheck.valid) errs.push(isoCheck.message ?? 'Invalid container check digit');
      checkPaperDupAndRange('GP_OUT', gpNo, `Gate_Out ${rowNo}`, errs);
      checkPaperDupAndRange('EIR_OUT', eirNo, `Gate_Out ${rowNo}`, errs);
      checkPaperDupAndRange('RCPT', rcptNo, `Gate_Out ${rowNo}`, errs);
      const enteredBy = strVal(row, 20) || null;
      rows.push({
        sheet: 'Gate_Out',
        sheet_order: SHEET_ORDER.Gate_Out,
        row_no: rowNo,
        row_key: `${keyPrefix}:Gate_Out:${rowNo}`,
        occurred_at: occurredAt,
        status: errs.length > 0 ? 'error' : 'ok',
        error_message: errs.length > 0 ? errs.join('; ') : null,
        entered_by_name: enteredBy,
        data: {
          container_no: isoCheck.normalized,
          ro_no: strVal(row, 5) || null,
          booking_no: strVal(row, 6) || null,
          truck_no: cleanTruckNo(strVal(row, 7)),
          transporter: strVal(row, 8) || null,
          driver_name: strVal(row, 9),
          driver_mobile: normalizeInMobile(strVal(row, 10)) ?? (strVal(row, 10) || null),
          driver_licence: strVal(row, 11) || null,
          grade: strVal(row, 12).toUpperCase() || null,
          seal_no: strVal(row, 13).toUpperCase() || null,
          gate_pass_no: gpNo,
          eir_no: eirNo,
          photos_taken: parseBackupBool(cellVal(row, 16)),
          cash_amount_paise: cleanRupeesToPaise(cellVal(row, 17)),
          receipt_no: rcptNo,
          remarks: strVal(row, 19),
          entered_by: enteredBy,
        },
      });
    });
  }

  // Surveys (damage lines)
  const sv = wb.getWorksheet('Surveys');
  if (sv) {
    sv.eachRow({ includeEmpty: false }, (row, idx) => {
      if (idx === 1 || isDataRowEmpty(row, 2, 7)) return;
      const rowNo = Number(cellVal(row, 1)) || idx - 1;
      const containerNo = cleanContainerNo(strVal(row, 2));
      rows.push({
        sheet: 'Surveys',
        sheet_order: SHEET_ORDER.Surveys,
        row_no: rowNo,
        row_key: `${keyPrefix}:Surveys:${rowNo}`,
        occurred_at: null,
        status: containerNo ? 'ok' : 'error',
        error_message: containerNo ? null : 'Missing container number',
        entered_by_name: null,
        data: {
          container_no: containerNo,
          direction: strVal(row, 3).toLowerCase().includes('out') ? 'gate_out' : 'gate_in',
          face: (strVal(row, 4) || 'left').toLowerCase(),
          damage_code: (strVal(row, 5) || 'DT').toUpperCase(),
          size_cm: Number(cellVal(row, 6)) || null,
          remark: strVal(row, 7),
        },
      });
    });
  }

  // Moves
  const mv = wb.getWorksheet('Moves');
  if (mv) {
    mv.eachRow({ includeEmpty: false }, (row, idx) => {
      if (idx === 1 || isDataRowEmpty(row, 2, 9)) return;
      const rowNo = Number(cellVal(row, 1)) || idx - 1;
      const isoCheck = validateBackupContainer(strVal(row, 4));
      const occurredAt = parseIstDateTimeToIso(cellVal(row, 2), cellVal(row, 3));
      const errs: string[] = [];
      if (!occurredAt) errs.push('Invalid date/time');
      if (!isoCheck.valid) errs.push(isoCheck.message ?? 'Invalid container check digit');
      if (!strVal(row, 7)) errs.push('Missing destination slot');
      const movedBy = strVal(row, 9) || null;
      rows.push({
        sheet: 'Moves',
        sheet_order: SHEET_ORDER.Moves,
        row_no: rowNo,
        row_key: `${keyPrefix}:Moves:${rowNo}`,
        occurred_at: occurredAt,
        status: errs.length > 0 ? 'error' : 'ok',
        error_message: errs.length > 0 ? errs.join('; ') : null,
        entered_by_name: movedBy,
        data: {
          container_no: isoCheck.normalized,
          from_slot: strVal(row, 5).toUpperCase() || null,
          from_tier: Number(cellVal(row, 6)) || null,
          to_slot: strVal(row, 7).toUpperCase(),
          to_tier: Number(cellVal(row, 8)) || 1,
          entered_by: movedBy,
        },
      });
    });
  }

  // Release_Orders
  const ro = wb.getWorksheet('Release_Orders');
  if (ro) {
    ro.eachRow({ includeEmpty: false }, (row, idx) => {
      if (idx === 1 || isDataRowEmpty(row, 2, 13)) return;
      const rowNo = Number(cellVal(row, 1)) || idx - 1;
      const validTill = parseIstDateOnly(cellVal(row, 10));
      const qty = Number(cellVal(row, 13)) || 0;
      const errs: string[] = [];
      if (!strVal(row, 2)) errs.push('Missing RO No');
      if (!strVal(row, 3)) errs.push('Missing Line');
      if (!validTill) errs.push('Invalid Valid Till date');
      if (qty <= 0) errs.push('Qty must be greater than 0');
      rows.push({
        sheet: 'Release_Orders',
        sheet_order: SHEET_ORDER.Release_Orders,
        row_no: rowNo,
        row_key: `${keyPrefix}:Release_Orders:${rowNo}`,
        occurred_at: validTill ? `${validTill}T00:00:00+05:30` : null,
        status: errs.length > 0 ? 'error' : 'ok',
        error_message: errs.length > 0 ? errs.join('; ') : null,
        entered_by_name: null,
        data: {
          ro_no: strVal(row, 2).toUpperCase(),
          line: strVal(row, 3),
          booking_no: strVal(row, 4),
          exporter: strVal(row, 5) || null,
          cha: strVal(row, 6) || null,
          vessel: strVal(row, 7) || null,
          voyage: strVal(row, 8) || null,
          pod: strVal(row, 9) || null,
          valid_till: validTill,
          size_type: strVal(row, 11).toUpperCase() || '20DC',
          grade: (strVal(row, 12) || 'ANY').toUpperCase(),
          qty,
        },
      });
    });
  }

  // Cash_Receipts
  const cr = wb.getWorksheet('Cash_Receipts');
  if (cr) {
    cr.eachRow({ includeEmpty: false }, (row, idx) => {
      if (idx === 1 || isDataRowEmpty(row, 2, 10)) return;
      const rowNo = Number(cellVal(row, 1)) || idx - 1;
      const occurredAt = parseIstDateTimeToIso(cellVal(row, 2), cellVal(row, 3));
      const rcptNo = cleanPaperNo(strVal(row, 4));
      const amtPaise = cleanRupeesToPaise(cellVal(row, 8));
      const errs: string[] = [];
      if (!occurredAt) errs.push('Invalid date/time');
      if (amtPaise === null || amtPaise <= 0) errs.push('Amount must be positive');
      checkPaperDupAndRange('RCPT', rcptNo, `Cash_Receipts ${rowNo}`, errs);
      rows.push({
        sheet: 'Cash_Receipts',
        sheet_order: SHEET_ORDER.Cash_Receipts,
        row_no: rowNo,
        row_key: `${keyPrefix}:Cash_Receipts:${rowNo}`,
        occurred_at: occurredAt,
        status: errs.length > 0 ? 'error' : 'ok',
        error_message: errs.length > 0 ? errs.join('; ') : null,
        entered_by_name: null,
        data: {
          receipt_no: rcptNo,
          container_no: cleanContainerNo(strVal(row, 5)) || null,
          party: strVal(row, 6) || null,
          mode: (strVal(row, 7) || 'cash').toLowerCase(),
          amount_paise: amtPaise ?? 0,
          reference: strVal(row, 9) || null,
          remarks: strVal(row, 10),
        },
      });
    });
  }

  // Sanity guard: keep sheet order list exported referenced
  void CONTINUITY_SHEETS;

  return {
    templateVersion,
    packId,
    depotId,
    madeAtIso,
    ranges,
    rows: sortImportRowsByTime(rows),
  };
}
