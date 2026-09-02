/* The viewport presets the bench offers.
 *
 * The goal is one list of screens, so "does this look right" and "does this
 * stay right" ask about the same ones: a viewport the Owner inspects but CI
 * never checks can break unwatched, and a viewport CI checks but the Owner
 * cannot inspect gives a red build no matching picture.
 *
 * Every id here that names a Playwright project MUST carry that project's
 * exact dimensions. apps/web/test/bench-viewports.test.ts asserts it against
 * @playwright/test's own device registry, because they had already drifted:
 * 'mobile' read 412x915 (Chrome DevTools' figure for a Pixel 7) while the
 * project runs Playwright's 412x839 -- 76px of height, which is the margin
 * that decides whether something fits.
 *
 * The short-viewport projects matching the smaller presets live on the
 * feat/mobile-arrow-pad branch; they line up when that merges.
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
  /**
   * Fixed CSS pixel size, or absent for the native preset, which lets the
   * frame fill whatever room the shell has.
   *
   * Absent is NOT "the device's viewport": the shell's control bar sits above
   * the frame, so a native frame is that much shorter than opening the app
   * full-screen, and a frame can never reproduce the URL-bar collapse that
   * moves dvh on a real phone. The shell reads the frame's measured size back
   * and displays it for that reason -- a label saying 448x921 next to a frame
   * that is not 448x921 is exactly the kind of confident wrong number the
   * bench exists to avoid.
   */
  width?: number;
  height?: number;
}

export const VIEWPORT_PRESETS: readonly ViewportPreset[] = [
  /* Default: whatever the device viewing the bench actually is. Opening the
   * bench should show the app at the size you are holding, not at a phone
   * preset you have to dismiss first. */
  { id: 'native', label: 'This device' },
  /* The top of the current phone range: Pixel 9 Pro XL and Pixel 10 Pro XL
   * share these metrics. Every other preset here is 412px or narrower, so
   * before this one nothing -- test or bench -- looked at a large phone. */
  { id: 'mobile-large', label: 'Phone (large)', width: 448, height: 921 },
  { id: 'mobile', label: 'Phone', width: 412, height: 839 },
  { id: 'mobile-short', label: 'Phone (short)', width: 375, height: 667 },
  { id: 'mobile-tiny', label: 'Phone (smallest)', width: 320, height: 568 },
  { id: 'mobile-landscape', label: 'Phone landscape', width: 667, height: 375 },
  { id: 'mobile-tiny-landscape', label: 'Phone landscape (smallest)', width: 568, height: 320 },
  { id: 'desktop', label: 'Desktop', width: 1280, height: 800 },
  /* Full-screen desktop resolutions. Both are larger than the window showing
   * the bench on most machines, so the stage scrolls rather than shrinking the
   * frame -- a scaled-down 1440 frame would report the wrong viewport to the
   * app, which is the whole failure this design avoids. */
  { id: 'desktop-1080', label: 'Desktop 1080p', width: 1920, height: 1080 },
  { id: 'desktop-1440', label: 'Desktop 1440p', width: 2560, height: 1440 },
];

export const DEFAULT_PRESET_ID = 'native';

/** A preset with concrete dimensions -- everything except the native one. */
export type FixedViewportPreset = ViewportPreset & { width: number; height: number };

/** Whether this preset carries concrete dimensions. Narrows for callers that
 * need to read them, so optional width/height cannot be dereferenced blind. */
export function isFixed(preset: ViewportPreset): preset is FixedViewportPreset {
  return preset.width !== undefined && preset.height !== undefined;
}

/** Whether this preset lets the frame fill the stage rather than fixing it. */
export function isNative(preset: ViewportPreset): boolean {
  return !isFixed(preset);
}

export function presetById(id: string): ViewportPreset {
  return (
    VIEWPORT_PRESETS.find((preset) => preset.id === id) ??
    VIEWPORT_PRESETS.find((preset) => preset.id === DEFAULT_PRESET_ID)!
  );
}
