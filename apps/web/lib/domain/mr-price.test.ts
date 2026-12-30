import { describe, expect, it } from 'vitest';
import {
  buildApprovedMrInvoiceLines,
  formatQuotedReference,
  getFinalPaise,
  getMrNextActionHint,
  getMrPriceStep,
  isMrPriceLocked,
  validateCounterPricePaise,
  validateLineReplyInput,
  validatePriceEditAllowed,
  validateRejectReason,
  type EstimatePriceHistoryRow,
  type MrEstimatePriceFields,
} from './mr-price';

function makeBaseEstimate(overrides: Partial<MrEstimatePriceFields> = {}): MrEstimatePriceFields {
  return {
    id: 'est-1',
    number: 'EST-2612-0031',
    status: 'draft',
    price_step: 'quoted',
    total_paise: 1_288_000, // ₹12,880.00
    quoted_paise: 1_288_000,
    line_offer_paise: null,
    line_offer_by: null,
    line_offer_channel: null,
    counter_paise: null,
    last_offer_side: null,
    final_paise: null,
    approved_paise: 0,
    price_locked: false,
    invoice_id: null,
    invoice_no: null,
    sent_at: null,
    ...overrides,
  };
}

describe('M&R price negotiation domain rules', () => {
  it('supports the full path: quoted 12,880 -> MSC 12,060 -> depot counter 12,260 -> MSC accepts -> approved 12,260 -> invoice at 12,260 with quoted 12,880', () => {
    // 1. Quoted & sent at ₹12,880 (excl. GST)
    const quoted = makeBaseEstimate({ sent_at: '2026-12-26T04:30:00Z' });
    expect(getMrPriceStep(quoted)).toBe('quoted');
    expect(isMrPriceLocked(quoted)).toBe(false);
    expect(getFinalPaise(quoted)).toBeNull();
    expect(getMrNextActionHint(quoted, 'MSC')).toContain('₹12,880');

    // 2. MSC replies with ₹12,060 via email
    const replyValid = validateLineReplyInput(quoted, {
      outcome: 'offer',
      amountPaise: 1_206_000,
      contactName: 'Ravi Menon',
      channel: 'email',
    });
    expect(replyValid.ok).toBe(true);

    const offered = makeBaseEstimate({
      status: 'sent',
      price_step: 'line_price',
      sent_at: '2026-12-26T04:30:00Z',
      line_offer_paise: 1_206_000,
      line_offer_by: 'Ravi Menon',
      line_offer_channel: 'email',
      last_offer_side: 'line',
    });
    expect(getMrPriceStep(offered)).toBe('line_price');
    expect(isMrPriceLocked(offered)).toBe(false);

    // 3. Depot sends counter ₹12,260
    const counterCheck = validateCounterPricePaise(offered, 1_226_000);
    expect(counterCheck.ok).toBe(true);

    const countered = makeBaseEstimate({
      ...offered,
      counter_paise: 1_226_000,
      last_offer_side: 'depot',
    });
    expect(getMrNextActionHint(countered, 'MSC')).toContain('₹12,260');

    // 4. MSC accepts ₹12,260 -> Approved & Locked
    const approved = makeBaseEstimate({
      ...countered,
      status: 'approved',
      price_step: 'approved',
      final_paise: 1_226_000,
      approved_paise: 1_226_000,
      price_locked: true,
      approver_name: 'Ravi Menon',
      decided_at: '2026-12-26T06:00:00Z',
    });
    expect(getMrPriceStep(approved)).toBe('approved');
    expect(isMrPriceLocked(approved)).toBe(true);
    expect(getFinalPaise(approved)).toBe(1_226_000);

    // 5. Draft invoice picks up approved estimate at ₹12,260 excl. GST with "quoted ₹12,880"
    const lines = buildApprovedMrInvoiceLines(
      [{ ...approved, container_no: 'MSCU1234567' }],
      { intraState: true, gstPct: 18 }
    );
    expect(lines).toHaveLength(1);
    const invLine = lines[0]!;
    expect(invLine.ratePaise).toBe(1_226_000n);
    expect(invLine.taxablePaise).toBe(1_226_000n);
    expect(invLine.quotedPaise).toBe(1_288_000n);
    expect(invLine.description.toLowerCase()).toContain('quoted ₹12,880');
    expect(formatQuotedReference(invLine.quotedPaise)).toBe('Quoted ₹12,880');
    // GST added separately on the invoice: 18% of ₹12,260 = ₹2,206.80 (CGST ₹1,103.40 + SGST ₹1,103.40)
    expect(invLine.gst.cgstPaise).toBe(110_340n);
    expect(invLine.gst.sgstPaise).toBe(110_340n);
    expect(invLine.gst.totalPaise).toBe(1_446_680n);
  });

  it('refuses changing the final price after approval with PRICE_LOCKED', () => {
    const approved = makeBaseEstimate({
      status: 'approved',
      price_step: 'approved',
      final_paise: 1_226_000,
      approved_paise: 1_226_000,
      price_locked: true,
    });
    expect(validatePriceEditAllowed(approved)).toEqual({
      ok: false,
      code: 'PRICE_LOCKED',
      error: expect.any(String),
    });
    expect(validateCounterPricePaise(approved, 1_250_000).code).toBe('PRICE_LOCKED');
    expect(
      validateLineReplyInput(approved, {
        outcome: 'offer',
        amountPaise: 1_190_000,
        contactName: 'Ravi',
        channel: 'email',
      }).code
    ).toBe('PRICE_LOCKED');
    expect(validateRejectReason(approved, 'Late cancel').code).toBe('PRICE_LOCKED');
  });

  it('refuses a counter equal to the last price', () => {
    const offered = makeBaseEstimate({
      status: 'sent',
      price_step: 'line_price',
      line_offer_paise: 1_206_000,
      last_offer_side: 'line',
    });
    const history: EstimatePriceHistoryRow[] = [
      {
        id: 'h1',
        estimate_id: 'est-1',
        action: 'quoted',
        amount_paise: 1_288_000,
        actor_user_id: null,
        actor_name: 'Depot',
        channel: null,
        note: null,
        created_at: '2026-12-26T04:00:00Z',
      },
      {
        id: 'h2',
        estimate_id: 'est-1',
        action: 'line_offer',
        amount_paise: 1_206_000,
        actor_user_id: null,
        actor_name: 'Ravi Menon',
        channel: 'email',
        note: null,
        created_at: '2026-12-26T05:00:00Z',
      },
    ];
    const eqLineOffer = validateCounterPricePaise(offered, 1_206_000, history);
    expect(eqLineOffer.ok).toBe(false);
    expect(eqLineOffer.code).toBe('SAME_AS_LAST_PRICE');

    const countered = { ...offered, counter_paise: 1_226_000, last_offer_side: 'depot' };
    const eqLastCounter = validateCounterPricePaise(countered, 1_226_000);
    expect(eqLastCounter.ok).toBe(false);
    expect(eqLastCounter.code).toBe('SAME_AS_LAST_PRICE');
  });

  it('includes only approved, locked, un-invoiced estimates in a draft invoice', () => {
    const list: MrEstimatePriceFields[] = [
      makeBaseEstimate({ id: 'e-quoted', number: 'EST-1', price_step: 'quoted', status: 'sent' }),
      makeBaseEstimate({
        id: 'e-line',
        number: 'EST-2',
        price_step: 'line_price',
        status: 'sent',
        line_offer_paise: 900_000,
      }),
      makeBaseEstimate({
        id: 'e-rejected',
        number: 'EST-3',
        price_step: 'rejected',
        status: 'rejected',
        reject_reason: 'Owner will scrap',
      }),
      makeBaseEstimate({
        id: 'e-invoiced',
        number: 'EST-4',
        price_step: 'invoiced',
        status: 'approved',
        final_paise: 1_000_000,
        price_locked: true,
        invoice_id: 'inv-1',
        invoice_no: 'INV-26-27-0001',
      }),
      makeBaseEstimate({
        id: 'e-approved',
        number: 'EST-5',
        price_step: 'approved',
        status: 'approved',
        quoted_paise: 1_288_000,
        final_paise: 1_226_000,
        approved_paise: 1_226_000,
        price_locked: true,
      }),
    ];
    const lines = buildApprovedMrInvoiceLines(list);
    expect(lines.map((l) => l.estimateId)).toEqual(['e-approved']);
  });

  it('requires a reason to reject an estimate', () => {
    const est = makeBaseEstimate({ status: 'sent', price_step: 'quoted' });
    expect(validateRejectReason(est, '   ').code).toBe('REASON_REQUIRED');
    expect(validateRejectReason(est, 'Owner will scrap container').ok).toBe(true);
  });

  it('handles Rs 800 line offer -> Line agreed, line accepts quote, and auto-limit approval as locked states', () => {
    // 1. Line offer Rs 800 (80,000 paise) -> Line agreed locks at Rs 800
    const offered = makeBaseEstimate({
      status: 'sent',
      price_step: 'line_price',
      total_paise: 120_000,
      quoted_paise: 120_000,
      line_offer_paise: 80_000,
      last_offer_side: 'line',
    });
    expect(isMrPriceLocked(offered)).toBe(false);
    const accepted800 = makeBaseEstimate({
      ...offered,
      status: 'approved',
      price_step: 'approved',
      final_paise: 80_000,
      approved_paise: 80_000,
      price_locked: true,
      approver_name: 'Ravi',
      decided_at: '2026-12-30T12:00:00Z',
    });
    expect(isMrPriceLocked(accepted800)).toBe(true);
    expect(getFinalPaise(accepted800)).toBe(80_000);

    // 2. Auto-approve limit or invoiced step also locks
    const autoApproved = makeBaseEstimate({
      status: 'approved',
      price_step: 'approved',
      final_paise: 75_000,
      approved_paise: 75_000,
      price_locked: true,
      approver_name: 'AUTO_LIMIT',
    });
    expect(isMrPriceLocked(autoApproved)).toBe(true);
    const invoiced = makeBaseEstimate({
      status: 'approved',
      price_step: 'invoiced',
      final_paise: 75_000,
      price_locked: false,
      invoice_id: 'inv-99',
    });
    expect(isMrPriceLocked(invoiced)).toBe(true);
  });
});
