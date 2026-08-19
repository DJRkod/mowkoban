import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import vectors from "../../packages/game-core/src/window-vectors.json";

interface WindowVector {
  nowUtc: string;
  date: string;
  isCurrent: boolean;
  edgeBlocked: boolean;
  routeRevealed: boolean;
  note?: string;
}

const here = path.dirname(fileURLToPath(import.meta.url));
const code = readFileSync(path.join(here, "..", "lib", "date-gate.js"), "utf8");

// The CloudFront Function file declares `handler` without any module exports
// (cloudfront-js has no module system). Evaluate it and pull the handler out.
// The compiled function reads the global Date, so vitest fake timers apply.
const handler = new Function(`${code}; return handler;`)() as (event: {
  request: { uri: string };
}) => { uri?: string; statusCode?: number };

function invoke(uri: string): { blocked: boolean } {
  const result = handler({ request: { uri } });
  return { blocked: result.statusCode === 404 };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("date-gate CloudFront function", () => {
  it.each(vectors as WindowVector[])(
    "now=$nowUtc date=$date -> edgeBlocked=$edgeBlocked",
    (vector) => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(vector.nowUtc));
      const { blocked } = invoke(`/puzzles/${vector.date}.json`);
      expect(blocked, `${vector.date} at ${vector.nowUtc}: ${vector.note}`).toBe(
        vector.edgeBlocked,
      );
    },
  );

  // The URI regex admits calendar-invalid shapes; Date.UTC would roll them into
  // a real instant and gate on the wrong day, so they must be rejected outright.
  it("rejects a calendar-invalid date rather than rolling it over", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-25T05:00:00Z"));
    expect(invoke("/puzzles/2026-13-45.json").blocked).toBe(true);
    expect(invoke("/puzzles/2026-02-30.json").blocked).toBe(true);
  });

  it("passes non-date paths through untouched", () => {
    const request = { uri: "/puzzles/manifest.json" };
    const result = handler({ request });
    expect(result).toBe(request);
  });

  it("passes non-puzzle paths through untouched", () => {
    const request = { uri: "/index.html" };
    const result = handler({ request });
    expect(result).toBe(request);
  });
});
