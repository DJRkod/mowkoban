/* U7 tile art system tests: written before implementation (red-first). */
import { describe, expect, it } from 'vitest';
import { render } from '@solidjs/testing-library';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { TILE_STATES, tileClass } from '../src/styles/tiles';

// vitest runs with the package root (apps/web) as cwd
const css = readFileSync(resolve(process.cwd(), 'src/styles/tiles.css'), 'utf8');

describe('placeholder tile classes', () => {
  it('covers all four tile states', () => {
    expect([...TILE_STATES].sort()).toEqual(['grass', 'mowed', 'rock', 'tallgrass']);
  });

  it('applies a base class and a state class to a rendered tile', () => {
    for (const state of TILE_STATES) {
      const { container } = render(() => <div class={tileClass(state)} />);
      const div = container.querySelector('div');
      expect(div?.classList.contains('tile')).toBe(true);
      expect(div?.classList.contains(`tile--${state}`)).toBe(true);
    }
  });

  it('defines a CSS rule for every state in tiles.css', () => {
    for (const state of TILE_STATES) {
      expect(css).toContain(`.tile--${state}`);
    }
  });

  it('differentiates states by texture, not hue alone (colorblind-safe)', () => {
    // Each non-plain state uses a gradient pattern; mowed is deliberately plain.
    for (const state of ['rock', 'grass', 'tallgrass'] as const) {
      const rule = css.split(`.tile--${state}`)[1]?.split('}')[0] ?? '';
      expect(rule, `${state} should carry a gradient texture`).toMatch(/gradient\(/);
    }
  });
});
