import React from 'react';
import { NextResponse, type NextRequest } from 'next/server';
import { CleaningCertDocument } from '@/lib/pdf/cleaning-cert';
import { loadCleaningCertPdfData } from '@/lib/pdf/data';
import { pdfResponse, requirePdfUser } from '@/lib/pdf/response';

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

  const data = await loadCleaningCertPdfData(id, auth.email, reprint);
  if (!data) {
    return NextResponse.json({ error: 'Cleaning job not found' }, { status: 404 });
  }

  return pdfResponse(
    React.createElement(CleaningCertDocument, { data }),
    `CleaningCert-${data.certificateNo}.pdf`
  );
}
