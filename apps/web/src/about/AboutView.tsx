/* U5: the About page — a topbar nav entry immediately to the right of
 * Account (R1), crediting the art/code and linking the inspiration source
 * verbatim (R2). Mirrors the structure of ../legal/PrivacyView.tsx. */
import type { Component } from 'solid-js';

export const AboutView: Component = () => (
  <section data-testid="view-about" class="about">
    <h2>About</h2>

    <p>
      Art and code by Roger Burt and Raymond Burt. Inspired by{' '}
      <a href="https://pudding.cool/2026/06/mow/" target="_blank" rel="noopener">
        https://pudding.cool/2026/06/mow/
      </a>
    </p>
  </section>
);
