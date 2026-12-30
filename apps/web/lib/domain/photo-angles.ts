// Pure photo angle constants & alias matching shared between client UI, PDF engine, and ZIP bundles.
// Zero React, zero Node, zero Supabase.

export const FIXED_PHOTO_ANGLES: ReadonlyArray<{ code: string; label: string }> = [
  { code: 'FRONT', label: '1. Front (No. & CSC)' },
  { code: 'REAR', label: '2. Rear (Doors Closed)' },
  { code: 'LEFT', label: '3. Left Side' },
  { code: 'RIGHT', label: '4. Right Side' },
  { code: 'ROOF', label: '5. Roof' },
  { code: 'SEAL', label: '6. Door Seal (Close-up)' },
  { code: 'INTERIOR', label: '7. Doors Open (Interior)' },
  { code: 'FLOOR', label: '8. Floor / Underside' },
];

const PHOTO_SLOT_ALIASES: Record<string, string> = {
  FRONT: 'FRONT',
  FRONT_NO: 'FRONT',
  FRONT_CSC: 'FRONT',
  FRONT_BULKHEAD: 'FRONT',
  REAR: 'REAR',
  BACK: 'REAR',
  DOORS: 'REAR',
  REAR_DOORS: 'REAR',
  LEFT: 'LEFT',
  LEFT_SIDE: 'LEFT',
  RIGHT: 'RIGHT',
  RIGHT_SIDE: 'RIGHT',
  ROOF: 'ROOF',
  ROOF_TOP: 'ROOF',
  SEAL: 'SEAL',
  DOOR_CLOSED: 'SEAL',
  SEAL_AREA: 'SEAL',
  DOOR_SEAL: 'SEAL',
  INTERIOR: 'INTERIOR',
  INSIDE: 'INTERIOR',
  DOORS_OPEN: 'INTERIOR',
  FLOOR: 'FLOOR',
  CSC: 'FLOOR',
  FLOOR_CLOSEUP: 'FLOOR',
  UNDERSIDE: 'FLOOR',
};

export const MAX_EXTRA_PHOTOS = 10;

export function isExtraPhotoSlot(slotCode: string): boolean {
  const norm = slotCode.trim().toLowerCase();
  return norm.startsWith('extra_') || norm.startsWith('damage_extra');
}

export function getNextExtraPhotoSlot(
  existingSlots: Iterable<string>
): { code: string; label: string; index: number } | null {
  const used = new Set<string>();
  let extraCount = 0;
  for (const raw of existingSlots) {
    const clean = raw.trim().toLowerCase();
    if (isExtraPhotoSlot(clean)) {
      used.add(clean);
      extraCount += 1;
    }
  }
  if (extraCount >= MAX_EXTRA_PHOTOS) return null;
  for (let i = 1; i <= MAX_EXTRA_PHOTOS; i += 1) {
    const code = `extra_${i}`;
    if (!used.has(code)) {
      return { code, label: `Extra Photo #${i}`, index: i };
    }
  }
  return null;
}

export function normalizePhotoAngle(slotCode: string): string {
  const key = slotCode.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '_');
  return PHOTO_SLOT_ALIASES[key] ?? key;
}
