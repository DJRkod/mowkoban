/* Entry for the framed app document (app.html).
 *
 * This document gates independently of the shell. The two are separate
 * browsing contexts with separate URLs, so a visitor can navigate straight
 * here; gating only the shell would leave that door open. The cost is one
 * extra probe of an endpoint the visitor is already authorized for.
 *
 * The fakes are installed BEFORE the app renders, and both matter. The app
 * fetches on mount, so an interceptor installed afterwards would let the first
 * requests of every session escape to the live API. It also PERSISTS on mount
 * and on every move, into a localStorage shared with the live site -- so
 * without the storage shim the bench deletes and overwrites the Owner's real
 * attempt for today. Same origin, two channels; guarding only the first was
 * the bug.
 */
import { render } from 'solid-js/web';
import { App } from '../app';
import { applyStoredTheme } from '../styles/themes';
import { Denied } from './Denied';
import { installFakeBackend, scenarioFromSearch } from './fakeBackend';
import { installFakeStorage } from './fakeStorage';
import { checkOwnerAccess } from './gate';
import './bench.css';

void (async () => {
  const root = document.getElementById('root');
  if (!root) return;

  if ((await checkOwnerAccess()) !== 'admitted') {
    render(() => <Denied />, root);
    return;
  }

  /* Storage first: applyStoredTheme() below writes, and the app persists on
   * mount, so anything installed after this point is already too late. */
  installFakeStorage();
  installFakeBackend(scenarioFromSearch(window.location.search));
  applyStoredTheme();
  render(() => <App />, root);
})();
