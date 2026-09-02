/* Entry for the framed app document (app.html).
 *
 * This document gates independently of the shell. The two are separate
 * browsing contexts with separate URLs, so a visitor can navigate straight
 * here; gating only the shell would leave that door open. The cost is one
 * extra probe of an endpoint the visitor is already authorized for.
 *
 * The fake backend is installed BEFORE the app renders. The app fetches on
 * mount, so an interceptor installed afterwards would let the first requests
 * of every session escape to the live API -- which is the one thing R10
 * forbids.
 */
import { render } from 'solid-js/web';
import { App } from '../app';
import { applyStoredTheme } from '../styles/themes';
import { Denied } from './Denied';
import { installFakeBackend, scenarioFromSearch } from './fakeBackend';
import { checkOwnerAccess } from './gate';
import './bench.css';

void (async () => {
  const root = document.getElementById('root');
  if (!root) return;

  if ((await checkOwnerAccess()) !== 'admitted') {
    render(() => <Denied />, root);
    return;
  }

  installFakeBackend(scenarioFromSearch(window.location.search));
  applyStoredTheme();
  render(() => <App />, root);
})();
