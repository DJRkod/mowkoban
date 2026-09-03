/* U2: what everyone who is not an Owner sees at /test.
 *
 * Two constraints shape the copy. It must not describe what is behind the gate
 * -- naming it would hand a stranger the reason to keep trying -- and it must
 * not echo anything from the API response, which on a 403 contains the
 * visitor's own Google sub. The most useful true thing it can say is where to
 * sign in, because the common case is not an intruder: it is the Owner on a
 * device that has no session yet.
 */
import type { Component } from 'solid-js';

export const Denied: Component = () => (
  <main data-testid="bench-denied" class="denied">
    <h1>Access denied</h1>
    <p>This page is restricted.</p>
    <p>
      If you should have access, sign in at <a href="https://mowkoban.com/">mowkoban.com</a> on
      this device and open this address again.
    </p>
  </main>
);
