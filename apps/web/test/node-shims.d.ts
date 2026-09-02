/* Minimal Node built-in typings for tests. @types/node is deliberately not a
 * dependency of the web package; tests only need file reads. */
declare module 'node:fs' {
  export function readFileSync(path: string, encoding: 'utf8'): string;
  export function readdirSync(
    path: string,
    options: { recursive: true; withFileTypes: false },
  ): string[];
}
declare module 'node:path' {
  export function resolve(...segments: string[]): string;
}
declare const process: {
  cwd(): string;
  env: Record<string, string | undefined>;
  exit(code?: number): never;
};
