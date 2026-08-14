/* Minimal Node built-in typings. @types/node is deliberately not a dependency
 * (matches the web package's posture); the API only needs crypto + env. */
declare module 'node:crypto' {
  export interface Hash {
    // The optional inputEncoding keeps game-core's signature.ts (compiled
    // into this project via the workspace source export) type-checking too.
    update(data: string, inputEncoding?: 'utf8'): Hash;
    digest(encoding: 'hex'): string;
  }
  export function randomBytes(size: number): { toString(encoding: 'hex' | 'base64url'): string };
  export function createHash(algorithm: string): Hash;
}
declare const process: { env: Record<string, string | undefined> };
declare function atob(data: string): string;
declare const console: { log(...args: unknown[]): void };
