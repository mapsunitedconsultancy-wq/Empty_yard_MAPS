// Pure data-driven yard slot rules (NO hardcoded layout, works for 2-tier Version D & 5-tier Demo).

export interface ParsedSlotLocation {
  block: string;
  bay: number;
  row: number;
  tier?: number;
  slotCode: string;
  locationId: string;
}

export function formatSlotCode(block: string, bay: number, row: number): string {
  return `${block.toUpperCase()}-${String(bay).padStart(2, '0')}-${String(row).padStart(2, '0')}`;
}

export function formatLocationId(block: string, bay: number, row: number, tier: number): string {
  return `${formatSlotCode(block, bay, row)}-${tier}`;
}

export function parseLocationId(raw: string): ParsedSlotLocation | null {
  const match = raw
    .trim()
    .toUpperCase()
    .match(/^([A-Z]{1,3})-(\d{1,2})-(\d{1,2})(?:-(\d))?$/);
  if (!match) return null;
  const block = match[1];
  const bay = Number(match[2]);
  const row = Number(match[3]);
  const tier = match[4] !== undefined ? Number(match[4]) : undefined;
  if (!block || bay < 1 || row < 1) return null;
  if (tier !== undefined && (tier < 1 || tier > 5)) return null;
  const slotCode = formatSlotCode(block, bay, row);
  return {
    block,
    bay,
    row,
    tier,
    slotCode,
    locationId: tier !== undefined ? `${slotCode}-${tier}` : slotCode,
  };
}

export interface SlotPlacementState {
  slotCode: string;
  sizeFt: 20 | 40 | 45;
  maxTiers: number;
  blockedReason?: string | null;
  occupiedTiers: number[];
  reservedTiers?: number[];
}

export type SlotRuleRejection =
  | { ok: true }
  | { ok: false; code: 'SLOT_BLOCKED' | 'SLOT_TAKEN' | 'SLOT_HELD' | 'STACK_FULL' | 'FLOATING' | 'WRONG_SIZE'; message: string };

/** Client-side prediction of Postgres placement/reservation invariants. */
export function canPlaceAtSlotTier(
  slot: SlotPlacementState,
  tier: number,
  containerSizeFt: 20 | 40 | 45
): SlotRuleRejection {
  if (slot.blockedReason) {
    return { ok: false, code: 'SLOT_BLOCKED', message: `Slot ${slot.slotCode} is blocked: ${slot.blockedReason}` };
  }
  if (containerSizeFt !== slot.sizeFt && !(containerSizeFt === 45 && slot.sizeFt === 40)) {
    return { ok: false, code: 'WRONG_SIZE', message: `Slot ${slot.slotCode} is for ${slot.sizeFt} ft boxes` };
  }
  if (tier < 1 || tier > slot.maxTiers) {
    return { ok: false, code: 'STACK_FULL', message: `Slot ${slot.slotCode} allows max ${slot.maxTiers} tier(s)` };
  }
  if (slot.occupiedTiers.includes(tier)) {
    return { ok: false, code: 'SLOT_TAKEN', message: `${slot.slotCode}-${tier} is already occupied` };
  }
  if (slot.reservedTiers?.includes(tier)) {
    return { ok: false, code: 'SLOT_HELD', message: `${slot.slotCode}-${tier} is currently reserved` };
  }
  if (tier > 1 && !slot.occupiedTiers.includes(tier - 1)) {
    return { ok: false, code: 'FLOATING', message: `Cannot place at tier ${tier}: tier ${tier - 1} is empty` };
  }
  return { ok: true };
}

export function isBlockedByUpperTier(occupiedTiers: number[], targetTier: number): boolean {
  return occupiedTiers.some((t) => t > targetTier);
}

/** Suggests the lowest valid open (slotCode, tier) matching container size. */
export function suggestNextSlotTier(
  slots: SlotPlacementState[],
  containerSizeFt: 20 | 40 | 45
): { slotCode: string; tier: number } | null {
  const candidates: { slotCode: string; tier: number; occupancy: number }[] = [];
  for (const slot of slots) {
    if (slot.blockedReason) continue;
    if (containerSizeFt !== slot.sizeFt && !(containerSizeFt === 45 && slot.sizeFt === 40)) continue;
    const nextTier = slot.occupiedTiers.length === 0 ? 1 : Math.max(...slot.occupiedTiers) + 1;
    if (nextTier > slot.maxTiers) continue;
    if (slot.reservedTiers?.includes(nextTier)) continue;
    if (canPlaceAtSlotTier(slot, nextTier, containerSizeFt).ok) {
      candidates.push({
        slotCode: slot.slotCode,
        tier: nextTier,
        occupancy: slot.occupiedTiers.length,
      });
    }
  }
  candidates.sort((a, b) => a.occupancy - b.occupancy || a.slotCode.localeCompare(b.slotCode));
  const best = candidates[0];
  return best ? { slotCode: best.slotCode, tier: best.tier } : null;
}

export interface SmartSlotInput {
  slot_id: string;
  code: string;
  block_code: string;
  size_ft: number;
  block_purpose: string;
  bay_no: number;
  row_no: number;
  max_tiers: number;
  blocked_reason: string | null;
  tiers: Array<{
    tier: number;
    visit_id: string;
    grade: string | null;
    line: string | null;
  }>;
  reserved_tiers: Array<{
    tier: number;
    visit_id: string;
  }>;
}

export interface SmartSlotSuggestion {
  slotId: string;
  slotCode: string;
  blockCode: string;
  bay: number;
  row: number;
  tier: number;
  locationId: string;
  reason: string;
  score: number;
}

/**
 * Pure smart slot suggestion engine (AI Studio parity):
 * 1. Matches container size (45' fits 40' blocks) and excludes blocked/full/reserved slots.
 * 2. Prefers matching block_purpose (wash / repair / reefer / general).
 * 3. Prefers bays that already hold containers for the same shipping line.
 * 4. Prefers same grade below when stacking on Tier 2+, and back rows first on Tier 1.
 */
export function suggestBestSlots(
  slots: SmartSlotInput[],
  box: {
    sizeFt: 20 | 40 | 45;
    lineName?: string | null;
    grade?: string | null;
    sendTo?: 'stack' | 'wash' | 'estimate' | 'pti';
    visitId?: string | null;
  },
  preferredBlockCode?: string
): {
  primary: SmartSlotSuggestion | null;
  alternates: SmartSlotSuggestion[];
  preferredBlockCode: string | null;
} {
  const normLine = (box.lineName ?? '').trim().toUpperCase();
  const normGrade = (box.grade ?? '').trim().toUpperCase();

  // Compute dominant shipping line per (block_code, bay_no)
  const bayLines = new Map<string, Set<string>>();
  for (const s of slots) {
    const key = `${s.block_code}::${s.bay_no}`;
    let set = bayLines.get(key);
    if (!set) {
      set = new Set<string>();
      bayLines.set(key, set);
    }
    for (const t of s.tiers) {
      if (box.visitId && t.visit_id === box.visitId) continue;
      if (t.line) set.add(t.line.trim().toUpperCase());
    }
  }

  const purposeMatchScore = (purpose: string): number => {
    const p = purpose.toLowerCase();
    if (box.sendTo === 'estimate' && (p.includes('repair') || p.includes('damage') || p.includes('mnr'))) {
      return 400;
    }
    if (box.sendTo === 'wash' && p.includes('wash')) return 400;
    if (box.sendTo === 'pti' && p.includes('reefer')) return 400;
    if ((!box.sendTo || box.sendTo === 'stack') && (p.includes('general') || p.includes('stack') || p === '')) {
      return 200;
    }
    return 0;
  };

  const candidates: SmartSlotSuggestion[] = [];
  for (const s of slots) {
    if (preferredBlockCode && s.block_code !== preferredBlockCode) continue;
    if (s.blocked_reason) continue;
    if (box.sizeFt !== s.size_ft && !(box.sizeFt === 45 && s.size_ft === 40)) continue;

    const occupiedTiers = s.tiers
      .filter((t) => !box.visitId || t.visit_id !== box.visitId)
      .map((t) => t.tier);
    const reservedTiers = s.reserved_tiers
      .filter((r) => !box.visitId || r.visit_id !== box.visitId)
      .map((r) => r.tier);

    const nextTier = occupiedTiers.length === 0 ? 1 : Math.max(...occupiedTiers) + 1;
    const check = canPlaceAtSlotTier(
      {
        slotCode: s.code,
        sizeFt: s.size_ft as 20 | 40 | 45,
        maxTiers: s.max_tiers,
        blockedReason: s.blocked_reason,
        occupiedTiers,
        reservedTiers,
      },
      nextTier,
      box.sizeFt
    );
    if (!check.ok) continue;

    const bayKey = `${s.block_code}::${s.bay_no}`;
    const sameLineLane = Boolean(normLine && bayLines.get(bayKey)?.has(normLine));
    const belowTier = nextTier > 1 ? s.tiers.find((t) => t.tier === nextTier - 1) : undefined;
    const sameLineBelow = Boolean(
      normLine && belowTier?.line && belowTier.line.trim().toUpperCase() === normLine
    );
    const sameGradeBelow = Boolean(
      normGrade && belowTier?.grade && belowTier.grade.trim().toUpperCase() === normGrade
    );

    let score = purposeMatchScore(s.block_purpose);
    if (sameLineLane) score += 260;
    if (sameLineBelow) score += 180;
    if (sameGradeBelow) score += 90;
    // Prefer ground tier 1 first, back rows first, lower bay tie-breaker
    score += nextTier === 1 ? 120 : 60;
    score += s.row_no * 8;
    score -= s.bay_no * 5;

    const reasons: string[] = [`${s.size_ft}ft Block ${s.block_code}`];
    if (sameLineLane) reasons.push(`${box.lineName} lane`);
    if (nextTier === 1) {
      reasons.push(`T1 ground · back row R${String(s.row_no).padStart(2, '0')} first`);
    } else {
      reasons.push(`T${nextTier} stack${sameGradeBelow && normGrade ? ` (Grade ${normGrade})` : ''}`);
    }

    candidates.push({
      slotId: s.slot_id,
      slotCode: s.code,
      blockCode: s.block_code,
      bay: s.bay_no,
      row: s.row_no,
      tier: nextTier,
      locationId: `${s.code}-${nextTier}`,
      reason: reasons.join(' · '),
      score,
    });
  }

  candidates.sort((a, b) => b.score - a.score || a.slotCode.localeCompare(b.slotCode));
  const primary = candidates[0] ?? null;
  const alternates: SmartSlotSuggestion[] = [];
  for (const c of candidates.slice(1)) {
    if (alternates.length >= 2) break;
    if (c.slotCode !== primary?.slotCode) alternates.push(c);
  }
  return {
    primary,
    alternates,
    preferredBlockCode: primary?.blockCode ?? null,
  };
}
