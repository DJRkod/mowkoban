/* U4b: the bench cannot touch the Owner's real browser storage.
 *
 * The failure this prevents is data loss, not noise: the bench renders the
 * real app, which calls clearAttempt() when a result exists and saveAttempt()
 * on every move, into a localStorage shared with the live site.
 */
import { describe, expect, it, afterEach } from 'vitest';
import { installFakeStorage } from '../src/bench/fakeStorage';

let uninstall: (() => void) | undefined;
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  localStorage.clear();
});

describe('the bench storage shim', () => {
  it('leaves a real in-progress attempt untouched', () => {
    // The reported bug, reproduced: a saved run for today, then the bench.
    const key = 'mowkoban:attempt:2026-09-01';
    localStorage.setItem(key, '{"moves":["U","R"]}');

    uninstall = installFakeStorage();
    localStorage.removeItem(key); // what clearAttempt() does
    localStorage.setItem(key, '{"moves":["D"]}'); // what saveAttempt() does
    uninstall();
    uninstall = undefined;

    expect(localStorage.getItem(key)).toBe('{"moves":["U","R"]}');
  });

  it('starts empty and does not see real keys', () => {
    localStorage.setItem('mowkoban:theme', 'ph');
    uninstall = installFakeStorage();
    expect(localStorage.length).toBe(0);
    expect(localStorage.getItem('mowkoban:theme')).toBeNull();
  });

  it('behaves like Storage while installed', () => {
    uninstall = installFakeStorage();
    localStorage.setItem('a', '1');
    localStorage.setItem('b', '2');
    expect(localStorage.getItem('a')).toBe('1');
    expect(localStorage.length).toBe(2);
    expect(localStorage.key(0)).toBe('a');
    localStorage.removeItem('a');
    expect(localStorage.getItem('a')).toBeNull();
    expect(localStorage.length).toBe(1);
    localStorage.clear();
    expect(localStorage.length).toBe(0);
    // Values are stringified, as the real Storage does.
    localStorage.setItem('n', 5 as unknown as string);
    expect(localStorage.getItem('n')).toBe('5');
  });

  it('restores the real storage, with its contents, on uninstall', () => {
    localStorage.setItem('kept', 'yes');
    uninstall = installFakeStorage();
    localStorage.setItem('kept', 'no');
    uninstall();
    uninstall = undefined;
    expect(localStorage.getItem('kept')).toBe('yes');
  });

  it('covers sessionStorage too', () => {
    sessionStorage.setItem('real', 'yes');
    uninstall = installFakeStorage();
    expect(sessionStorage.getItem('real')).toBeNull();
    sessionStorage.setItem('real', 'no');
    uninstall();
    uninstall = undefined;
    expect(sessionStorage.getItem('real')).toBe('yes');
    sessionStorage.clear();
  });
});
