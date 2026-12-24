import { NextResponse, type NextRequest } from 'next/server';
import { requirePdfUser } from '@/lib/pdf/response';
import {
  buildVisitBundleEntries,
  resolveVisitByIdOrContainer,
  safeFileSegment,
} from '@/lib/server/container-bundle';
import { buildZipBuffer } from '@/lib/server/zip';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Downloads a single ZIP containing a container visit's 3 reports
 * (Survey Report PDF, Gate Pass PDF, EIR PDF) and all submitted photos (up to 8+ angles).
 * Accepts either a visit UUID or a container number (resolves latest visit).
 * Uses user cookie session (RLS enforced) — ZERO service role key.
 */
export async function GET(
  _request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requirePdfUser();
  if (auth instanceof NextResponse) return auth;

  const { id } = await context.params;
  const decoded = decodeURIComponent(id).trim();
  if (!decoded) {
    return NextResponse.json({ error: 'Container number or visit ID is required.' }, { status: 400 });
  }

  try {
    const visit = await resolveVisitByIdOrContainer(decoded);
    if (!visit) {
      return NextResponse.json(
        { error: 'Container visit not found or you do not have access to this depot.' },
        { status: 404 }
      );
    }

    const { entries } = await buildVisitBundleEntries(visit, auth.email);
    const zipBuffer = buildZipBuffer(entries);
    const zipFilename = `${safeFileSegment(visit.containerNo)}_reports_and_photos.zip`;

    return new NextResponse(new Uint8Array(zipBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${zipFilename}"`,
        'Content-Length': String(zipBuffer.byteLength),
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    console.error('[api/docs/container-bundle] Failed to build ZIP:', err);
    return NextResponse.json(
      {
        error: 'Could not build container ZIP bundle.',
        detail: err instanceof Error ? err.message : String(err),
      },
      { status: 500 }
    );
  }
}
