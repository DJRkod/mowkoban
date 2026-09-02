/* The viewport presets the bench offers.
 *
 * The goal is one list of screens, so "does this look right" and "does this
 * stay right" ask about the same ones: a viewport the Owner inspects but CI
 * never checks can break unwatched, and a viewport CI checks but the Owner
 * cannot inspect gives a red build no matching picture.
 *
 * Today only two of these have a Playwright counterpart -- 'mobile' and
 * 'desktop' in playwright.shared.ts. The four short-viewport projects that
 * match the rest live on the feat/mobile-arrow-pad branch; when that merges,
 * all six line up and this comment should say so plainly.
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
