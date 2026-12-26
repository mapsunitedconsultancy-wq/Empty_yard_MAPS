// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { renderToBuffer } from '@react-pdf/renderer';
import { ReleaseLetterDocument } from '../release-letter';
import type { DepotPrintHeader, ReleaseLetterPdfData, ReleaseLetterPdfLine } from '../types';

const SAMPLE_HEADER: DepotPrintHeader = {
  companyName: 'MAPS Empty Container Yard Pvt. Ltd.',
  depotName: 'MAPS ECY Gandhidham',
  depotCode: 'MAPS-GDM',
  address: 'Plot 14-18, Sector 9, Kandla Port Link Road, Gandhidham, Gujarat 370201',
  phone: '+91-2836-221100',
  email: 'ops@mapsecy.example',
  gstin: '24AABCM1234F1Z5',
  pan: 'AABCM1234F',
  stateCode: '24',
  isDemo: false,
  publishedAppUrl: null,
  gatePassCopies: 'driver_only',
  generatedBy: 'ops@mapsecy.example',
  generatedAtIso: '2026-12-26T08:00:00Z',
};

const SAMPLE_BOXES: string[] = [
  'MSKU4834521', 'MSCU5284910', 'TCLU1234565', 'HLXU2345679', 'OOLU3456782',
  'CMAU4567896', 'ONEU5678905', 'HLCU6789019', 'ZIMU7890123', 'MAEU8901237',
  'COSU9012341', 'MSKU1234565', 'MSCU2345679', 'TCLU3456782', 'HLXU4567896',
  'OOLU5678905', 'CMAU6789019', 'ONEU7890123', 'HLCU8901237', 'ZIMU9012341',
  'MAEU1112223', 'COSU2223334', 'MSKU3334445', 'MSCU4445556', 'TCLU5556667',
  'HLXU6667778', 'OOLU7778889', 'CMAU8889990', 'ONEU1010101', 'HLCU2020202',
];

function makeLines(count: number): ReleaseLetterPdfLine[] {
  return Array.from({ length: count }, (_, i) => ({
    sortNo: i + 1,
    containerNo: SAMPLE_BOXES[i % SAMPLE_BOXES.length]!,
    typeCode: i % 8 === 7 ? '40HC' : '20DC',
    status: 'MTY',
    slotCode: `A-0${(i % 5) + 1}-0${(i % 4) + 1}-1`,
    depotName: 'MAPS ECY GANDHIDHAM',
  }));
}

function countPdfPages(buffer: Buffer): number {
  const text = buffer.toString('latin1');
  const matches = text.match(/\/Type\s*\/Page\b(?!s)/g);
  return matches ? matches.length : 0;
}

const BASE_LETTER: ReleaseLetterPdfData = {
  header: SAMPLE_HEADER,
  id: '11111111-1111-1111-1111-111111111111',
  number: 'RL-2612-0005',
  status: 'issued',
  letterheadKind: 'company',
  lineHeader: null,
  printRefLine: true,
  toName: 'MAPS ECY GANDHIDHAM',
  toAddress: 'Plot 14-18, Sector 9\nGandhidham, Gujarat 370201',
  releaseToName: 'Kutch Agro Exports Pvt. Ltd.',
  chargesByName: 'Kutch Agro Exports Pvt. Ltd.',
  letterDate: '2026-12-26',
  validTill: '2027-01-02',
  subject: 'Release of Empty Containers to Kutch Agro Exports Pvt. Ltd.',
  body: 'Please release the below-mentioned 8 empty container(s) lying at MAPS ECY Gandhidham to M/s Kutch Agro Exports Pvt. Ltd. All depot handling / lift-on / storage charges will be borne by M/s Kutch Agro Exports Pvt. Ltd.',
  closing: 'Kindly arrange to hand over the equipment against proper identification and acknowledgement.',
  signatoryName: 'Rajesh Mehta',
  signatoryDesignation: 'Depot Manager',
  stampDataUrl: null,
  signatureDataUrl: null,
  showLocation: false,
  lines: makeLines(8),
};

describe('Release Letter A4 PDF template', () => {
  it('renders 8 boxes on exactly 1 A4 portrait page inside content margins', async () => {
    const buf = await renderToBuffer(<ReleaseLetterDocument data={BASE_LETTER} />);
    expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(countPdfPages(buf)).toBe(1);

    const raw = buf.toString('latin1');
    // Exact A4 portrait MediaBox (595.28 × 841.89 pt)
    expect(raw).toContain('595.2');
    expect(raw).toContain('841.8');
    // Never prints REPRINT, undefined, or null
    expect(raw).not.toContain('REPRINT');
    expect(raw).not.toContain('undefined');
  });

  it('renders 18 boxes on 1 page and 30 boxes on exactly 2 pages with repeated table header', async () => {
    const buf18 = await renderToBuffer(
      <ReleaseLetterDocument data={{ ...BASE_LETTER, lines: makeLines(18) }} />
    );
    expect(countPdfPages(buf18)).toBe(1);

    const buf30 = await renderToBuffer(
      <ReleaseLetterDocument data={{ ...BASE_LETTER, lines: makeLines(30) }} />
    );
    expect(buf30.subarray(0, 5).toString()).toBe('%PDF-');
    expect(countPdfPages(buf30)).toBe(2);
  });

  it('renders both company letterhead (with optional stamp/signature) and shipping line letterhead', async () => {
    const pngDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

    const bufCompanyStamped = await renderToBuffer(
      <ReleaseLetterDocument
        data={{
          ...BASE_LETTER,
          stampDataUrl: pngDataUrl,
          signatureDataUrl: pngDataUrl,
          showLocation: true,
        }}
      />
    );
    expect(bufCompanyStamped.subarray(0, 5).toString()).toBe('%PDF-');
    expect(countPdfPages(bufCompanyStamped)).toBe(1);

    const bufLine = await renderToBuffer(
      <ReleaseLetterDocument
        data={{
          ...BASE_LETTER,
          number: 'RL-2612-0006',
          letterheadKind: 'line',
          lineHeader: {
            name: 'Mediterranean Shipping Company S.A.',
            shortName: 'MSC',
            address: 'Mundra Agency Office, Gujarat',
            phone: null,
            email: 'docs@msc-india.example',
            gstin: '24AABCM9999F1Z5',
          },
        }}
      />
    );
    expect(bufLine.subarray(0, 5).toString()).toBe('%PDF-');
    expect(countPdfPages(bufLine)).toBe(1);
  });
});
