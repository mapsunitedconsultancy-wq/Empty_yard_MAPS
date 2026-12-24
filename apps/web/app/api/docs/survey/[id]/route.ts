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
  const download = request.nextUrl.searchParams.get('download') === '1';

  try {
    const data = await loadGateDocPdfData('survey', decodeURIComponent(id), auth.email, reprint);
    if (!data) {
      return NextResponse.json(
        {
          error:
            'Survey report not found yet. If just submitted from phone, check the top sync pill and retry.',
        },
        { status: 404 }
      );
    }

    return await pdfResponse(
      React.createElement(SurveyReportDocument, { data }),
      `Survey-${data.surveyNumber ?? id}.pdf`,
      {
        download,
        fallbackDoc: () =>
          React.createElement(SurveyReportDocument, {
            data: {
              ...data,
              photos: data.photos.map((p) => ({ ...p, url: null })),
            },
          }),
      }
    );
  } catch (err) {
    console.error('[api/docs/survey] Failed to generate PDF:', err);
    return NextResponse.json(
      {
        error: 'Could not generate Survey Report PDF',
        detail: err instanceof Error ? err.message : String(err),
      },
      { status: 500 }
    );
  }
}
