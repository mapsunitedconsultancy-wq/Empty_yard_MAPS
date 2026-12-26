import crypto from 'node:crypto';
import React from 'react';
import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { renderToBuffer, type DocumentProps } from '@react-pdf/renderer';
import { buildReleaseLetterFilename } from '@/lib/domain/release-letter';
import { loadReleaseLetterPdfData } from '@/lib/pdf/data';
import { ReleaseLetterDocument } from '@/lib/pdf/release-letter';
import { requirePdfUser } from '@/lib/pdf/response';
import { getSupabaseServerClient } from '@/lib/supabase/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function makeStorageClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (url && serviceKey) {
    return createClient(url, serviceKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }
  return null;
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requirePdfUser();
  if (auth instanceof NextResponse) return auth;

  const { id } = await context.params;
  const decoded = decodeURIComponent(id);
  const download = request.nextUrl.searchParams.get('download') === '1';
  const disposition = download ? 'attachment' : 'inline';

  try {
    const loaded = await loadReleaseLetterPdfData(decoded, auth.email);
    if (!loaded) {
      return NextResponse.json({ error: 'Release letter not found' }, { status: 404 });
    }

    const { data, depotId, pdfPath: existingPath } = loaded;
    const filename = buildReleaseLetterFilename(data.number, data.releaseToName);
    const supabase = await getSupabaseServerClient();

    // Drafts render live without storing or logging reprints
    if (data.status === 'draft' || !data.number) {
      const draftBuffer = await renderToBuffer(
        React.createElement(ReleaseLetterDocument, { data }) as React.ReactElement<DocumentProps>
      );
      return new NextResponse(new Uint8Array(draftBuffer), {
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `${disposition}; filename="${filename}"`,
          'Cache-Control': 'private, no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }

    const storagePath = existingPath ?? `${depotId}/release-letters/${data.number}.pdf`;
    const storageAdmin = makeStorageClient();
    const storageClient = storageAdmin ?? supabase;

    // 1. If already stored in private bucket `documents`, serve exact stored file and log reprint
    if (existingPath) {
      const { data: blob, error: dlErr } = await storageClient.storage
        .from('documents')
        .download(existingPath);

      if (!dlErr && blob) {
        const storedBytes = Buffer.from(await blob.arrayBuffer());
        // Log reprint through submit_command (no REPRINT watermark on external letter)
        try {
          await supabase.rpc('submit_command', {
            cmd: {
              id: crypto.randomUUID(),
              type: 'letter.record_pdf',
              schema_version: 1,
              depot_id: depotId,
              device_id: null,
              client_created_at: new Date().toISOString(),
              payload: { letter_id: data.id, pdf_path: existingPath, reprint: true },
            },
          });
        } catch {
          // Non-blocking audit log when caller lacks write permission
        }

        return new NextResponse(new Uint8Array(storedBytes), {
          status: 200,
          headers: {
            'Content-Type': 'application/pdf',
            'Content-Disposition': `${disposition}; filename="${filename}"`,
            'Cache-Control': 'private, no-store',
            'X-Content-Type-Options': 'nosniff',
          },
        });
      }
    }

    // 2. First render after issue: generate PDF, store in private `documents`, record pdf_path
    let pdfBuffer: Buffer;
    try {
      pdfBuffer = await renderToBuffer(
        React.createElement(ReleaseLetterDocument, { data }) as React.ReactElement<DocumentProps>
      );
    } catch {
      pdfBuffer = await renderToBuffer(
        React.createElement(ReleaseLetterDocument, {
          data: { ...data, stampDataUrl: null, signatureDataUrl: null },
        }) as React.ReactElement<DocumentProps>
      );
    }

    const sha256 = crypto.createHash('sha256').update(pdfBuffer).digest('hex');

    const { error: upErr } = await storageClient.storage
      .from('documents')
      .upload(storagePath, pdfBuffer, {
        contentType: 'application/pdf',
        upsert: true,
      });

    if (!upErr) {
      try {
        await supabase.rpc('submit_command', {
          cmd: {
            id: crypto.randomUUID(),
            type: 'letter.record_pdf',
            schema_version: 1,
            depot_id: depotId,
            device_id: null,
            client_created_at: new Date().toISOString(),
            payload: {
              letter_id: data.id,
              pdf_path: storagePath,
              sha256,
              reprint: false,
            },
          },
        });
      } catch {
        // Non-blocking metadata sync
      }
    }

    return new NextResponse(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `${disposition}; filename="${filename}"`,
        'Cache-Control': 'private, no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err) {
    console.error('[api/docs/release-letter] Failed to generate PDF:', err);
    return NextResponse.json(
      {
        error: 'Could not generate Release Letter PDF',
        detail: err instanceof Error ? err.message : String(err),
      },
      { status: 500 }
    );
  }
}
