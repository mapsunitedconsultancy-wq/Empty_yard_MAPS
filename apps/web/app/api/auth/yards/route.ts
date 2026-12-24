import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export interface PublicEmptyYardOption {
  code: string;
  name: string;
  yard_code: string | null;
  port_label: string;
  city: string;
  state_code: string;
  state_name: string;
  selectable: boolean;
  status_label: string;
  sort_order: number;
}

/**
 * Read-only Empty Yard catalog for /register.
 * Backed strictly by public.empty_yard_catalog + public.depots.yard_code in Supabase.
 * Avoids granting anon SELECT on business tables while returning zero sensitive data.
 */
export async function GET() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !serviceRoleKey) {
    return NextResponse.json(
      {
        ok: false,
        error: 'Server configuration is incomplete (missing SUPABASE_SERVICE_ROLE_KEY).',
        yards: [],
      },
      { status: 503 }
    );
  }

  try {
    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    const { data, error } = await adminClient
      .from('empty_yard_catalog')
      .select(
        'code, name, port_label, city, state_code, state_name, selectable, status_label, sort_order, depot_id, depots:depot_id ( yard_code, name )'
      )
      .eq('active', true)
      .order('sort_order', { ascending: true });

    if (error) {
      return NextResponse.json(
        {
          ok: false,
          error:
            error.message ||
            'Could not load Empty Yard catalog. Ensure migration 20261224223000 has been applied in Supabase.',
          yards: [],
        },
        { status: 500 }
      );
    }

    const yards: PublicEmptyYardOption[] = (data ?? []).map((row) => {
      const depotRel = Array.isArray(row.depots) ? row.depots[0] : row.depots;
      const liveYardCode =
        depotRel && typeof depotRel === 'object' && 'yard_code' in depotRel
          ? ((depotRel as { yard_code?: string | null }).yard_code ?? null)
          : null;
      const liveDepotName =
        depotRel && typeof depotRel === 'object' && 'name' in depotRel
          ? ((depotRel as { name?: string | null }).name ?? null)
          : null;

      return {
        code: String(row.code),
        name: String(liveDepotName || row.name),
        yard_code: liveYardCode,
        port_label: String(row.port_label),
        city: String(row.city),
        state_code: String(row.state_code),
        state_name: String(row.state_name),
        selectable: Boolean(row.selectable && row.depot_id),
        status_label: String(row.status_label || (row.selectable ? 'Active' : 'Coming Soon')),
        sort_order: Number(row.sort_order ?? 100),
      };
    });

    return NextResponse.json({ ok: true, yards });
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Failed to load Empty Yards from Supabase.', yards: [] },
      { status: 500 }
    );
  }
}
