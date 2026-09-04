/* Layout assertions shared by the short-viewport specs.
 *
 * These live here rather than inside one spec because `SHORT_VIEWPORT_SPECS`
 * in playwright.shared.ts now enumerates more than one file, and the second
 * spec to need them copied them verbatim from the first — constant, evaluate
 * shape, and assertion message alike. A third would have copied them again.
 * The projects that run these specs and the specs that need these checks are
 * the same set by construction, so a spec added to that list inherits them
 * instead of re-deriving them.
 */
import { expect, type Page } from '@playwright/test';

/** The app's minimum hit target, open-coded with a comment wherever it is
 * enforced in CSS (shell.css's topbar rules, board.css's arrow keys). A
 * control measured below this is one some fingers cannot reliably hit. */
export const MIN_TARGET_PX = 44;

/**
 * No horizontal overflow, measured two ways because they fail differently.
 *
 * `scrollWidth - clientWidth` catches content wider than its box. The
 * layout-vs-visual viewport comparison catches the subtler failure: content
 * that widened the initial containing block makes the whole page zoom out
 * rather than scroll, so nothing reports a scrollbar, `innerWidth` starts
 * reporting the inflated width, and every box measurement quietly changes
 * units — the overflow is absorbed instead of reported. A compact topbar on
 * one row did exactly that: 119px of overflow at a 375px viewport, reported as
 * `innerWidth` 494. Without this check the other assertions kept passing while
 * measuring the wrong thing.
 *
 * `column` optionally names a scrolling container to check alongside the
 * document — the page can be clean while a nested column overflows inside it.
 */
export async function expectNoSidewaysScroll(
  page: Page,
  opts: { column?: string } = {},
): Promise<void> {
  const m = await page.evaluate((column) => {
    const el = column ? document.querySelector(column) : null;
    return {
      page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      column: el ? el.scrollWidth - el.clientWidth : null,
      innerWidth: window.innerWidth,
      visualWidth: Math.round(window.visualViewport?.width ?? window.innerWidth),
    };
  }, opts.column ?? null);

  expect(m.page, 'the page must not scroll sideways').toBeLessThanOrEqual(1);
  if (m.column !== null) {
    expect(m.column, `${opts.column} must not scroll sideways`).toBeLessThanOrEqual(1);
  }
  expect(
    Math.abs(m.innerWidth - m.visualWidth),
    'the layout viewport must match the visual viewport -- a mismatch means the ICB was widened by overflow, and every box measurement here is in inflated units',
  ).toBeLessThanOrEqual(1);
}
