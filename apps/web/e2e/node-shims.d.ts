/* Minimal Node built-in typings for the e2e suite (extends test/node-shims.d.ts
 * via module augmentation; @types/node stays deliberately uninstalled). */
declare module 'node:fs' {
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void;
  export function writeFileSync(path: string, data: string): void;
  export function readdirSync(path: string): string[];
}
declare module 'node:path' {
  export function join(...segments: string[]): string;
  export function dirname(path: string): string;
}
declare module 'node:url' {
  export function fileURLToPath(url: string): string;
}
/* global-setup imports @mowkoban/game-core/generate, whose signature module
 * uses node:crypto; game-core's own shim (src/node-crypto.d.ts) is outside
 * this tsconfig's include set, so mirror it here. */
declare module 'node:crypto' {
  export interface Hash {
    update(data: string, inputEncoding: 'utf8'): Hash;
    digest(encoding: 'hex'): string;
  }
  export function createHash(algorithm: 'sha256'): Hash;
}
