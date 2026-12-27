'use client';

import { useState } from 'react';
import { formatContainerNo } from '@/lib/domain/iso6346';
import {
  cleanOptionalText,
  formatIstDdMmYyyy,
  paginateReleaseLetterLines,
  summarizeContainerTypeCounts,
} from '@/lib/domain/release-letter';

export interface PreviewLineItem {
  containerNo: string;
  typeCode: string;
  slotCode: string | null;
  depotName: string;
}

export interface ReleaseLetterPreviewData {
  number: string | null;
  status: 'draft' | 'issued' | 'partly_out' | 'completed' | 'cancelled';
  letterheadKind: 'company' | 'line';
  companyName: string;
  depotName: string;
  depotCode: string;
  companyAddress: string;
  companyPhone: string | null;
  companyEmail: string | null;
  companyGstin: string | null;
  lineName?: string | null;
  lineShortName?: string | null;
  lineAddress?: string | null;
  linePhone?: string | null;
  lineEmail?: string | null;
  lineGstin?: string | null;
  printRefLine: boolean;
  toName: string;
  toAddress: string;
  releaseToName: string;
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
  lines: PreviewLineItem[];
  generatedBy?: string;
}

function formatEquipNo(raw: string): string {
  const clean = cleanOptionalText(raw);
  if (!clean) return '';
  const f = formatContainerNo(clean);
  const parts = f.split(' ');
  return parts.length === 3 ? `${parts[0]} ${parts[1]}-${parts[2]}` : f;
}

export function ReleaseLetterDocumentPreview({
  data,
  compact = false,
}: {
  data: ReleaseLetterPreviewData;
  compact?: boolean;
}) {
  const pages = paginateReleaseLetterLines(data.lines, 18, 30);
  const [activePage, setActivePage] = useState(0);
  const safePageIdx = Math.min(activePage, pages.length - 1);

  const isLine = data.letterheadKind === 'line' && Boolean(cleanOptionalText(data.lineName));
  const issuerName = isLine
    ? cleanOptionalText(data.lineName)
    : cleanOptionalText(data.depotName) || cleanOptionalText(data.companyName);
  const badgeText = isLine
    ? (cleanOptionalText(data.lineShortName) || issuerName).slice(0, 4).toUpperCase()
    : (cleanOptionalText(data.depotCode).split('-')[0] || 'MAPS').slice(0, 4).toUpperCase();
  const addressText = isLine
    ? cleanOptionalText(data.lineAddress)
    : cleanOptionalText(data.companyAddress);

  const metaBits = isLine
    ? [
        cleanOptionalText(data.linePhone) ? `Ph: ${cleanOptionalText(data.linePhone)}` : '',
        cleanOptionalText(data.lineEmail),
        cleanOptionalText(data.lineGstin) ? `GSTIN: ${cleanOptionalText(data.lineGstin)}` : '',
      ].filter(Boolean)
    : [
        cleanOptionalText(data.companyPhone) ? `Ph: ${cleanOptionalText(data.companyPhone)}` : '',
        cleanOptionalText(data.companyEmail),
        cleanOptionalText(data.companyGstin) ? `GSTIN: ${cleanOptionalText(data.companyGstin)}` : '',
      ].filter(Boolean);

  const pageRows = pages[safePageIdx] ?? [];
  const startIndex = safePageIdx === 0 ? 0 : 18 + (safePageIdx - 1) * 30;
  const isFirst = safePageIdx === 0;
  const isLast = safePageIdx === pages.length - 1;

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
  const bodyParas = cleanOptionalText(data.body)
    .split(/\r?\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  const closingText = cleanOptionalText(data.closing);
  const sigName = cleanOptionalText(data.signatoryName);
  const sigDesig = cleanOptionalText(data.signatoryDesignation);
  const totalSummary = summarizeContainerTypeCounts(data.lines.map((l) => l.typeCode));

  return (
    <div className="space-y-2.5">
      {pages.length > 1 && (
        <div className="flex items-center justify-between rounded-lg border border-[#E2DBD0] bg-[#F9F7F3] px-3 py-1.5 text-xs dark:border-slate-700 dark:bg-slate-800">
          <span className="text-slate-600 dark:text-slate-300">
            A4 preview · {pages.length} pages ({data.lines.length} boxes)
          </span>
          <div className="flex gap-1">
            {pages.map((_, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => setActivePage(idx)}
                className={`rounded px-2 py-0.5 font-mono-code text-[11px] font-semibold ${
                  safePageIdx === idx
                    ? 'bg-[#0A1628] text-white'
                    : 'bg-white text-slate-600 hover:bg-slate-100 dark:bg-slate-900 dark:text-slate-300'
                }`}
              >
                P{idx + 1}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* A4 Portrait Sheet (210 × 297 mm proportions, 20mm side / 15mm top-bottom padding) */}
      <div
        className={`mx-auto flex flex-col justify-between rounded-sm border border-slate-300 bg-white text-[#1E293B] shadow-md ${
          compact ? 'max-w-[540px]' : 'max-w-[680px]'
        }`}
        style={{
          aspectRatio: '210 / 297',
          padding: '5.05% 9.52%',
          fontSize: compact ? '9.5px' : '11px',
          lineHeight: 1.38,
        }}
      >
        <div>
          {isFirst ? (
            <>
              {/* Light letterhead */}
              <div className="flex items-center justify-between gap-3 pb-2.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <div
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded font-display text-[10px] font-bold text-white ${
                      isLine ? 'bg-slate-800' : 'bg-[#0A1628]'
                    }`}
                  >
                    {badgeText}
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-[1.15em] font-bold text-[#0A1628]">
                      {issuerName || 'Company Letterhead'}
                    </div>
                    <div className="text-[0.78em] text-slate-500">
                      {isLine
                        ? 'Shipping Line / Equipment Owner'
                        : cleanOptionalText(data.companyName) &&
                            cleanOptionalText(data.companyName).toLowerCase() !== issuerName.toLowerCase()
                          ? cleanOptionalText(data.companyName)
                          : 'Empty Container Yard'}
                    </div>
                  </div>
                </div>
                <div className="max-w-[48%] text-right text-[0.76em] text-slate-600">
                  {addressText && <div>{addressText}</div>}
                  {metaBits.length > 0 && (
                    <div className="font-mono-code mt-0.5 text-[0.9em]">{metaBits.join(' · ')}</div>
                  )}
                </div>
              </div>
              <div className="mb-3 h-[2px] w-full bg-[#E88B2A]" />

              {data.status === 'draft' && (
                <div className="mb-2 inline-block rounded-xs border border-[#E88B2A] bg-amber-50 px-2 py-0.5 text-[0.72em] font-bold text-[#0A1628]">
                  DRAFT — NOT VALID FOR GATE OUT
                </div>
              )}

              {data.printRefLine && (
                <div className="font-mono-code mb-2 text-[0.9em] font-bold text-[#0A1628]">
                  Ref: {refLabel}
                </div>
              )}

              {/* To (left) & Date (right) on one baseline */}
              <div className="mb-3 flex items-start justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-[#0A1628]">To,</div>
                  {toName && <div className="mt-0.5 font-bold text-[#0A1628]">{toName}</div>}
                  {toAddrLines.map((ln, idx) => (
                    <div key={idx} className="text-[0.88em] text-slate-600">
                      {ln}
                    </div>
                  ))}
                </div>
                <div className="shrink-0 text-right">
                  {dateDisplay && (
                    <div className="font-semibold text-[#0A1628]">
                      Date: <span className="font-mono-code">{dateDisplay}</span>
                    </div>
                  )}
                  {validTillDisplay && (
                    <div className="mt-0.5 text-[0.82em] text-slate-500">
                      Valid till: <span className="font-mono-code">{validTillDisplay}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Subject */}
              <div className="mb-2.5 text-[1.02em] font-bold text-[#0A1628]">
                Subject: {subjectText}
              </div>

              {/* Body */}
              <div className="mb-2.5 space-y-1.5 text-[0.92em] text-slate-800">
                <div>Dear Sir/Madam,</div>
                {bodyParas.map((p, idx) => (
                  <p key={idx}>{p}</p>
                ))}
                {validTillDisplay && (
                  <p className="text-[0.9em] text-slate-600">
                    This authorization is valid till {validTillDisplay}.
                  </p>
                )}
                {closingText && <p>{closingText}</p>}
              </div>

              {/* 40 × 25 mm Stamp & Signature space + Yours faithfully + For <name> + signatory */}
              <div className="mb-3.5 w-[200px]">
                <div className="relative mb-1 flex h-[56px] w-[120px] items-center">
                  {!isLine && data.stampDataUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={data.stampDataUrl}
                      alt="Company stamp"
                      className="h-14 w-14 object-contain opacity-85"
                    />
                  ) : null}
                  {!isLine && data.signatureDataUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={data.signatureDataUrl}
                      alt="Signature"
                      className="h-10 max-w-[100px] object-contain"
                    />
                  ) : null}
                </div>
                <div className="text-[0.88em]">Yours faithfully,</div>
                <div className="mt-0.5 text-[0.9em] font-bold text-[#0A1628]">
                  For {issuerName || 'Company'}
                </div>
                {sigName && (
                  <div className="mt-0.5 text-[0.88em] font-semibold text-[#0A1628]">{sigName}</div>
                )}
                {sigDesig && <div className="text-[0.78em] text-slate-500">{sigDesig}</div>}
              </div>
            </>
          ) : (
            <div className="mb-3 flex items-baseline justify-between border-b-2 border-[#E88B2A] pb-1.5 text-[0.88em]">
              <span className="font-mono-code font-bold text-[#0A1628]">
                Ref: {refLabel}
                {cleanOptionalText(data.releaseToName)
                  ? ` · Release to ${cleanOptionalText(data.releaseToName)}`
                  : ''}
              </span>
              <span className="text-slate-500">
                {dateDisplay ? `${dateDisplay} · ` : ''}Continued
              </span>
            </div>
          )}

          {/* Bordered Equipment Table */}
          <table className="w-full border-collapse border border-slate-500 text-[0.85em]">
            <thead>
              <tr className="bg-slate-100 text-[#0A1628]">
                <th className="w-[27%] border border-slate-500 px-1.5 py-1 text-left font-bold">
                  Equipment No.
                </th>
                <th className="w-[13%] border border-slate-500 px-1.5 py-1 text-center font-bold">
                  Type
                </th>
                <th className="w-[12%] border border-slate-500 px-1.5 py-1 text-center font-bold">
                  Status
                </th>
                {data.showLocation && (
                  <th className="w-[16%] border border-slate-500 px-1.5 py-1 text-center font-bold">
                    Location
                  </th>
                )}
                <th className="border border-slate-500 px-1.5 py-1 text-left font-bold">
                  Current Terminal/Depot Name
                </th>
              </tr>
            </thead>
            <tbody>
              {pageRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={data.showLocation ? 5 : 4}
                    className="border border-slate-500 px-2 py-2 text-center italic text-slate-400"
                  >
                    No containers selected yet
                  </td>
                </tr>
              ) : (
                pageRows.map((row, idx) => (
                  <tr key={`${row.containerNo}-${startIndex + idx}`}>
                    <td className="font-mono-code whitespace-nowrap border border-slate-500 px-1.5 py-1 font-bold text-[#0A1628]">
                      {formatEquipNo(row.containerNo)}
                    </td>
                    <td className="font-mono-code border border-slate-500 px-1.5 py-1 text-center">
                      {cleanOptionalText(row.typeCode)}
                    </td>
                    <td className="border border-slate-500 px-1.5 py-1 text-center font-semibold text-[#0A1628]">
                      MTY
                    </td>
                    {data.showLocation && (
                      <td className="font-mono-code whitespace-nowrap border border-slate-500 px-1.5 py-1 text-center text-[0.9em]">
                        {cleanOptionalText(row.slotCode)}
                      </td>
                    )}
                    <td className="border border-slate-500 px-1.5 py-1">
                      {cleanOptionalText(row.depotName)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>

          {isLast && (
            <div className="mt-2.5 text-[0.9em] font-bold text-[#0A1628]">
              Total: {totalSummary}
            </div>
          )}
        </div>

        {/* Shared footer */}
        <div className="mt-4 flex items-center justify-between border-t border-slate-300 pt-1.5 text-[0.68em] text-slate-500">
          <span>
            Generated by MAPS Empty Yard Pro · {cleanOptionalText(data.generatedBy) || 'Operator'}
          </span>
          <span className="font-mono-code font-semibold text-slate-700">
            Page {safePageIdx + 1} of {pages.length}
          </span>
        </div>
      </div>
    </div>
  );
}
