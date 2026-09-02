/* Entry for the framed app document (app.html).
 *
 * Placeholder until U5 wires the gate, the fake backend, and the real `App`.
 * Denies by default for the same reason as the shell entry: an unfinished
 * bench must not be more permissive than a finished one.
 */
import { render } from 'solid-js/web';

const root = document.getElementById('root');
if (root) {
  render(() => <p>Access denied.</p>, root);
}
