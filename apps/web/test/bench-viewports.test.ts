/* The bench's presets must equal the Playwright projects they name.
 *
 * This exists because they had already drifted and nothing noticed: the
 * 'mobile' preset read 412x915 -- Chrome DevTools' figure for a Pixel 7 --
 * while the project runs Playwright's 412x839. Seventy-six pixels of height,
 * on the axis that decides whether the board and the action row both fit.
 *
 * A comment claiming the two lists match is not a mechanism. This compares
 * them against @playwright/test's own device registry, which is the same
 * source playwright.shared.ts spreads from, so a preset cannot silently say
 * one thing while CI checks another.
 */
import { describe, expect, it } from 'vitest';
import { devices } from '@playwright/test';
import { VIEWPORT_PRESETS, isFixed, presetById, DEFAULT_PRESET_ID } from '../src/bench/viewports';

/** Portrait phone presets that carry concrete dimensions. */
const portraitPhones = () =>
  VIEWPORT_PRESETS.filter(isFixed).filter((p) => p.id.startsWith('mobile') && p.width < p.height);

/** Preset id -> the Playwright device its project spreads. */
const PRESET_DEVICE: Record<string, string> = {
  mobile: 'Pixel 7',
  'mobile-large': 'Pixel 9 Pro XL',
};

describe('bench presets match the Playwright projects they name', () => {
  for (const [presetId, deviceName] of Object.entries(PRESET_DEVICE)) {
    it(`${presetId} matches devices['${deviceName}']`, () => {
      const device = devices[deviceName];
      expect(device, `${deviceName} is not in the Playwright registry`).toBeDefined();
      const preset = presetById(presetId);
      expect(preset.id, `no preset with id ${presetId}`).toBe(presetId);
      expect(
        { width: preset.width, height: preset.height },
        `${presetId} must equal ${deviceName}; a comment saying so is not a mechanism`,
      ).toEqual({ width: device!.viewport.width, height: device!.viewport.height });
    });
  }

  it('covers the top of the current phone range, not only small screens', () => {
    /* The gap this closed: every preset was 412px or narrower, so neither the
     * bench nor CI ever looked at a large modern phone. */
    const widest = Math.max(...portraitPhones().map((p) => p.width));
    expect(widest, 'no portrait phone preset reaches current flagship width').toBeGreaterThanOrEqual(
      448,
    );
  });

  it('still covers the smallest screens still in use', () => {
    const narrowest = Math.min(...portraitPhones().map((p) => p.width));
    expect(narrowest).toBeLessThanOrEqual(320);
  });

  it('keeps a default that exists', () => {
    expect(presetById(DEFAULT_PRESET_ID).id).toBe(DEFAULT_PRESET_ID);
  });
});
