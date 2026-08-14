// Minimal ambient declarations for the handful of Node.js APIs the infra
// package uses. The workspace intentionally ships no @types/node (U1 lockfile
// is frozen for this unit); these cover exactly what bin/, lib/, and test/
// touch. Replace with @types/node if a later unit adds it.

declare module "node:fs" {
  export function readFileSync(
    path: string,
    encoding: "utf8" | "utf-8",
  ): string;
}

declare module "node:path" {
  const path: {
    dirname(p: string): string;
    join(...segments: string[]): string;
  };
  export default path;
}

declare module "node:url" {
  export function fileURLToPath(url: string): string;
}

interface ImportMeta {
  url: string;
}

declare const process: {
  env: Record<string, string | undefined>;
};
