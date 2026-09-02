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
import { VIEWPORT_PRESETS, presetById, DEFAULT_PRESET_ID } from '../src/bench/viewports';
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

  it('sizes the frame in pixels, not in percentages', () => {
    const { getByTestId } = shell();
    const frame = getByTestId('bench-frame');
    const preset = presetById(DEFAULT_PRESET_ID);
    expect(frame.getAttribute('width')).toBe(String(preset.width));
    expect(frame.getAttribute('height')).toBe(String(preset.height));
  });

  it('resizes the frame when a preset is chosen', () => {
    const { getByTestId } = shell();
    fireEvent.click(getByTestId('preset-mobile-landscape'));
    const landscape = presetById('mobile-landscape');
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
