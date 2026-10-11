/* U5: the shell's controls do what their labels say.
 *
 * What these can prove is that the frame is asked for the right size and the
 * right scenario. What they cannot prove is that the framed app then resolves
 * its layout against those dimensions -- jsdom does not lay out an iframe.
 * That assertion needs a real browser and lives in the bench e2e suite (U10).
 */
import { describe, expect, it, afterEach } from 'vitest';
import { render, cleanup, fireEvent } from '@solidjs/testing-library';
import { BenchShell } from '../src/bench/BenchShell';
import {
  VIEWPORT_PRESETS,
  presetById,
  isFixed,
  isNative,
  DEFAULT_PRESET_ID,
} from '../src/bench/viewports';
import { LARGEST_BENCH_SIZE } from '../src/bench/fakeBackend';

afterEach(cleanup);

const shell = () => render(() => <BenchShell buildId="feat/admin-test-page@abc1234" />);
const frameSearch = (el: HTMLElement): URLSearchParams =>
  new URLSearchParams(new URL(el.getAttribute('src')!, 'https://mowkoban.com/test/').search);

describe('viewport presets', () => {
  it('offers phone portrait, phone landscape and desktop at minimum', () => {
    const ids = VIEWPORT_PRESETS.map((p) => p.id);
    expect(ids).toContain('mobile');
    expect(ids).toContain('mobile-landscape');
    expect(ids).toContain('desktop');
  });

  it('uses the same viewports the e2e projects check', () => {
    // Same list on both sides, so "does this look right" and "does this stay
    // right" are asking about the same screens.
    for (const id of ['mobile', 'mobile-short', 'mobile-tiny', 'mobile-landscape', 'mobile-tiny-landscape', 'desktop']) {
      expect(presetById(id).id).toBe(id);
    }
  });

  it('opens on the device you are actually using', () => {
    // The default is deliberately not a phone preset: the bench should show
    // the app at the size you are holding, not one you have to dismiss.
    expect(DEFAULT_PRESET_ID).toBe('native');
    expect(isNative(presetById(DEFAULT_PRESET_ID))).toBe(true);
  });

  it('leaves the frame unsized on the native preset', () => {
    const { getByTestId } = shell();
    const frame = getByTestId('bench-frame');
    // A fixed width here would be a lie about which device is being shown.
    expect(frame.getAttribute('width')).toBeNull();
    expect(frame.getAttribute('height')).toBeNull();
  });

  it('sizes the frame in pixels on a fixed preset, not in percentages', () => {
    const { getByTestId } = shell();
    fireEvent.click(getByTestId('preset-mobile'));
    const frame = getByTestId('bench-frame');
    const preset = presetById('mobile');
    expect(frame.getAttribute('width')).toBe(String(preset.width));
    expect(frame.getAttribute('height')).toBe(String(preset.height));
  });

  it('offers full desktop resolutions', () => {
    expect(presetById('desktop-1080')).toMatchObject({ width: 1920, height: 1080 });
    expect(presetById('desktop-1440')).toMatchObject({ width: 2560, height: 1440 });
  });

  it('resizes the frame when a preset is chosen', () => {
    const { getByTestId } = shell();
    fireEvent.click(getByTestId('preset-mobile-landscape'));
    const landscape = presetById('mobile-landscape');
    expect(isFixed(landscape)).toBe(true);
    if (!isFixed(landscape)) return;
    const frame = getByTestId('bench-frame');
    expect(frame.getAttribute('width')).toBe(String(landscape.width));
    expect(frame.getAttribute('height')).toBe(String(landscape.height));
    // Landscape means wider than tall; a preset that got this backwards would
    // show portrait layout under a landscape label.
    expect(landscape.width).toBeGreaterThan(landscape.height);
  });

  it('marks the selected preset for assistive tech and for the eye', () => {
    const { getByTestId } = shell();
    expect(getByTestId(`preset-${DEFAULT_PRESET_ID}`).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(getByTestId('preset-desktop'));
    expect(getByTestId('preset-desktop').getAttribute('aria-pressed')).toBe('true');
    expect(getByTestId(`preset-${DEFAULT_PRESET_ID}`).getAttribute('aria-pressed')).toBe('false');
  });

  it('falls back to the default preset for an unknown id', () => {
    expect(presetById('no-such-preset').id).toBe(DEFAULT_PRESET_ID);
  });
});

describe('the frame cannot serve a stale build', () => {
  /* The frame is a separate document with its own cache entry, created by
   * script -- so a hard reload of the shell does not reliably bypass the cache
   * for it, and a scenario's query string is otherwise stable. The default
   * scenario therefore resolves to one URL forever, and a browser that cached
   * it once kept serving that copy across publishes: a current build id in the
   * header wrapped around a framed app from the previous build.
   *
   * Putting the build id in the URL makes a new build a new URL, for every
   * reader, without anyone needing to know to clear anything.
   */
  it('carries the build id, so a new build is a new URL', () => {
    const { getByTestId } = shell();
    expect(frameSearch(getByTestId('bench-frame')).get('build')).toBe(
      'feat/admin-test-page@abc1234',
    );
  });

  it('changes the frame URL when the build changes, with the scenario untouched', () => {
    const a = render(() => <BenchShell buildId="main@aaaaaaa" />);
    const b = render(() => <BenchShell buildId="main@bbbbbbb" />);
    const srcOf = (r: ReturnType<typeof render>) =>
      (r.getByTestId('bench-frame') as HTMLIFrameElement).getAttribute('src') ?? '';
    expect(srcOf(a)).not.toBe(srcOf(b));
    // Non-vacuity: the scenario half must be identical, or this would pass for
    // the wrong reason -- two different scenarios rather than two builds.
    const strip = (src: string) => src.replace(/[?&]build=[^&]*/, '');
    expect(strip(srcOf(a))).toBe(strip(srcOf(b)));
    a.unmount();
    b.unmount();
  });
});

describe('scenario controls', () => {
  it('asks the frame for the largest board the calendar can serve', () => {
    const { getByTestId } = shell();
    fireEvent.change(getByTestId('scenario-size'), { target: { value: String(LARGEST_BENCH_SIZE) } });
    expect(frameSearch(getByTestId('bench-frame')).get('size')).toBe(String(LARGEST_BENCH_SIZE));
  });

  it('asks the frame for a finished day', () => {
    const { getByTestId } = shell();
    expect(frameSearch(getByTestId('bench-frame')).get('played')).toBe('0');
    fireEvent.click(getByTestId('scenario-played'));
    expect(frameSearch(getByTestId('bench-frame')).get('played')).toBe('1');
  });

  it('asks the frame for an identity with a past', () => {
    // Off by default: opening the bench must keep showing what it showed
    // before this toggle existed.
    const { getByTestId } = shell();
    expect(frameSearch(getByTestId('bench-frame')).get('archive')).toBe('0');
    fireEvent.click(getByTestId('scenario-archive'));
    expect(frameSearch(getByTestId('bench-frame')).get('archive')).toBe('1');
  });

  it('asks the frame for a signed-out viewer', () => {
    const { getByTestId } = shell();
    fireEvent.click(getByTestId('scenario-signed-in'));
    expect(frameSearch(getByTestId('bench-frame')).get('signedIn')).toBe('0');
  });

  it('keeps the viewport when the scenario changes, and vice versa', () => {
    const { getByTestId } = shell();
    fireEvent.click(getByTestId('preset-mobile-tiny'));
    fireEvent.change(getByTestId('scenario-size'), { target: { value: '12' } });
    expect(getByTestId('bench-frame').getAttribute('width')).toBe(String(presetById('mobile-tiny').width));
    expect(frameSearch(getByTestId('bench-frame')).get('size')).toBe('12');
  });
});

describe('build identity', () => {
  it('names the branch and commit being shown', () => {
    const { getByTestId } = shell();
    expect(getByTestId('bench-build-id').textContent).toContain('feat/admin-test-page@abc1234');
  });
});
