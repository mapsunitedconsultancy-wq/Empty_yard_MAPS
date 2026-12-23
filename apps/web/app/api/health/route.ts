import { NextResponse } from 'next/server';

export const runtime = 'edge';
export const dynamic = 'force-dynamic';

export async function GET() {
  const configured = Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY &&
      !process.env.NEXT_PUBLIC_SUPABASE_URL.includes('YOUR-PROJECT-REF')
  );

  return NextResponse.json(
    {
      ok: true,
      supabase_configured: configured,
      server_time: new Date().toISOString(),
    },
    { status: 200, headers: { 'cache-control': 'no-store' } }
  );
}
