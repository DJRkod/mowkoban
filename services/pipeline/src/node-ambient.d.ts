// Minimal ambient declarations for the Node.js globals the pipeline CLI
// touches. The workspace intentionally ships no @types/node (the U1
// lockfile is frozen); pattern follows infra/lib/node-ambient.d.ts.
// Replace with @types/node if a later unit adds it.

// game-core's Node-only signature subpath is compiled from source inside
// this project, so its `node:crypto` slice needs declaring here too
// (mirrors packages/game-core/src/node-crypto.d.ts).
declare module 'node:crypto' {
  export interface Hash {
    update(data: string, inputEncoding: 'utf8'): Hash;
    digest(encoding: 'hex'): string;
  }
  export function createHash(algorithm: 'sha256'): Hash;
}

declare const process: {
  argv: string[];
  env: Record<string, string | undefined>;
  exitCode: number | undefined;
  exit(code?: number): never;
};

declare const console: {
  log(...args: unknown[]): void;
  error(...args: unknown[]): void;
};
