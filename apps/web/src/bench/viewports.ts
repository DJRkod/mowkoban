/* The viewport presets the bench offers.
 *
 * These are the Playwright projects from playwright.shared.ts, deliberately.
 * If the Owner looks at a viewport CI never checks, a layout can be broken in
 * a size nobody is watching; if CI checks a viewport the Owner cannot look at,
 * a red build has no matching picture. Keeping one list means "does this look
 * right" and "does this stay right" ask about the same screens.
 *
 * The frame establishes its own viewport, so the app's media queries, dynamic
 * viewport units and container queries resolve against these dimensions --
 * genuinely, not by simulation. What a frame cannot reproduce is the device
 * itself: pixel ratio, touch input, and the mobile URL bar whose hiding moves
 * dvh. Those need a real phone, which is what R7 is for.
 */

export interface ViewportPreset {
  /** Matches the Playwright project name where one exists. */
  id: string;
  label: string;
  width: number;
  height: number;
}

export const VIEWPORT_PRESETS: readonly ViewportPreset[] = [
  { id: 'mobile', label: 'Phone', width: 412, height: 915 },
  { id: 'mobile-short', label: 'Phone (short)', width: 375, height: 667 },
  { id: 'mobile-tiny', label: 'Phone (smallest)', width: 320, height: 568 },
  { id: 'mobile-landscape', label: 'Phone landscape', width: 667, height: 375 },
  { id: 'mobile-tiny-landscape', label: 'Phone landscape (smallest)', width: 568, height: 320 },
  { id: 'desktop', label: 'Desktop', width: 1280, height: 800 },
];

export const DEFAULT_PRESET_ID = 'mobile';

export function presetById(id: string): ViewportPreset {
  return (
    VIEWPORT_PRESETS.find((preset) => preset.id === id) ??
    VIEWPORT_PRESETS.find((preset) => preset.id === DEFAULT_PRESET_ID)!
  );
}
