import React from 'react';
import { NextResponse, type NextRequest } from 'next/server';
import { loadGateDocPdfData } from '@/lib/pdf/data';
import { pdfResponse, requirePdfUser } from '@/lib/pdf/response';
import { SurveyReportDocument } from '@/lib/pdf/survey';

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

  const data = await loadGateDocPdfData('survey', decodeURIComponent(id), auth.email, reprint);
  if (!data) {
    return NextResponse.json({ error: 'Survey report not found' }, { status: 404 });
  }

  return pdfResponse(
    React.createElement(SurveyReportDocument, { data }),
    `Survey-${data.surveyNumber ?? id}.pdf`
  );
}
