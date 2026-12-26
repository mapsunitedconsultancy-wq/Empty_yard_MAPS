import { describe, expect, it } from 'vitest';
import {
  buildReleaseLetterFilename,
  buildReleaseLetterSubject,
  cleanOptionalText,
  computeDerivedLetterStatus,
  formatBoxesTableSummary,
  formatIstDdMmYyyy,
  mapContainerTypeToShortCode,
  normalizeCommercialContainerType,
  normalizeReleaseLetterSettings,
  paginateReleaseLetterLines,
  parseAndValidatePastedContainers,
  renderReleaseLetterBody,
  summarizeContainerTypeCounts,
  type YardCandidateBox,
} from './release-letter';
import { computeIsoCheckDigit } from './iso6346';

function validBoxNo(prefix10: string): string {
  const { digit } = computeIsoCheckDigit(prefix10);
  if (digit === null) throw new Error(`Invalid prefix ${prefix10}`);
  return `${prefix10}${digit}`;
}

function makeCandidate(overrides: Partial<YardCandidateBox> & { containerNo: string }): YardCandidateBox {
  return {
    visitId: `visit-${overrides.containerNo}`,
    containerId: `cont-${overrides.containerNo}`,
    isoCode: '22G1',
    sizeFt: 20,
    lineId: 'line-msc',
    lineName: 'MSC',
    grade: 'A',
    status: 'Available',
    holdReason: null,
    outAt: null,
    slotCode: 'A-01-01',
    tier: 1,
    blockCode: 'A',
    ...overrides,
  };
}

describe('Release Letter domain rules', () => {
  it('maps commercial and ISO 6346 container types to Release Letter short codes', () => {
    expect(mapContainerTypeToShortCode('20GP')).toBe('20DC');
    expect(mapContainerTypeToShortCode('40GP')).toBe('40DC');
    expect(mapContainerTypeToShortCode('40HC')).toBe('40HC');
    expect(mapContainerTypeToShortCode('45HC')).toBe('45HC');
    expect(mapContainerTypeToShortCode('20RF')).toBe('20RF');
    expect(mapContainerTypeToShortCode('40RF')).toBe('40RH');
    expect(mapContainerTypeToShortCode('40RH')).toBe('40RH');
    expect(mapContainerTypeToShortCode('20OT')).toBe('20OT');
    expect(mapContainerTypeToShortCode('40OT')).toBe('40OT');
    expect(mapContainerTypeToShortCode('20FR')).toBe('20FR');
    expect(mapContainerTypeToShortCode('40FR')).toBe('40FR');
    expect(mapContainerTypeToShortCode('20TK')).toBe('20TK');

    // ISO codes
    expect(mapContainerTypeToShortCode('22G1')).toBe('20DC');
    expect(mapContainerTypeToShortCode('42G1')).toBe('40DC');
    expect(mapContainerTypeToShortCode('45G1')).toBe('40HC');
    expect(mapContainerTypeToShortCode('45R1')).toBe('40RH');
    expect(normalizeCommercialContainerType('22U1')).toBe('20OT');
    expect(normalizeCommercialContainerType('42P1')).toBe('40FR');
    expect(normalizeCommercialContainerType('22T1')).toBe('20TK');

    // Custom depot override
    expect(mapContainerTypeToShortCode('20GP', { '20GP': '20DV' })).toBe('20DV');
  });

  it('fills body template placeholders and never emits undefined or null', () => {
    const body = renderReleaseLetterBody(
      'Release {count} box(es) of {line} at {depot} to {release_to}. Charges by {charges_by}.',
      {
        count: 8,
        line: 'MSC',
        depot: 'MAPS ECY Gandhidham',
        release_to: 'Kutch Agro Exports',
        charges_by: 'Kutch Agro Exports',
      }
    );
    expect(body).toBe(
      'Release 8 box(es) of MSC at MAPS ECY Gandhidham to Kutch Agro Exports. Charges by Kutch Agro Exports.'
    );

    const safeBody = renderReleaseLetterBody('To {release_to} / {charges_by} / {line}', {
      release_to: 'null',
      charges_by: undefined,
      line: 'undefined',
    });
    expect(safeBody).not.toContain('undefined');
    expect(safeBody).not.toContain('null');

    expect(cleanOptionalText('undefined')).toBe('');
    expect(cleanOptionalText('null')).toBe('');
    expect(cleanOptionalText(Number.NaN)).toBe('');
    expect(buildReleaseLetterSubject('Adani Exports')).toBe(
      'Release of Empty Containers to Adani Exports'
    );
  });

  it('formats dates in IST DD-MM-YYYY and summarizes container mixes', () => {
    expect(formatIstDdMmYyyy('2026-12-26')).toBe('26-12-2026');
    // 2026-12-25T20:00:00Z is 2026-12-26 01:30 IST
    expect(formatIstDdMmYyyy('2026-12-25T20:00:00Z')).toBe('26-12-2026');
    expect(formatIstDdMmYyyy(null)).toBe('');

    const mix = ['20DC', '20DC', '20DC', '20DC', '20DC', '20DC', '20DC', '40HC'];
    expect(summarizeContainerTypeCounts(mix)).toBe('8 containers (7 × 20DC, 1 × 40HC)');
    expect(formatBoxesTableSummary(mix)).toBe('8 · 7×20DC 1×40HC');
  });

  it('parses pasted container numbers across commas, spaces, newlines, and reports exact refusal codes', () => {
    const okNo = validBoxNo('MSKU123456');
    const spacedNo = validBoxNo('MSCU654321');
    const holdNo = validBoxNo('TCLU112233');
    const otherRlNo = validBoxNo('HLXU445566');
    const allocNo = validBoxNo('OOLU778899');
    const outNo = validBoxNo('CMAU990011');
    const missingNo = validBoxNo('ONEU223344');
    const badDigitNo = `${okNo.slice(0, 10)}${(Number(okNo[10]) + 1) % 10}`;

    const candidates = new Map<string, YardCandidateBox>([
      [okNo, makeCandidate({ containerNo: okNo })],
      [spacedNo, makeCandidate({ containerNo: spacedNo, isoCode: '45G1', sizeFt: 40 })],
      [holdNo, makeCandidate({ containerNo: holdNo, status: 'On hold', holdReason: 'Customs inspection' })],
      [otherRlNo, makeCandidate({ containerNo: otherRlNo, activeLetterId: 'rl-old', activeLetterNo: 'RL-2612-0001' })],
      [allocNo, makeCandidate({ containerNo: allocNo, allocatedRoId: 'ro-1', allocatedRoNo: 'RO-2612-0099' })],
      [outNo, makeCandidate({ containerNo: outNo, status: 'Out', outAt: '2026-12-20T10:00:00Z' })],
    ]);

    const raw = [
      okNo,
      `${spacedNo.slice(0, 4)} ${spacedNo.slice(4, 10)}-${spacedNo[10]}`,
      `${holdNo}, ${otherRlNo}`,
      `${allocNo}   ${outNo}`,
      `${missingNo}\n${badDigitNo}\n${okNo}`,
    ].join('\n');

    const res = parseAndValidatePastedContainers(raw, candidates);
    expect(res.accepted.map((b) => b.containerNo)).toEqual([okNo, spacedNo]);

    const byCode = new Map(res.rejected.map((r) => [r.normalized, r.code]));
    expect(byCode.get(holdNo)).toBe('ON_HOLD');
    expect(byCode.get(otherRlNo)).toBe('ON_OTHER_LETTER');
    expect(byCode.get(allocNo)).toBe('ALLOCATED_ELSEWHERE');
    expect(byCode.get(outNo)).toBe('NOT_IN_YARD');
    expect(byCode.get(missingNo)).toBe('NOT_IN_YARD');
    expect(byCode.get(badDigitNo)).toBe('BAD_CHECK_DIGIT');
    expect(res.rejected.find((r) => r.code === 'DUPLICATE')?.normalized).toBe(okNo);

    // When moveAllocated is true, ALLOCATED_ELSEWHERE becomes accepted
    const moved = parseAndValidatePastedContainers(allocNo, candidates, { moveAllocated: true });
    expect(moved.accepted.map((b) => b.containerNo)).toEqual([allocNo]);
    expect(moved.rejected).toHaveLength(0);
  });

  it('paginates 18 rows on page 1 and 30 rows per continuation page, builds safe filenames, and derives statuses', () => {
    const mk = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
    expect(paginateReleaseLetterLines(mk(0)).map((p) => p.length)).toEqual([0]);
    expect(paginateReleaseLetterLines(mk(8)).map((p) => p.length)).toEqual([8]);
    expect(paginateReleaseLetterLines(mk(18)).map((p) => p.length)).toEqual([18]);
    expect(paginateReleaseLetterLines(mk(19)).map((p) => p.length)).toEqual([18, 1]);
    expect(paginateReleaseLetterLines(mk(30)).map((p) => p.length)).toEqual([18, 12]);
    expect(paginateReleaseLetterLines(mk(50)).map((p) => p.length)).toEqual([18, 30, 2]);

    expect(buildReleaseLetterFilename('RL-2612-0007', 'Kutch Agro Exports Pvt. Ltd.')).toBe(
      'RL-2612-0007_Release_to_Kutch_Agro_Exports_Pvt_Ltd.pdf'
    );

    expect(computeDerivedLetterStatus('issued', 8, 0)).toBe('issued');
    expect(computeDerivedLetterStatus('issued', 8, 3)).toBe('partly_out');
    expect(computeDerivedLetterStatus('partly_out', 8, 8)).toBe('completed');
    expect(computeDerivedLetterStatus('cancelled', 8, 3)).toBe('cancelled');

    const normalized = normalizeReleaseLetterSettings({
      default_letterhead_kind: 'line',
      type_code_map: { '20GP': '20DV' },
    });
    expect(normalized.defaultLetterheadKind).toBe('line');
    expect(normalized.typeCodeMap['20GP']).toBe('20DV');
    expect(normalized.typeCodeMap['40HC']).toBe('40HC');
    expect(normalized.stampDataUrl).toBeNull();
  });
});
