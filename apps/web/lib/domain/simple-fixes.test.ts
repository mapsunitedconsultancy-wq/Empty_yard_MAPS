import { describe, expect, it } from 'vitest';
import {
  computeAttentionItems,
  deriveActivityCategory,
  formatEventSentence,
} from './attention';
import { daysUntilIst, isEndingSoon } from './dates';
import { formatLineDisplayName, isReeferContainer, matchesRoLineType } from './lines';
import {
  formatApprovalRefLabel,
  formatDamageCodeLabel,
  formatMrHistoryActionLabel,
  formatRepairMethodLabel,
} from './mr-price';
import {
  checkBoxEligibilityForReleaseLetter,
  DEFAULT_RL_BODY_TEMPLATE,
  DEFAULT_RL_CLOSING_TEXT,
  summarizeEmptyPickerReason,
  type YardCandidateBox,
} from './release-letter';

describe('Line display names & Gate Out reefer guard', () => {
  it('maps legal names to single short display names', () => {
    expect(formatLineDisplayName({ name: 'Mediterranean Shipping Company', short_name: 'MSC' })).toBe('MSC');
    expect(formatLineDisplayName('CMA CGM SA')).toBe('CMA CGM');
    expect(formatLineDisplayName('Hapag-Lloyd AG')).toBe('Hapag-Lloyd');
    expect(formatLineDisplayName('Maersk Line')).toBe('Maersk');
    expect(formatLineDisplayName('Ocean Network Express')).toBe('ONE');
  });

  it('never auto-picks a reefer for a dry RO line', () => {
    const reefer20 = { size_ft: 20, iso_code: '22R1', type_group: 'RF' };
    const dry20 = { size_ft: 20, iso_code: '22G1', type_group: 'GP' };
    const hc40 = { size_ft: 40, iso_code: '45G1', type_group: 'HC' };

    expect(isReeferContainer(reefer20)).toBe(true);
    expect(isReeferContainer(dry20)).toBe(false);

    // Dry lines MUST refuse reefers
    expect(matchesRoLineType(reefer20, '20')).toBe(false);
    expect(matchesRoLineType(reefer20, '20DC')).toBe(false);
    expect(matchesRoLineType(reefer20, '20GP')).toBe(false);

    // Reefer line accepts only reefers of same size
    expect(matchesRoLineType(reefer20, '20RF')).toBe(true);
    expect(matchesRoLineType(dry20, '20RF')).toBe(false);

    // Dry lines accept dry boxes of matching size/HC
    expect(matchesRoLineType(dry20, '20DC')).toBe(true);
    expect(matchesRoLineType(hc40, '40HC')).toBe(true);
    expect(matchesRoLineType(hc40, '40DC')).toBe(false);
  });
});

describe('Release Letter NOT_GATED_IN, wording & empty picker reason', () => {
  it('uses the sample letter default wording', () => {
    expect(DEFAULT_RL_BODY_TEMPLATE).toContain(
      'We hereby authorize the release of the empty containers listed below to {release_to}.'
    );
    expect(DEFAULT_RL_BODY_TEMPLATE).toContain('{charges_by}');
    expect(DEFAULT_RL_CLOSING_TEXT).toBe('Thank you for your cooperation.');
  });

  it('refuses boxes still waiting at gate with NOT_GATED_IN', () => {
    const waitingBox: YardCandidateBox = {
      visitId: 'v-1',
      containerId: 'c-1',
      containerNo: 'HAOU1247996',
      isoCode: '22G1',
      sizeFt: 20,
      lineId: 'l-1',
      lineName: 'MSC',
      grade: 'A',
      status: 'Pending from Surveyor',
      holdReason: null,
      outAt: null,
      slotCode: null,
      tier: null,
      blockCode: null,
      gateInDone: false,
    };
    const res = checkBoxEligibilityForReleaseLetter(waitingBox);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe('NOT_GATED_IN');
      expect(res.reason).toBe('Not gated in yet (waiting at gate)');
    }
  });

  it('explains why the empty picker has no free boxes', () => {
    const boxes: YardCandidateBox[] = Array.from({ length: 8 }, (_, i) => ({
      visitId: `v-${i}`,
      containerId: `c-${i}`,
      containerNo: `MSKU100000${i}`,
      isoCode: '22G1',
      sizeFt: 20,
      lineId: 'l-1',
      lineName: 'Maersk',
      grade: 'A',
      status: 'Allocated',
      holdReason: null,
      outAt: null,
      slotCode: 'A-01-01',
      tier: 1,
      blockCode: 'A',
      gateInDone: true,
      activeLetterId: 'rl-1',
      activeLetterNo: 'RL-2612-0001',
    }));
    expect(summarizeEmptyPickerReason(boxes)).toContain('8 boxes already on RL-2612-0001');
  });
});

describe('M&R labels, ending-soon chip, attention count & activity sentences', () => {
  it('formats plain damage, repair, final-typed, and AUTO_LIMIT labels', () => {
    expect(formatDamageCodeLabel('DT')).toBe('DT (Dent)');
    expect(formatRepairMethodLabel('WE')).toBe('WE (Weld)');
    expect(formatApprovalRefLabel('AUTO_LIMIT')).toBe('Approved automatically (within contract limit)');
    expect(formatApprovalRefLabel('AUTO_LIMIT', 'Utsav')).toBe('Final price typed by Utsav');
    expect(formatMrHistoryActionLabel('final_typed')).toBe('final typed');
  });

  it('flags release orders and contracts ending within 3 days', () => {
    expect(daysUntilIst('2026-12-30', '2026-12-27')).toBe(3);
    expect(isEndingSoon('2026-12-30', '2026-12-27')).toBe(true);
    expect(isEndingSoon('2026-12-31', '2026-12-27')).toBe(false);
    expect(isEndingSoon('2026-12-26', '2026-12-27')).toBe(false);
  });

  it('computes identical attention items and plain activity sentences', () => {
    const items = computeAttentionItems({
      estimatesAwaiting: [{ id: 'e1', number: 'EST-1', total_paise: 10000 }],
      failedPti: [],
      pendingPhotos: [{ is_overdue: false }],
      gateQueue: [],
      stock: [],
    });
    expect(items).toHaveLength(2);
    expect(formatEventSentence({ type: 'container.gated_in', container_no: 'MSKU4834521' })).toBe(
      'MSKU 483452 1 gated in to yard'
    );
  });

  it('classifies and formats workshop, yard move, and auth activity events', () => {
    expect(deriveActivityCategory('wash.changed')).toBe('workshop');
    expect(deriveActivityCategory('estimate.decided')).toBe('workshop');
    expect(deriveActivityCategory('repair.changed')).toBe('workshop');
    expect(deriveActivityCategory('pti.recorded')).toBe('workshop');
    expect(deriveActivityCategory('container.moved')).toBe('yard');
    expect(deriveActivityCategory('slot.placed')).toBe('yard');
    expect(deriveActivityCategory('auth.login')).toBe('auth');
    expect(deriveActivityCategory('auth.logout')).toBe('auth');
    expect(deriveActivityCategory('auth.pin_unlock')).toBe('auth');

    expect(
      formatEventSentence({
        type: 'wash.changed',
        container_no: 'MSKU4834521',
        data: { status: 'done', after_grade: 'A', certificate_no: 'CLN-001' },
      })
    ).toBe('Washing completed for MSKU 483452 1 (Grade A · CLN-001)');

    expect(
      formatEventSentence({
        type: 'repair.changed',
        container_no: 'MSKU4834521',
        data: { status: 'done' },
      })
    ).toBe('Repair completed on MSKU 483452 1');

    expect(
      formatEventSentence({
        type: 'container.moved',
        container_no: 'MSKU4834521',
        data: { from: 'A-01-01-1', to: 'B-02-01-2' },
      })
    ).toBe('MSKU 483452 1 moved from A-01-01-1 to B-02-01-2');

    expect(
      formatEventSentence({
        type: 'pti.recorded',
        container_no: 'MSKU4834521',
        data: { result: 'pass', certificate_no: 'PTI-77' },
      })
    ).toBe('Reefer PTI recorded for MSKU 483452 1 (PASS · PTI-77)');

    expect(formatEventSentence({ type: 'auth.login' })).toBe('Signed in to system');
    expect(formatEventSentence({ type: 'auth.logout' })).toBe('Signed out of system');
  });
});
