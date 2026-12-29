// Pure helpers for persisting & reading Surveyor Gate-Out check/slot details
// across both `public.surveys.gate_out_meta` (primary JSONB column) and
// `public.surveys.remarks` (backward-compatible readable fallback before migration).
// Zero React, zero Supabase.

export interface GateOutSurveyMeta {
  release_order_line_id?: string | null;
  release_order_no?: string | null;
  truck_no?: string | null;
  driver_name?: string | null;
  driver_mobile?: string | null;
  seal_no?: string | null;
  appointment_slot?: string | null;
}

export interface ParsedGateOutSurveyDetails {
  meta: GateOutSurveyMeta;
  notes: string;
}

const META_PREFIX = '[GATE-OUT] ';

function cleanVal(v: string | null | undefined): string | null {
  const s = (v ?? '').trim();
  if (!s || s === '—') return null;
  return s;
}

/**
 * Encodes structured Gate-Out check & slot details into a single readable line
 * at the top of `surveys.remarks` (followed by optional operator notes).
 * Keeps notes legible in PDFs/tables while guaranteeing zero data loss even if
 * `surveys.gate_out_meta` has not been migrated yet.
 */
export function encodeGateOutRemarks(
  userRemarks: string | null | undefined,
  meta: GateOutSurveyMeta
): string {
  const parts: string[] = [];
  if (cleanVal(meta.release_order_no)) parts.push(`RO: ${cleanVal(meta.release_order_no)}`);
  if (cleanVal(meta.release_order_line_id)) parts.push(`ROLine: ${cleanVal(meta.release_order_line_id)}`);
  if (cleanVal(meta.truck_no)) parts.push(`Truck: ${cleanVal(meta.truck_no)}`);
  if (cleanVal(meta.driver_name)) parts.push(`Driver: ${cleanVal(meta.driver_name)}`);
  if (cleanVal(meta.driver_mobile)) parts.push(`Mobile: ${cleanVal(meta.driver_mobile)}`);
  if (cleanVal(meta.seal_no)) parts.push(`Seal: ${cleanVal(meta.seal_no)}`);
  if (cleanVal(meta.appointment_slot)) parts.push(`Window: ${cleanVal(meta.appointment_slot)}`);

  const notes = (userRemarks ?? '').trim();
  if (parts.length === 0) return notes;
  const header = `${META_PREFIX}${parts.join(' | ')}`;
  return notes ? `${header}\n${notes}` : header;
}

/**
 * Reads structured Gate-Out survey details, preferring `surveys.gate_out_meta`
 * and seamlessly falling back to the readable `[GATE-OUT] ...` line in `remarks`
 * and `surveys.seal_no`.
 */
export function parseGateOutSurveyDetails(
  rawMeta: unknown,
  rawRemarks: string | null | undefined,
  rawSealNo?: string | null
): ParsedGateOutSurveyDetails {
  const jsonMeta =
    rawMeta && typeof rawMeta === 'object' && !Array.isArray(rawMeta)
      ? (rawMeta as GateOutSurveyMeta)
      : {};

  const remarksText = String(rawRemarks ?? '');
  const lines = remarksText.split(/\r?\n/);
  const parsedFromRemarks: GateOutSurveyMeta = {};
  const noteLines: string[] = [];

  for (const line of lines) {
    if (line.startsWith(META_PREFIX)) {
      const body = line.slice(META_PREFIX.length);
      for (const chunk of body.split(' | ')) {
        const idx = chunk.indexOf(':');
        if (idx <= 0) continue;
        const key = chunk.slice(0, idx).trim().toLowerCase();
        const val = cleanVal(chunk.slice(idx + 1));
        if (!val) continue;
        if (key === 'ro') parsedFromRemarks.release_order_no = val;
        else if (key === 'roline') parsedFromRemarks.release_order_line_id = val;
        else if (key === 'truck') parsedFromRemarks.truck_no = val;
        else if (key === 'driver') parsedFromRemarks.driver_name = val;
        else if (key === 'mobile') parsedFromRemarks.driver_mobile = val;
        else if (key === 'seal') parsedFromRemarks.seal_no = val;
        else if (key === 'window' || key === 'slot') parsedFromRemarks.appointment_slot = val;
      }
    } else if (line.trim()) {
      noteLines.push(line);
    }
  }

  const meta: GateOutSurveyMeta = {
    release_order_line_id:
      cleanVal(jsonMeta.release_order_line_id) ?? parsedFromRemarks.release_order_line_id ?? null,
    release_order_no:
      cleanVal(jsonMeta.release_order_no) ?? parsedFromRemarks.release_order_no ?? null,
    truck_no: cleanVal(jsonMeta.truck_no) ?? parsedFromRemarks.truck_no ?? null,
    driver_name: cleanVal(jsonMeta.driver_name) ?? parsedFromRemarks.driver_name ?? null,
    driver_mobile: cleanVal(jsonMeta.driver_mobile) ?? parsedFromRemarks.driver_mobile ?? null,
    seal_no: cleanVal(jsonMeta.seal_no) ?? cleanVal(rawSealNo) ?? parsedFromRemarks.seal_no ?? null,
    appointment_slot:
      cleanVal(jsonMeta.appointment_slot) ?? parsedFromRemarks.appointment_slot ?? null,
  };

  return {
    meta,
    notes: noteLines.join('\n').trim(),
  };
}
