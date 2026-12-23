import { NextResponse, type NextRequest } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { formatDisplayLoginId, normalizeLoginIdToEmail } from '@/lib/domain/auth';
import { getSupabaseServerClient } from '@/lib/supabase/server';

const CreateUserSchema = z.object({
  depotId: z.string().uuid(),
  fullName: z.string().trim().min(2).max(100),
  loginId: z.string().trim().min(3).max(120),
  password: z.string().min(6).max(128),
  role: z.string().trim().min(2).max(60),
  pin: z
    .string()
    .trim()
    .optional()
    .refine((v) => !v || /^\d{6}$/.test(v), 'Passkey must be exactly 6 digits'),
  phone: z.string().trim().max(30).optional(),
  partyId: z.string().uuid().nullable().optional(),
});

const ALLOWED_CREATOR_ROLES = new Set(['super_admin', 'depot_manager', 'gate_supervisor']);

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  const rawBody: unknown = await request.json().catch(() => null);
  const parsed = CreateUserSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid request details.' },
      { status: 400 }
    );
  }

  const input = parsed.data;
  const email = normalizeLoginIdToEmail(input.loginId);
  if (!email) {
    return NextResponse.json(
      { ok: false, error: 'Enter a valid User ID (letters/numbers) or email address.' },
      { status: 400 }
    );
  }

  const supabase = await getSupabaseServerClient();
  const { data: callerRes, error: callerErr } = await supabase.auth.getUser();
  if (callerErr || !callerRes.user) {
    return NextResponse.json({ ok: false, error: 'Sign in required.' }, { status: 401 });
  }

  // Verify caller has manager/admin role on this depot.
  const { data: callerMems, error: memErr } = await supabase
    .from('memberships')
    .select('role')
    .eq('user_id', callerRes.user.id)
    .eq('depot_id', input.depotId)
    .eq('active', true);

  if (
    memErr ||
    !(callerMems ?? []).some((m) => ALLOWED_CREATOR_ROLES.has(String((m as { role?: string }).role)))
  ) {
    return NextResponse.json(
      { ok: false, error: 'Only a Depot Manager, Gate Supervisor, or Super Admin can create staff accounts.' },
      { status: 403 }
    );
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!supabaseUrl || !serviceRoleKey) {
    return NextResponse.json(
      {
        ok: false,
        error:
          'Server secret key (SUPABASE_SERVICE_ROLE_KEY) is not configured in apps/web/.env.local. Add it from Supabase Dashboard → Project Settings → API and restart the server.',
      },
      { status: 503 }
    );
  }

  // Service role key is strictly scoped to Supabase Auth user creation —
  // all business writes (profile, membership, 6-digit passkey) go through submit_command.
  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const { data: created, error: createErr } = await adminClient.auth.admin.createUser({
    email,
    password: input.password,
    email_confirm: true,
    user_metadata: { full_name: input.fullName },
  });

  if (createErr || !created.user) {
    return NextResponse.json(
      { ok: false, error: createErr?.message ?? 'Could not create login account.' },
      { status: 400 }
    );
  }

  const newUserId = created.user.id;
  const nowIso = new Date().toISOString();

  // Step A: assign profile + depot role through submit_command as authenticated manager.
  const { data: inviteRes, error: inviteRpcErr } = await supabase.rpc('submit_command', {
    cmd: {
      id: crypto.randomUUID(),
      type: 'admin.invite_user',
      schema_version: 1,
      depot_id: input.depotId,
      device_id: null,
      client_created_at: nowIso,
      payload: {
        user_id: newUserId,
        full_name: input.fullName,
        phone: input.phone || null,
        role: input.role,
        party_id: input.partyId || null,
      },
    },
  });

  const inviteResult = inviteRes as { status?: string; message?: string } | null;
  if (inviteRpcErr || inviteResult?.status !== 'applied') {
    await adminClient.auth.admin.deleteUser(newUserId).catch(() => {});
    return NextResponse.json(
      {
        ok: false,
        error: inviteResult?.message ?? inviteRpcErr?.message ?? 'Failed to assign depot role.',
      },
      { status: 400 }
    );
  }

  // Step B: set optional 6-digit passkey through submit_command (bcrypt-hashed in Postgres).
  let pinSet = false;
  let pinWarning: string | undefined;
  if (input.pin) {
    const { data: pinRes, error: pinRpcErr } = await supabase.rpc('submit_command', {
      cmd: {
        id: crypto.randomUUID(),
        type: 'admin.set_pin',
        schema_version: 1,
        depot_id: input.depotId,
        device_id: null,
        client_created_at: nowIso,
        payload: {
          user_id: newUserId,
          pin: input.pin,
        },
      },
    });
    const pinResult = pinRes as { status?: string; message?: string } | null;
    if (!pinRpcErr && pinResult?.status === 'applied') {
      pinSet = true;
    } else {
      pinWarning =
        pinResult?.message ?? pinRpcErr?.message ?? 'Account created, but 6-digit passkey could not be saved.';
    }
  }

  return NextResponse.json({
    ok: true,
    user_id: newUserId,
    login_id: formatDisplayLoginId(email),
    email,
    role: input.role,
    pin_set: pinSet,
    pin_warning: pinWarning,
  });
}
