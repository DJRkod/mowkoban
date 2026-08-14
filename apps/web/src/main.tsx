/* App entry (U7 builds the shell; U8+ build the game). */
import { render } from 'solid-js/web';

const root = document.getElementById('root');
if (root) {
  render(() => <p>Mowkoban</p>, root);
}
