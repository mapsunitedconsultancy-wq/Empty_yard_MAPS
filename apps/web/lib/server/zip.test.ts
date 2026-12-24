import { describe, expect, it } from 'vitest';
import { buildZipBuffer, crc32, sanitizeZipEntryName } from './zip';

function parseZipEntries(zip: Buffer): Array<{ name: string; data: Buffer; crc: number }> {
  // Locate EOCD record from the end
  let eocdOffset = -1;
  for (let i = zip.length - 22; i >= 0; i--) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset === -1) throw new Error('EOCD not found');

  const totalEntries = zip.readUInt16LE(eocdOffset + 10);
  let cdOffset = zip.readUInt32LE(eocdOffset + 16);
  const out: Array<{ name: string; data: Buffer; crc: number }> = [];

  for (let i = 0; i < totalEntries; i++) {
    expect(zip.readUInt32LE(cdOffset)).toBe(0x02014b50);
    const nameLen = zip.readUInt16LE(cdOffset + 28);
    const extraLen = zip.readUInt16LE(cdOffset + 30);
    const commentLen = zip.readUInt16LE(cdOffset + 32);
    const localOffset = zip.readUInt32LE(cdOffset + 42);
    const crc = zip.readUInt32LE(cdOffset + 16);
    const size = zip.readUInt32LE(cdOffset + 24);
    const name = zip.subarray(cdOffset + 46, cdOffset + 46 + nameLen).toString('utf8');

    expect(zip.readUInt32LE(localOffset)).toBe(0x04034b50);
    const localNameLen = zip.readUInt16LE(localOffset + 26);
    const localExtraLen = zip.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const data = zip.subarray(dataStart, dataStart + size);

    out.push({ name, data, crc });
    cdOffset += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

describe('Zero-dependency PKZIP builder', () => {
  it('computes standard IEEE 802.3 CRC-32', () => {
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926);
  });

  it('sanitizes traversal and invalid filename characters', () => {
    expect(sanitizeZipEntryName('../reports\\Survey:1?.pdf')).toBe('reports/Survey_1_.pdf');
    expect(sanitizeZipEntryName('  ../../  ')).toBe('file.bin');
  });

  it('packs and round-trips multiple reports and photos cleanly', () => {
    const pdfA = Buffer.from('%PDF-1.4 sample survey');
    const jpg1 = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
    const zip = buildZipBuffer([
      { name: 'reports/01_Survey_SRV-1.pdf', data: pdfA, date: new Date('2026-12-24T12:00:00Z') },
      { name: 'photos/01_FRONT.jpg', data: jpg1, date: new Date('2026-12-24T12:00:00Z') },
      { name: 'photos/01_FRONT.jpg', data: jpg1, date: new Date('2026-12-24T12:00:00Z') },
    ]);

    const parsed = parseZipEntries(zip);
    expect(parsed).toHaveLength(3);
    expect(parsed[0]!.name).toBe('reports/01_Survey_SRV-1.pdf');
    expect(parsed[0]!.data.equals(pdfA)).toBe(true);
    expect(parsed[0]!.crc).toBe(crc32(pdfA));

    expect(parsed[1]!.name).toBe('photos/01_FRONT.jpg');
    expect(parsed[1]!.data.equals(jpg1)).toBe(true);

    // Duplicate filenames auto-deduplicate
    expect(parsed[2]!.name).toBe('photos/01_FRONT_2.jpg');
  });

  it('creates a valid empty ZIP archive', () => {
    const zip = buildZipBuffer([]);
    expect(zip.length).toBe(22);
    expect(parseZipEntries(zip)).toEqual([]);
  });
});
