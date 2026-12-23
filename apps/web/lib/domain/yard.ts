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
