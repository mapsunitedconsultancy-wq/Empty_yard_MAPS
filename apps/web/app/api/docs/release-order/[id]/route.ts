import React from 'react';
import { NextResponse, type NextRequest } from 'next/server';
import { loadReleaseOrderPdfData } from '@/lib/pdf/data';
import { pdfResponse, requirePdfUser } from '@/lib/pdf/response';
import { ReleaseOrderDocument } from '@/lib/pdf/release-order';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requirePdfUser();
  if (auth instanceof NextResponse) return auth;

  const { id } = await context.params;
  const reprint = request.nextUrl.searchParams.get('reprint') === '1';

  const data = await loadReleaseOrderPdfData(id, auth.email, reprint);
  if (!data) {
    return NextResponse.json({ error: 'Release Order not found' }, { status: 404 });
  }

  return pdfResponse(
    React.createElement(ReleaseOrderDocument, { data }),
    `RO-${data.number}.pdf`
  );
}
