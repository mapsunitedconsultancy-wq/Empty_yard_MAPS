import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';

const CheckEmailSchema = z.object({
  email: z.string().trim().email().max(254),
});

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Server-side duplicate email check for Step 1 registration.
 * Avoids exposing public/anon SELECT on profiles/users tables.
 */
export async function POST(request: NextRequest) {
  const rawBody: unknown = await request.json().catch(() => null);
  const parsed = CheckEmailSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: 'Enter a valid email address.' }, { status: 400 });
  }

  const email = parsed.data.email.toLowerCase();
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    // Gracefully skip duplicate pre-check if secret key isn't configured in dev.
    return NextResponse.json({ ok: true, exists: false, checked: false });
  }

  try {
    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data, error } = await adminClient.auth.admin.listUsers({
      page: 1,
      perPage: 1000,
    });
    if (error || !data?.users) {
      return NextResponse.json({ ok: true, exists: false, checked: false });
    }

    const match = data.users.find((u) => (u.email ?? '').toLowerCase() === email);
    // Only block already-confirmed accounts that also completed onboarding (have an active membership).
    if (!match || !match.email_confirmed_at) {
      return NextResponse.json({ ok: true, exists: false, checked: true });
    }

    const { data: mem } = await adminClient
      .from('memberships')
      .select('id')
      .eq('user_id', match.id)
      .eq('active', true)
      .limit(1);

    const onboarded = Boolean(mem && mem.length > 0);
    return NextResponse.json({
      ok: true,
      exists: onboarded,
      pending_onboarding: !onboarded,
      checked: true,
    });
  } catch {
    return NextResponse.json({ ok: true, exists: false, checked: false });
  }
}
