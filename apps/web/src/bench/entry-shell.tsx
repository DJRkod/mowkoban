/* Entry for the bench shell document (bench.html).
 *
 * Gate first, render second. Nothing about the bench reaches the DOM until the
 * API has confirmed the visitor is an Owner, so a denied visitor never sees an
 * unreleased design flash past on its way to being hidden.
 */
import { render } from 'solid-js/web';
import { BenchShell } from './BenchShell';
import { Denied } from './Denied';
import { checkOwnerAccess } from './gate';
import './bench.css';

void (async () => {
  const root = document.getElementById('root');
  if (!root) return;
  const access = await checkOwnerAccess();
  render(
    access === 'admitted' ? () => <BenchShell buildId={__BENCH_BUILD_ID__} /> : () => <Denied />,
    root,
  );
})();
