import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { formatIstDateTime } from '@/lib/domain/dates';
import { requirePdfUser } from '@/lib/pdf/response';
import {
  buildVisitBundleEntries,
  safeFileSegment,
  type ResolvedVisitSummary,
} from '@/lib/server/container-bundle';
import { buildZipBuffer, type ZipEntryInput } from '@/lib/server/zip';
import { getSupabaseServerClient } from '@/lib/supabase/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_VISITS_PER_DOWNLOAD = 15;

const BulkQuerySchema = z.object({
  depotId: z.string().uuid(),
  visitIds: z.array(z.string().uuid()).max(MAX_VISITS_PER_DOWNLOAD).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

/**
 * Immediate bulk ZIP download for multiple containers (3 PDF reports + all submitted photos per visit).
 * Scoped strictly via user cookie session (RLS) — ZERO service role key.
 * Capped at 15 visits per synchronous download to stay fast on serverless.
 */
export async function POST(request: NextRequest) {
  const auth = await requirePdfUser();
  if (auth instanceof NextResponse) return auth;

  const rawBody: unknown = await request.json().catch(() => null);
  const parsed = BulkQuerySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? 'Invalid bulk ZIP request.' },
      { status: 400 }
    );
  }

  try {
    const supabase = await getSupabaseServerClient();
    const { depotId, visitIds, from, to } = parsed.data;

    let query = supabase
      .from('container_visits')
      .select('id, depot_id, status, grade, in_at, out_at, container:containers(number, iso_code)')
      .eq('depot_id', depotId)
      .order('in_at', { ascending: false })
      .limit(MAX_VISITS_PER_DOWNLOAD);

    if (visitIds && visitIds.length > 0) {
      query = query.in('id', visitIds);
    } else {
      if (from) query = query.gte('in_at', `${from}T00:00:00+05:30`);
      if (to) query = query.lte('in_at', `${to}T23:59:59+05:30`);
    }

    const { data, error } = await query;
    if (error) {
      return NextResponse.json({ error: error.message || 'Could not load visits.' }, { status: 500 });
    }

    const visits: ResolvedVisitSummary[] = (data ?? []).map((row) => {
      const c = (Array.isArray(row.container) ? row.container[0] : row.container) as {
        number?: string;
        iso_code?: string | null;
      } | null;
      return {
        id: String(row.id),
        depot_id: String(row.depot_id),
        status: String(row.status ?? ''),
        grade: (row.grade as string | null) ?? null,
        in_at: (row.in_at as string | null) ?? null,
        out_at: (row.out_at as string | null) ?? null,
        containerNo: c?.number ?? String(row.id).slice(0, 8).toUpperCase(),
        isoCode: c?.iso_code ?? null,
      };
    });

    if (visits.length === 0) {
      return NextResponse.json(
        { error: 'No matching container visits found for the selected range.' },
        { status: 404 }
      );
    }

    const allEntries: ZipEntryInput[] = [];
    const manifests = [];

    // Process 3 visits concurrently to keep peak memory reasonable on serverless
    for (let i = 0; i < visits.length; i += 3) {
      const batch = visits.slice(i, i + 3);
      const built = await Promise.all(
        batch.map((v) =>
          buildVisitBundleEntries(
            v,
            auth.email,
            `${safeFileSegment(v.containerNo)}_${v.id.slice(0, 6)}`
          )
        )
      );
      for (const item of built) {
        allEntries.push(...item.entries);
        manifests.push(item.manifest);
      }
    }

    allEntries.push({
      name: 'bulk_manifest.json',
      data: Buffer.from(
        JSON.stringify(
          {
            generated_at_ist: formatIstDateTime(new Date().toISOString()),
            generated_by: auth.email,
            visits_count: manifests.length,
            total_photos: manifests.reduce((sum, m) => sum + m.photos_count, 0),
            visits: manifests,
          },
          null,
          2
        ),
        'utf8'
      ),
      date: new Date(),
    });

    const zipBuffer = buildZipBuffer(allEntries);
    const label = from || to ? `${from ?? 'all'}_to_${to ?? 'now'}` : `${visits.length}_containers`;
    const filename = `MAPS_ECY_Bundle_${safeFileSegment(label)}.zip`;

    return new NextResponse(new Uint8Array(zipBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Content-Length': String(zipBuffer.byteLength),
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    console.error('[api/docs/bulk-bundle] Failed to build bulk ZIP:', err);
    return NextResponse.json(
      {
        error: 'Could not build bulk ZIP bundle.',
        detail: err instanceof Error ? err.message : String(err),
      },
      { status: 500 }
    );
  }
}
