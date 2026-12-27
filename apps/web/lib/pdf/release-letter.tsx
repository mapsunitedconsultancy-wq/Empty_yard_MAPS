// A4 Portrait Release Letter PDF (210 × 297 mm, 20 mm side / 15 mm top-bottom margins).
// Light letterhead variant (company OR shipping line), NO REPRINT mark, shared footer.

import { Document, Image, Page, Text, View } from '@react-pdf/renderer';
import {
  cleanOptionalText,
  formatIstDdMmYyyy,
  paginateReleaseLetterLines,
  summarizeContainerTypeCounts,
} from '@/lib/domain/release-letter';
import { formatContainerNo } from '@/lib/domain/iso6346';
import { A4_PORTRAIT, COLORS, Footer, ensurePdfFonts, mm } from './parts';
import type { ReleaseLetterPdfData, ReleaseLetterPdfLine } from './types';

const CONTENT_W_MM = 170; // 210 - 20 - 20

function formatDisplayEquipNo(raw: string): string {
  const clean = cleanOptionalText(raw);
  if (!clean) return '';
  const f = formatContainerNo(clean); // "MSKU 483452 1"
  const parts = f.split(' ');
  return parts.length === 3 ? `${parts[0]} ${parts[1]}-${parts[2]}` : f;
}

function LetterheadHeader({ data }: { data: ReleaseLetterPdfData }) {
  const isLine = data.letterheadKind === 'line' && Boolean(data.lineHeader?.name);
  const issuerName = isLine
    ? cleanOptionalText(data.lineHeader?.name)
    : cleanOptionalText(data.header.depotName) || cleanOptionalText(data.header.companyName);
  const badgeText = isLine
    ? (cleanOptionalText(data.lineHeader?.shortName) || issuerName).slice(0, 4).toUpperCase()
    : (cleanOptionalText(data.header.depotCode).split('-')[0] || 'MAPS').slice(0, 4).toUpperCase();

  const addressText = isLine
    ? cleanOptionalText(data.lineHeader?.address)
    : cleanOptionalText(data.header.address);

  const contactLine = isLine
    ? [
        cleanOptionalText(data.lineHeader?.phone) ? `Ph: ${cleanOptionalText(data.lineHeader?.phone)}` : '',
        cleanOptionalText(data.lineHeader?.email),
      ]
        .filter(Boolean)
        .join(' · ')
    : [
        cleanOptionalText(data.header.phone) ? `Ph: ${cleanOptionalText(data.header.phone)}` : '',
        cleanOptionalText(data.header.email),
      ]
        .filter(Boolean)
        .join(' · ');
  const gstinLine = isLine
    ? cleanOptionalText(data.lineHeader?.gstin)
      ? `GSTIN: ${cleanOptionalText(data.lineHeader?.gstin)}`
      : ''
    : cleanOptionalText(data.header.gstin)
      ? `GSTIN: ${cleanOptionalText(data.header.gstin)}`
      : '';
  const companySubLabel =
    !isLine &&
    cleanOptionalText(data.header.companyName) &&
    cleanOptionalText(data.header.companyName).toLowerCase() !== issuerName.toLowerCase()
      ? cleanOptionalText(data.header.companyName)
      : 'Empty Container Yard';

  return (
    <View style={{ width: mm(CONTENT_W_MM), marginBottom: mm(4) }}>
      <View
        style={{
          flexDirection: 'row',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: mm(6),
          paddingBottom: mm(2.5),
          minHeight: mm(16),
        }}
      >
        {/* Left: Monogram/Logo */}
        <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
          <View
            style={{
              width: mm(12),
              height: mm(12),
              borderRadius: mm(1.5),
              backgroundColor: isLine ? '#1E293B' : COLORS.navy,
              alignItems: 'center',
              justifyContent: 'center',
              marginRight: mm(2.5),
              flexShrink: 0,
            }}
          >
            <Text style={{ fontSize: 8, fontFamily: 'Inter', fontWeight: 700, color: COLORS.white }}>
              {badgeText}
            </Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 11, fontFamily: 'Inter', fontWeight: 700, color: COLORS.navy }}>
              {issuerName}
            </Text>
            {!isLine && (
              <Text style={{ fontSize: 7.2, fontFamily: 'Inter', color: COLORS.slateMid, marginTop: mm(0.3) }}>
                {companySubLabel}
              </Text>
            )}
            {isLine && cleanOptionalText(data.lineHeader?.shortName) && (
              <Text style={{ fontSize: 7.2, fontFamily: 'Inter', color: COLORS.slateMid, marginTop: mm(0.3) }}>
                Shipping Line / Equipment Owner
              </Text>
            )}
          </View>
        </View>

        {/* Right: Issuer Address & Contact */}
        <View style={{ width: mm(78), alignItems: 'flex-end', flexShrink: 0 }}>
          {addressText ? (
            <Text
              style={{
                fontSize: 7.3,
                fontFamily: 'Inter',
                color: COLORS.slateMid,
                textAlign: 'right',
                lineHeight: 1.3,
              }}
            >
              {addressText}
            </Text>
          ) : null}
          {contactLine ? (
            <Text
              style={{
                fontSize: 6.8,
                fontFamily: 'NotoSansMono',
                color: COLORS.slateMid,
                textAlign: 'right',
                marginTop: mm(0.4),
              }}
            >
              {contactLine}
            </Text>
          ) : null}
          {gstinLine ? (
            <Text
              style={{
                fontSize: 6.8,
                fontFamily: 'NotoSansMono',
                color: COLORS.slateMid,
                textAlign: 'right',
                marginTop: mm(0.2),
              }}
            >
              {gstinLine}
            </Text>
          ) : null}
        </View>
      </View>

      {/* Thin amber rule */}
      <View style={{ width: mm(CONTENT_W_MM), height: mm(0.6), backgroundColor: COLORS.amber }} />
    </View>
  );
}

function EquipmentTable({
  rows,
  startIndex,
  showLocation,
}: {
  rows: ReleaseLetterPdfLine[];
  startIndex: number;
  showLocation: boolean;
}) {
  const border = mm(0.3);
  const borderColor = COLORS.borderStrong;

  const colWidths = showLocation
    ? { equip: 44, type: 20, status: 18, loc: 28, depot: 60 }
    : { equip: 46, type: 22, status: 22, loc: 0, depot: 80 };

  const cellBase = {
    justifyContent: 'center' as const,
    paddingHorizontal: mm(1.8),
    borderRightWidth: border,
    borderRightColor: borderColor,
  };

  return (
    <View
      style={{
        width: mm(CONTENT_W_MM),
        borderTopWidth: border,
        borderLeftWidth: border,
        borderColor,
      }}
    >
      {/* Header Row */}
      <View
        style={{
          flexDirection: 'row',
          height: mm(7),
          backgroundColor: '#F1F5F9',
          borderBottomWidth: border,
          borderBottomColor: borderColor,
        }}
      >
        <View style={{ ...cellBase, width: mm(colWidths.equip) }}>
          <Text style={{ fontSize: 7.5, fontFamily: 'Inter', fontWeight: 700, color: COLORS.navy }}>
            Equipment No.
          </Text>
        </View>
        <View style={{ ...cellBase, width: mm(colWidths.type), alignItems: 'center' }}>
          <Text style={{ fontSize: 7.5, fontFamily: 'Inter', fontWeight: 700, color: COLORS.navy }}>
            Type
          </Text>
        </View>
        <View style={{ ...cellBase, width: mm(colWidths.status), alignItems: 'center' }}>
          <Text style={{ fontSize: 7.5, fontFamily: 'Inter', fontWeight: 700, color: COLORS.navy }}>
            Status
          </Text>
        </View>
        {showLocation && (
          <View style={{ ...cellBase, width: mm(colWidths.loc), alignItems: 'center' }}>
            <Text style={{ fontSize: 7.5, fontFamily: 'Inter', fontWeight: 700, color: COLORS.navy }}>
              Location
            </Text>
          </View>
        )}
        <View style={{ ...cellBase, width: mm(colWidths.depot) }}>
          <Text style={{ fontSize: 7.5, fontFamily: 'Inter', fontWeight: 700, color: COLORS.navy }}>
            Current Terminal/Depot Name
          </Text>
        </View>
      </View>

      {/* Rows */}
      {rows.length === 0 ? (
        <View
          style={{
            flexDirection: 'row',
            height: mm(7),
            borderBottomWidth: border,
            borderBottomColor: borderColor,
            alignItems: 'center',
            justifyContent: 'center',
            borderRightWidth: border,
            borderRightColor: borderColor,
          }}
        >
          <Text style={{ fontSize: 8, fontFamily: 'Inter', color: COLORS.slateLight }}>
            No containers selected
          </Text>
        </View>
      ) : (
        rows.map((row, i) => (
          <View
            key={`${row.containerNo}-${startIndex + i}`}
            style={{
              flexDirection: 'row',
              minHeight: mm(7),
              borderBottomWidth: border,
              borderBottomColor: borderColor,
            }}
          >
            <View style={{ ...cellBase, width: mm(colWidths.equip) }}>
              <Text style={{ fontSize: 8.5, fontFamily: 'NotoSansMono', fontWeight: 700, color: COLORS.navy }}>
                {formatDisplayEquipNo(row.containerNo)}
              </Text>
            </View>
            <View style={{ ...cellBase, width: mm(colWidths.type), alignItems: 'center' }}>
              <Text style={{ fontSize: 8, fontFamily: 'NotoSansMono', color: COLORS.navy }}>
                {cleanOptionalText(row.typeCode)}
              </Text>
            </View>
            <View style={{ ...cellBase, width: mm(colWidths.status), alignItems: 'center' }}>
              <Text style={{ fontSize: 8, fontFamily: 'Inter', fontWeight: 600, color: COLORS.navy }}>
                MTY
              </Text>
            </View>
            {showLocation && (
              <View style={{ ...cellBase, width: mm(colWidths.loc), alignItems: 'center' }}>
                <Text style={{ fontSize: 7.5, fontFamily: 'NotoSansMono', color: COLORS.slateDark }}>
                  {cleanOptionalText(row.slotCode)}
                </Text>
              </View>
            )}
            <View style={{ ...cellBase, width: mm(colWidths.depot) }}>
              <Text style={{ fontSize: 7.5, fontFamily: 'Inter', color: COLORS.slateDark }}>
                {cleanOptionalText(row.depotName)}
              </Text>
            </View>
          </View>
        ))
      )}
    </View>
  );
}

export function ReleaseLetterDocument({ data }: { data: ReleaseLetterPdfData }) {
  ensurePdfFonts();

  const isLine = data.letterheadKind === 'line' && Boolean(data.lineHeader?.name);
  const issuerName = isLine
    ? cleanOptionalText(data.lineHeader?.name)
    : cleanOptionalText(data.header.depotName) || cleanOptionalText(data.header.companyName);

  const pages = paginateReleaseLetterLines(data.lines, 18, 30);
  const totalSummary = summarizeContainerTypeCounts(data.lines.map((l) => l.typeCode));
  const dateDisplay = formatIstDdMmYyyy(data.letterDate);
  const validTillDisplay = formatIstDdMmYyyy(data.validTill);
  const refLabel = cleanOptionalText(data.number) || 'RL-DRAFT';
  const toName = cleanOptionalText(data.toName);
  const toAddrLines = cleanOptionalText(data.toAddress)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const subjectText =
    cleanOptionalText(data.subject) ||
    (cleanOptionalText(data.releaseToName)
      ? `Release of Empty Containers to ${cleanOptionalText(data.releaseToName)}`
      : 'Release of Empty Containers');
  const bodyParagraphs = cleanOptionalText(data.body)
    .split(/\r?\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  const closingText = cleanOptionalText(data.closing);
  const sigName = cleanOptionalText(data.signatoryName);
  const sigDesig = cleanOptionalText(data.signatoryDesignation);

  let runningOffset = 0;

  return (
    <Document title={`Release Letter ${refLabel}`}>
      {pages.map((pageRows, pageIdx) => {
        const isFirst = pageIdx === 0;
        const isLast = pageIdx === pages.length - 1;
        const startIndex = runningOffset;
        runningOffset += pageRows.length;

        return (
          <Page
            key={`rl-page-${pageIdx + 1}`}
            size={A4_PORTRAIT}
            style={{
              paddingTop: mm(15),
              paddingBottom: mm(15),
              paddingLeft: mm(20),
              paddingRight: mm(20),
              fontFamily: 'Inter',
              color: COLORS.slateDark,
              justifyContent: 'space-between',
            }}
          >
            {/* Main page body */}
            <View style={{ width: mm(CONTENT_W_MM) }}>
              {isFirst ? (
                <>
                  <LetterheadHeader data={data} />

                  {/* Draft Banner (never prints REPRINT on issued letters) */}
                  {data.status === 'draft' && (
                    <View
                      style={{
                        marginBottom: mm(2.5),
                        paddingVertical: mm(1),
                        paddingHorizontal: mm(2.5),
                        backgroundColor: COLORS.amberPale,
                        borderWidth: 0.4,
                        borderColor: COLORS.amber,
                        alignSelf: 'flex-start',
                      }}
                    >
                      <Text style={{ fontSize: 7, fontFamily: 'Inter', fontWeight: 700, color: COLORS.navy }}>
                        DRAFT — NOT VALID FOR GATE OUT
                      </Text>
                    </View>
                  )}

                  {/* Ref line */}
                  {data.printRefLine && (
                    <View style={{ marginBottom: mm(2.5) }}>
                      <Text style={{ fontSize: 8.5, fontFamily: 'NotoSansMono', fontWeight: 700, color: COLORS.navy }}>
                        Ref: {refLabel}
                      </Text>
                    </View>
                  )}

                  {/* To (left) and Date (right) on one baseline */}
                  <View
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'flex-start',
                      marginBottom: mm(3.5),
                    }}
                  >
                    <View style={{ width: mm(108) }}>
                      <Text style={{ fontSize: 8.5, fontFamily: 'Inter', fontWeight: 600, color: COLORS.navy }}>
                        To,
                      </Text>
                      {toName ? (
                        <Text style={{ fontSize: 9, fontFamily: 'Inter', fontWeight: 700, color: COLORS.navy, marginTop: mm(0.5) }}>
                          {toName}
                        </Text>
                      ) : null}
                      {toAddrLines.map((line, i) => (
                        <Text key={i} style={{ fontSize: 8, fontFamily: 'Inter', color: COLORS.slateMid, lineHeight: 1.3 }}>
                          {line}
                        </Text>
                      ))}
                    </View>
                    <View style={{ width: mm(56), alignItems: 'flex-end' }}>
                      {dateDisplay ? (
                        <Text style={{ fontSize: 8.5, fontFamily: 'Inter', fontWeight: 600, color: COLORS.navy }}>
                          Date: <Text style={{ fontFamily: 'NotoSansMono' }}>{dateDisplay}</Text>
                        </Text>
                      ) : null}
                      {validTillDisplay ? (
                        <Text style={{ fontSize: 7.5, fontFamily: 'Inter', color: COLORS.slateMid, marginTop: mm(0.8) }}>
                          Valid till: <Text style={{ fontFamily: 'NotoSansMono' }}>{validTillDisplay}</Text>
                        </Text>
                      ) : null}
                    </View>
                  </View>

                  {/* Subject */}
                  <View style={{ marginBottom: mm(3) }}>
                    <Text style={{ fontSize: 9.5, fontFamily: 'Inter', fontWeight: 700, color: COLORS.navy }}>
                      Subject: {subjectText}
                    </Text>
                  </View>

                  {/* Closing */}
                  <View style={{ marginBottom: mm(2.5) }}>
                    <Text style={{ fontSize: 8.5, fontFamily: 'Inter', color: COLORS.slateDark, marginBottom: mm(1.5) }}>
                      Dear Sir/Madam,
                    </Text>
                    {bodyParagraphs.map((para, i) => (
                      <Text
                        key={i}
                        style={{
                          fontSize: 8.5,
                          fontFamily: 'Inter',
                          color: COLORS.slateDark,
                          lineHeight: 1.38,
                          marginBottom: mm(1.2),
                        }}
                      >
                        {para}
                      </Text>
                    ))}
                    {validTillDisplay ? (
                      <Text style={{ fontSize: 8, fontFamily: 'Inter', color: COLORS.slateMid, marginBottom: mm(1) }}>
                        This authorization is valid till {validTillDisplay}.
                      </Text>
                    ) : null}
                    {closingText ? (
                      <Text style={{ fontSize: 8.5, fontFamily: 'Inter', color: COLORS.slateDark, lineHeight: 1.38 }}>
                        {closingText}
                      </Text>
                    ) : null}
                  </View>

                  {/* 40 × 25 mm stamp & signature space + Yours faithfully + For <name> + signatory (above table) */}
                  <View style={{ marginBottom: mm(3.5), width: mm(90) }}>
                    <View
                      style={{
                        width: mm(40),
                        height: mm(25),
                        marginBottom: mm(1),
                        justifyContent: 'center',
                        alignItems: 'flex-start',
                        position: 'relative',
                      }}
                    >
                      {data.stampDataUrl ? (
                        // eslint-disable-next-line jsx-a11y/alt-text
                        <Image
                          src={data.stampDataUrl}
                          style={{
                            position: 'absolute',
                            left: 0,
                            top: 0,
                            width: mm(24),
                            height: mm(24),
                            objectFit: 'contain',
                            opacity: 0.85,
                          }}
                        />
                      ) : null}
                      {data.signatureDataUrl ? (
                        // eslint-disable-next-line jsx-a11y/alt-text
                        <Image
                          src={data.signatureDataUrl}
                          style={{
                            width: mm(38),
                            height: mm(16),
                            objectFit: 'contain',
                            marginTop: mm(4),
                          }}
                        />
                      ) : null}
                    </View>
                    <Text style={{ fontSize: 8.5, fontFamily: 'Inter', color: COLORS.slateDark }}>
                      Yours faithfully,
                    </Text>
                    <Text style={{ fontSize: 8.5, fontFamily: 'Inter', fontWeight: 700, color: COLORS.navy, marginTop: mm(0.4) }}>
                      For {issuerName}
                    </Text>
                    {sigName ? (
                      <Text style={{ fontSize: 8.5, fontFamily: 'Inter', fontWeight: 600, color: COLORS.navy, marginTop: mm(0.8) }}>
                        {sigName}
                      </Text>
                    ) : null}
                    {sigDesig ? (
                      <Text style={{ fontSize: 7.5, fontFamily: 'Inter', color: COLORS.slateMid }}>
                        {sigDesig}
                      </Text>
                    ) : null}
                  </View>
                </>
              ) : (
                /* Continuation page compact header */
                <View style={{ width: mm(CONTENT_W_MM), marginBottom: mm(3) }}>
                  <View
                    style={{
                      flexDirection: 'row',
                      justifyContent: 'space-between',
                      alignItems: 'baseline',
                      paddingBottom: mm(1.5),
                      borderBottomWidth: mm(0.5),
                      borderBottomColor: COLORS.amber,
                    }}
                  >
                    <Text style={{ fontSize: 8, fontFamily: 'NotoSansMono', fontWeight: 700, color: COLORS.navy }}>
                      Ref: {refLabel}
                      {cleanOptionalText(data.releaseToName) ? `  ·  Release to ${cleanOptionalText(data.releaseToName)}` : ''}
                    </Text>
                    <Text style={{ fontSize: 7.5, fontFamily: 'Inter', color: COLORS.slateMid }}>
                      {dateDisplay ? `${dateDisplay}  ·  ` : ''}Continued
                    </Text>
                  </View>
                </View>
              )}

              {/* Equipment Table (header repeats on every page) */}
              <EquipmentTable
                rows={pageRows}
                startIndex={startIndex}
                showLocation={data.showLocation}
              />

              {/* Total line directly under the table on the final page */}
              {isLast && (
                <View style={{ marginTop: mm(2.5) }}>
                  <Text style={{ fontSize: 8.5, fontFamily: 'Inter', fontWeight: 700, color: COLORS.navy }}>
                    Total: {totalSummary}
                  </Text>
                </View>
              )}
            </View>

            {/* Shared Footer with Page x of y */}
            <Footer header={data.header} widthMm={CONTENT_W_MM} />
          </Page>
        );
      })}
    </Document>
  );
}
