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
  filename: string
): Promise<NextResponse> {
  const safeName = filename.replace(/[^A-Za-z0-9._-]/g, '_');
  const buffer = await renderToBuffer(doc as React.ReactElement<DocumentProps>);
  return new NextResponse(new Uint8Array(buffer), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="${safeName}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
