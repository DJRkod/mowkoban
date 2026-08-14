/**
 * Minimal ambient typing for the one Node built-in this package touches.
 * The workspace deliberately ships no `@types/node` (the engine must stay
 * runtime-agnostic); only `signature.ts` — the Node-only subpath export —
 * uses `node:crypto`, and only this slice of its API.
 */
declare module 'node:crypto' {
  export interface Hash {
    update(data: string, inputEncoding: 'utf8'): Hash;
    digest(encoding: 'hex'): string;
  }
  export function createHash(algorithm: 'sha256'): Hash;
}
