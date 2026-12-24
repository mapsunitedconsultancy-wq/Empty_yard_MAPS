import React from 'react';
import { NextResponse, type NextRequest } from 'next/server';
import { ChargesStatementDocument } from '@/lib/pdf/charges-statement';
import { loadChargesStatementPdfData } from '@/lib/pdf/data';
import { pdfResponse, requirePdfUser } from '@/lib/pdf/response';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ visitId: string }> }
) {
  const auth = await requirePdfUser();
  if (auth instanceof NextResponse) return auth;

  const { visitId } = await context.params;
  const reprint = request.nextUrl.searchParams.get('reprint') === '1';
  const download = request.nextUrl.searchParams.get('download') === '1';

  const data = await loadChargesStatementPdfData(visitId, auth.email, reprint);
  if (!data) {
    return NextResponse.json({ error: 'Visit not found' }, { status: 404 });
  }

  return pdfResponse(
    React.createElement(ChargesStatementDocument, { data }),
    `ChargesStatement-${data.statementNo}.pdf`,
    { download }
  );
}
