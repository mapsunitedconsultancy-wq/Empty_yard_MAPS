// Shared typed read models for all MAPS Empty Yard Pro PDF templates.
// Built strictly from live Postgres views (v_gate_doc, v_visit_charges) and tables.

export interface DepotPrintHeader {
  companyName: string;
  depotName: string;
  depotCode: string;
  address: string;
  phone: string | null;
  email: string | null;
  gstin: string | null;
  pan: string | null;
  stateCode: string;
  isDemo: boolean;
  publishedAppUrl: string | null;
  gatePassCopies: 'driver_only' | 'two_per_a4';
  bankDetails?: string | null;
  generatedBy: string;
  generatedAtIso: string;
}

export interface GateDocPhotoItem {
  slotCode: string;
  label: string;
  url: string | null;
  isSample?: boolean;
}

export interface GateDocDamagePoint {
  face: string;
  x: number | null;
  y: number | null;
  damageCode: string;
  sizeCm: number | null;
  remark: string;
  photoUrl?: string | null;
}

export interface GateDocPdfData {
  header: DepotPrintHeader;
  direction: 'in' | 'out';
  gate: string;
  lane: string;
  occurredAt: string;
  gatePassNo: string | null;
  eirNo: string | null;
  surveyNumber: string | null;
  surveyMode: string | null;
  containerNo: string;
  isoCode: string | null;
  sizeTypeLabel: string | null;
  sizeFt: number | null;
  tareKg: number | null;
  maxGrossKg: number | null;
  cscYear: number | null;
  lineName: string | null;
  grade: string | null;
  condition: string | null;
  cleanliness: string | null;
  sealNo: string | null;
  slotCode: string | null;
  tier: number | null;
  truckNo: string | null;
  driverName: string | null;
  driverMobile: string | null;
  driverLicence: string | null;
  transporterName: string | null;
  returnPartyOrBooking: string | null;
  remarks: string | null;
  liftChargeCode: string | null;
  liftRatePaise: number | null;
  liftGstPct: number | null;
  liftBillTo: string | null;
  receiptNo?: string | null;
  receiptMode?: string | null;
  reprint?: boolean;
  source?: string | null;
  backupRef?: string | null;
  qrShortCode?: string | null;
  damages: GateDocDamagePoint[];
  photos: GateDocPhotoItem[];
  surveyorName?: string | null;
}

export interface VisitChargePdfLine {
  chargeCode: string;
  tariffName: string | null;
  qty: number;
  unit: string;
  ratePaise: number;
  taxablePaise: number;
  sac: string;
  gstPct: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  gstPaise: number;
  totalPaise: number;
  billTo: string;
  billToName: string | null;
  billToGstin: string | null;
}

export interface ChargesStatementPdfData {
  header: DepotPrintHeader;
  statementNo: string;
  containerNo: string;
  isoCode: string | null;
  lineName: string | null;
  inAt: string | null;
  outAt: string | null;
  dwellDays: number | null;
  lines: VisitChargePdfLine[];
  reprint?: boolean;
}

export interface EstimatePdfLine {
  locationCode: string;
  component: string;
  damageCode: string;
  methodCode: string;
  qty: number;
  labourHrs: number;
  labourPaise: number;
  materialPaise: number;
  lineTotalPaise: number;
  payer: string;
  lineStatus: string;
}

export interface EstimatePdfData {
  header: DepotPrintHeader;
  estimateNo: string;
  status: string;
  priceStep?: string | null;
  containerNo: string;
  isoCode: string | null;
  partyName: string | null;
  totalPaise: number;
  quotedPaise?: number | null;
  lineOfferPaise?: number | null;
  counterPaise?: number | null;
  finalPaise?: number | null;
  priceLocked?: boolean;
  approvedPaise: number;
  sentAt: string | null;
  decidedAt: string | null;
  approvalRef: string | null;
  finalTypedBy?: string | null;
  note?: string | null;
  lines: EstimatePdfLine[];
  reprint?: boolean;
}

export interface CleaningCertPdfData {
  header: DepotPrintHeader;
  certificateNo: string;
  containerNo: string;
  isoCode: string | null;
  lineName: string | null;
  washTypeCode: string;
  washTypeName: string | null;
  beforeGrade: string | null;
  afterGrade: string | null;
  startedAt: string | null;
  doneAt: string | null;
  beforePhotoUrl?: string | null;
  afterPhotoUrl?: string | null;
  reprint?: boolean;
}

export interface PtiCertPdfData {
  header: DepotPrintHeader;
  certificateNo: string;
  containerNo: string;
  isoCode: string | null;
  lineName: string | null;
  unitMake: string;
  setPointC: number | null;
  supplyAirC: number | null;
  returnAirC: number | null;
  alarms: string;
  result: string;
  checkedAt: string;
  reprint?: boolean;
}

export interface InvoicePdfLine {
  description: string;
  tariffName?: string | null;
  quotedPaise?: number | null;
  sac: string;
  qty: number;
  ratePaise: number;
  taxablePaise: number;
  gstPct: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  totalPaise: number;
}

export interface TaxInvoicePdfData {
  header: DepotPrintHeader;
  kind: 'tax' | 'cash' | 'credit_note';
  number: string;
  fy: string;
  status: string;
  finalisedAt: string | null;
  dueDate: string | null;
  periodFrom: string | null;
  periodTo: string | null;
  buyerName: string;
  buyerGstin: string | null;
  buyerStateCode: string;
  buyerAddress: string;
  placeOfSupply: string;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  roundOffPaise: number;
  totalPaise: number;
  irn: string | null;
  ackNo: string | null;
  ackAt: string | null;
  signedQr: string | null;
  lines: InvoicePdfLine[];
  reprint?: boolean;
}

export interface ReleaseOrderPdfData {
  header: DepotPrintHeader;
  number: string;
  bookingNo: string;
  lineName: string;
  exporterName: string | null;
  vessel: string | null;
  voyage: string | null;
  pod: string | null;
  validTill: string;
  status: string;
  lines: Array<{ sizeType: string; grade: string; qty: number; issued: number }>;
  allocatedBoxes: Array<{
    containerNo: string;
    isoCode: string | null;
    grade: string | null;
    slotCode: string | null;
    tier: number | null;
    dwellDays: number | null;
  }>;
  reprint?: boolean;
}

export interface ReleaseLetterPdfLine {
  sortNo: number;
  containerNo: string;
  typeCode: string;
  status: 'MTY';
  slotCode: string | null;
  depotName: string;
}

export interface ReleaseLetterPdfData {
  header: DepotPrintHeader;
  id: string;
  number: string | null;
  status: 'draft' | 'issued' | 'partly_out' | 'completed' | 'cancelled';
  letterheadKind: 'company' | 'line';
  lineHeader?: {
    name: string;
    shortName?: string | null;
    address: string;
    phone?: string | null;
    email?: string | null;
    gstin?: string | null;
  } | null;
  printRefLine: boolean;
  toName: string;
  toAddress: string;
  releaseToName: string;
  chargesByName: string;
  letterDate: string;
  validTill: string | null;
  subject: string;
  body: string;
  closing: string;
  signatoryName: string;
  signatoryDesignation: string;
  stampDataUrl: string | null;
  signatureDataUrl: string | null;
  showLocation: boolean;
  lines: ReleaseLetterPdfLine[];
}
