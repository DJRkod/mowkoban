/* Minimal Node built-in typings. @types/node is deliberately not a dependency
 * (matches the web package's posture); the API only needs crypto + env. */
declare module 'node:crypto' {
  export function randomBytes(size: number): { toString(encoding: 'hex' | 'base64url'): string };
  export function createHash(algorithm: string): {
    update(data: string): { digest(encoding: 'hex'): string };
  };
}
declare const process: { env: Record<string, string | undefined> };
declare function atob(data: string): string;
declare const console: { log(...args: unknown[]): void };
