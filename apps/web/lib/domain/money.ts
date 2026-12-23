// Pure bigint-paise money, GST rounding, Indian grouping, and amount-in-words helpers.
// Mirrors AGENTS.md rule 11 and Postgres billing handlers (cmd_billing_draft_invoice).

export interface LineGstBreakdown {
  taxablePaise: bigint;
  gstPct: number;
  intraState: boolean;
  cgstPaise: bigint;
  sgstPaise: bigint;
  igstPaise: bigint;
  gstPaise: bigint;
  totalPaise: bigint;
}

export interface InvoiceTotals {
  taxablePaise: bigint;
  cgstPaise: bigint;
  sgstPaise: bigint;
  igstPaise: bigint;
  rawTotalPaise: bigint;
  roundOffPaise: bigint;
  totalPaise: bigint;
}

/** Round `numerator / denominator` half-away-from-zero for non-negative bigints. */
export function roundDivBigInt(numerator: bigint, denominator: bigint): bigint {
  if (denominator <= 0n) throw new Error('denominator must be positive');
  const sign = numerator < 0n ? -1n : 1n;
  const abs = numerator < 0n ? -numerator : numerator;
  const q = abs / denominator;
  const r = abs % denominator;
  const rounded = r * 2n >= denominator ? q + 1n : q;
  return rounded * sign;
}

/** Exact per-line GST calculation using basis points (gstPct * 100) to avoid floats. */
export function computeLineGstPaise(
  taxablePaise: bigint,
  gstPct: number,
  intraState: boolean
): LineGstBreakdown {
  const bps = BigInt(Math.round(gstPct * 100)); // 18.00% -> 1800 bps
  const gstPaise = roundDivBigInt(taxablePaise * bps, 10_000n);
  if (intraState) {
    const cgstPaise = roundDivBigInt(taxablePaise * bps, 20_000n);
    const sgstPaise = gstPaise - cgstPaise;
    return {
      taxablePaise,
      gstPct,
      intraState,
      cgstPaise,
      sgstPaise,
      igstPaise: 0n,
      gstPaise,
      totalPaise: taxablePaise + gstPaise,
    };
  }
  return {
    taxablePaise,
    gstPct,
    intraState,
    cgstPaise: 0n,
    sgstPaise: 0n,
    igstPaise: gstPaise,
    gstPaise,
    totalPaise: taxablePaise + gstPaise,
  };
}

/** Computes invoice totals with per-line GST summed and separate rupee round-off. */
export function computeInvoiceTotals(lines: LineGstBreakdown[]): InvoiceTotals {
  let taxablePaise = 0n;
  let cgstPaise = 0n;
  let sgstPaise = 0n;
  let igstPaise = 0n;

  for (const line of lines) {
    taxablePaise += line.taxablePaise;
    cgstPaise += line.cgstPaise;
    sgstPaise += line.sgstPaise;
    igstPaise += line.igstPaise;
  }

  const rawTotalPaise = taxablePaise + cgstPaise + sgstPaise + igstPaise;
  const roundedRupees = roundDivBigInt(rawTotalPaise, 100n);
  const totalPaise = roundedRupees * 100n;
  const roundOffPaise = totalPaise - rawTotalPaise;

  return {
    taxablePaise,
    cgstPaise,
    sgstPaise,
    igstPaise,
    rawTotalPaise,
    roundOffPaise,
    totalPaise,
  };
}

/** Exact qty * rate_paise = taxable_paise (matching Postgres invoice_line_qty_rate_exact). */
export function computeLineTaxablePaise(qty: number, ratePaise: bigint): bigint {
  const qtyScaled = BigInt(Math.round(qty * 100)); // numeric(10,2)
  return roundDivBigInt(qtyScaled * ratePaise, 100n);
}

/** Indian digit grouping on integer string (e.g. "1234567" -> "12,34,567"). */
export function formatIndianDigits(intDigits: string): string {
  const clean = intDigits.replace(/^0+(?=\d)/, '');
  if (clean.length <= 3) return clean;
  const lastThree = clean.slice(-3);
  const rest = clean.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${rest},${lastThree}`;
}

export function formatInrFromPaise(
  paise: bigint | number,
  options?: { showDecimals?: boolean }
): string {
  const showDecimals = options?.showDecimals ?? true;
  const value = typeof paise === 'bigint' ? paise : BigInt(Math.round(paise));
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const rupees = abs / 100n;
  const remPaise = abs % 100n;
  const prefix = negative ? '-₹' : '₹';

  if (!showDecimals) {
    const roundedRupees = roundDivBigInt(abs, 100n);
    return `${prefix}${formatIndianDigits(roundedRupees.toString())}`;
  }
  return `${prefix}${formatIndianDigits(rupees.toString())}.${remPaise.toString().padStart(2, '0')}`;
}

const ONES = [
  '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine',
  'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
  'Seventeen', 'Eighteen', 'Nineteen',
];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function twoDigits(n: number): string {
  if (n < 20) return ONES[n] ?? '';
  const tens = TENS[Math.floor(n / 10)] ?? '';
  const ones = ONES[n % 10] ?? '';
  return ones ? `${tens} ${ones}` : tens;
}

function threeDigits(n: number): string {
  if (n < 100) return twoDigits(n);
  const hundreds = ONES[Math.floor(n / 100)] ?? '';
  const rest = n % 100;
  return rest ? `${hundreds} Hundred ${twoDigits(rest)}` : `${hundreds} Hundred`;
}

function integerToIndianWords(n: bigint): string {
  if (n === 0n) return 'Zero';
  const crore = Number(n / 10_000_000n);
  const remAfterCrore = n % 10_000_000n;
  const lakh = Number(remAfterCrore / 100_000n);
  const remAfterLakh = remAfterCrore % 100_000n;
  const thousand = Number(remAfterLakh / 1_000n);
  const rest = Number(remAfterLakh % 1_000n);

  const parts: string[] = [];
  if (crore > 0) parts.push(`${integerToIndianWords(BigInt(crore))} Crore`);
  if (lakh > 0) parts.push(`${twoDigits(lakh)} Lakh`);
  if (thousand > 0) parts.push(`${twoDigits(thousand)} Thousand`);
  if (rest > 0) parts.push(threeDigits(rest));
  return parts.join(' ');
}

export function amountInWordsPaise(paise: bigint | number): string {
  const value = typeof paise === 'bigint' ? paise : BigInt(Math.round(paise));
  const abs = value < 0n ? -value : value;
  if (abs === 0n) return 'Rupees Zero Only';
  const rupees = abs / 100n;
  const remPaise = Number(abs % 100n);
  const rupeePart = rupees > 0n ? `Rupees ${integerToIndianWords(rupees)}` : '';
  const paisePart = remPaise > 0 ? `${twoDigits(remPaise)} Paise` : '';

  if (rupeePart && paisePart) return `${rupeePart} and ${paisePart} Only`;
  if (rupeePart) return `${rupeePart} Only`;
  return `${paisePart} Only`;
}
