import { describe, expect, it } from 'vitest';
import {
  FIXED_PHOTO_ANGLES,
  getNextExtraPhotoSlot,
  isExtraPhotoSlot,
  MAX_EXTRA_PHOTOS,
} from './photo-angles';

describe('extra photo slot helpers (max 10 per Gate-In / Gate-Out)', () => {
  it('keeps 8 fixed angles and defines MAX_EXTRA_PHOTOS = 10', () => {
    expect(FIXED_PHOTO_ANGLES).toHaveLength(8);
    expect(MAX_EXTRA_PHOTOS).toBe(10);
  });

  it('recognizes both extra_N and legacy damage_extra_* slot codes', () => {
    expect(isExtraPhotoSlot('extra_1')).toBe(true);
    expect(isExtraPhotoSlot('EXTRA_10')).toBe(true);
    expect(isExtraPhotoSlot('damage_extra_abc123')).toBe(true);
    expect(isExtraPhotoSlot('front')).toBe(false);
    expect(isExtraPhotoSlot('INTERIOR')).toBe(false);
  });

  it('assigns sequential slots up to 10, ignores standard angles, and returns null when full', () => {
    expect(getNextExtraPhotoSlot(['front', 'rear'])).toEqual({
      code: 'extra_1',
      label: 'Extra Photo #1',
      index: 1,
    });
    expect(getNextExtraPhotoSlot(['extra_1', 'extra_3'])).toEqual({
      code: 'extra_2',
      label: 'Extra Photo #2',
      index: 2,
    });

    const full = Array.from({ length: 10 }, (_, i) => `extra_${i + 1}`);
    expect(getNextExtraPhotoSlot(full)).toBeNull();

    // Legacy damage_extra_* entries also count toward the 10-photo cap
    const mixedFull = [
      'damage_extra_a',
      'damage_extra_b',
      ...Array.from({ length: 8 }, (_, i) => `extra_${i + 1}`),
    ];
    expect(getNextExtraPhotoSlot(mixedFull)).toBeNull();
  });
});
