import React from 'react';
import { NextResponse, type NextRequest } from 'next/server';
import { loadGateDocPdfData } from '@/lib/pdf/data';
import { EirDocument } from '@/lib/pdf/eir';
import { pdfResponse, requirePdfUser } from '@/lib/pdf/response';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ number: string }> }
) {
  const auth = await requirePdfUser();
  if (auth instanceof NextResponse) return auth;

  const { number } = await context.params;
  const decoded = decodeURIComponent(number);
  const reprint = request.nextUrl.searchParams.get('reprint') === '1';
  const download = request.nextUrl.searchParams.get('download') === '1';

  try {
    const data = await loadGateDocPdfData('eir', decoded, auth.email, reprint);
    if (!data) {
      return NextResponse.json({ error: 'EIR not found' }, { status: 404 });
    }

    return await pdfResponse(
      React.createElement(EirDocument, { data }),
      `EIR-${decoded}.pdf`,
      {
        download,
        fallbackDoc: () =>
          React.createElement(EirDocument, {
            data: {
              ...data,
              photos: data.photos.map((p) => ({ ...p, url: null })),
            },
          }),
      }
    );
  } catch (err) {
    console.error('[api/docs/eir] Failed to generate PDF:', err);
    return NextResponse.json(
      {
        error: 'Could not generate EIR PDF',
        detail: err instanceof Error ? err.message : String(err),
      },
      { status: 500 }
    );
  }
}
