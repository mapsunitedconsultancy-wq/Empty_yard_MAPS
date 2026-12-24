import type React from 'react';
import { NextResponse } from 'next/server';
import { renderToBuffer, type DocumentProps } from '@react-pdf/renderer';
import { getSupabaseServerClient } from '@/lib/supabase/server';

export async function requirePdfUser(): Promise<{ email: string } | NextResponse> {
  const supabase = await getSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user) {
    return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  }
  return { email: data.user.email ?? data.user.id.slice(0, 8) };
}

export async function pdfResponse(
  doc: React.ReactElement<unknown>,
  filename: string,
  opts?: { fallbackDoc?: () => React.ReactElement<unknown>; download?: boolean }
): Promise<NextResponse> {
  const safeName = filename.replace(/[^A-Za-z0-9._-]/g, '_');
  const disposition = opts?.download ? 'attachment' : 'inline';
  let buffer: Buffer;
  try {
    buffer = await renderToBuffer(doc as React.ReactElement<DocumentProps>);
  } catch (err) {
    if (opts?.fallbackDoc) {
      console.error('[pdfResponse] Primary render failed, retrying fallback:', err);
      try {
        buffer = await renderToBuffer(opts.fallbackDoc() as React.ReactElement<DocumentProps>);
      } catch (fallbackErr) {
        console.error('[pdfResponse] Fallback PDF render failed:', fallbackErr);
        return NextResponse.json(
          {
            error: 'PDF rendering failed',
            detail: fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr),
          },
          { status: 500 }
        );
      }
    } else {
      console.error('[pdfResponse] PDF render failed:', err);
      return NextResponse.json(
        {
          error: 'PDF rendering failed',
          detail: err instanceof Error ? err.message : String(err),
        },
        { status: 500 }
      );
    }
  }
  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `${disposition}; filename="${safeName}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
