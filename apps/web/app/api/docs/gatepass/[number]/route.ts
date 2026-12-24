import React from 'react';
import { NextResponse, type NextRequest } from 'next/server';
import { loadGateDocPdfData } from '@/lib/pdf/data';
import { GatePassDocument } from '@/lib/pdf/gate-pass';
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
  const sp = request.nextUrl.searchParams;
  const reprint = sp.get('reprint') === '1';
  const download = sp.get('download') === '1';

  try {
    const data = await loadGateDocPdfData('gatepass', decoded, auth.email, reprint);
    if (!data) {
      return NextResponse.json({ error: 'Gate Pass not found' }, { status: 404 });
    }

    const copiesParam = sp.get('copies');
    const copies =
      copiesParam === 'two_per_a4' || copiesParam === 'driver_only'
        ? copiesParam
        : data.header.gatePassCopies;

    return await pdfResponse(
      React.createElement(GatePassDocument, { data, copies }),
      `GatePass-${decoded}.pdf`,
      { download }
    );
  } catch (err) {
    console.error('[api/docs/gatepass] Failed to generate PDF:', err);
    return NextResponse.json(
      {
        error: 'Could not generate Gate Pass PDF',
        detail: err instanceof Error ? err.message : String(err),
      },
      { status: 500 }
    );
  }
}
