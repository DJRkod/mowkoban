/* Entry for the bench shell document (bench.html).
 *
 * Placeholder until U5 mounts the real shell -- presets, scenario controls,
 * build identity, and the frame. It renders the denied surface rather than a
 * neutral "coming soon", so the failure mode of an unfinished bench is the
 * same as the failure mode of an unauthorized visit: nothing is shown.
 */
import { render } from 'solid-js/web';

const root = document.getElementById('root');
if (root) {
  render(() => <p>Access denied.</p>, root);
}
