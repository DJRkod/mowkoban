/* Durable browser storage for the attempt flow (R26): the in-progress attempt
 * persists after every move so a closed or crashed browser resumes; plus the
 * first-visit how-to-play flag (R28) and the server-minted anonymous id. */
import type { Direction } from '@mowkoban/game-core/engine';

export interface StoredAttempt {
  date: string;
  attemptId: string;
  moves: Direction[];
  startedAtEpochMs: number;
  lastSavedAt: number;
}

const HOWTO_KEY = 'mowkoban:howto-seen';
export const ANON_KEY = 'mowkoban:anon-id';

/** The move alphabet, spelled once. Both readers below validate against it:
 * a stored facing (loadFinalPose) and a stored route (loadOwnRoute). */
const DIRECTIONS: readonly string[] = ['U', 'D', 'L', 'R'];

/** Where (and which way) the mower ended the day's official run — kept after
 * the attempt itself is cleared so completed-board views can show the mower
 * in its finishing position instead of resetting it to the start. */
export interface FinalPose {
  row: number;
  col: number;
  facing: Direction;
}

function finalPoseKey(date: string): string {
  return `mowkoban:final:${date}`;
}

export function saveFinalPose(date: string, pose: FinalPose): void {
  try {
    localStorage.setItem(finalPoseKey(date), JSON.stringify(pose));
  } catch {
    /* ignore */
  }
}

export function loadFinalPose(date: string): FinalPose | null {
  try {
    const raw = localStorage.getItem(finalPoseKey(date));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as FinalPose;
    if (
      typeof parsed.row !== 'number' ||
      typeof parsed.col !== 'number' ||
      !DIRECTIONS.includes(parsed.facing)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

/** The move sequence of the run that PRODUCED this date's recorded result,
 * kept so a completed board can draw the player's own route beside the optimal
 * one (R13).
 *
 * Its own key, deliberately, rather than a field on StoredAttempt: the route is
 * written in the same handler that calls clearAttempt for the date, so sharing
 * a key would delete what it just wrote.
 *
 * This copy belongs to the browser, not to the account: the server's copy is
 * the one that follows the player (see routeRecovery.ts and CONCEPTS.md's
 * `Own route`), and this is the fallback when the server holds none, plus the
 * only copy an anonymous player has. A result recorded in another browser has
 * no route here, and neither does any result recorded before this shipped —
 * R14 makes the toggle absent in that case rather than offering an empty one.
 *
 * Keyed by date only, not by identity, following FinalPose above. Two people
 * sharing one browser can therefore see each other's line on a date they both
 * played to the same move count — the length check rejects every other case.
 * Left as-is: the consequence is a cosmetic wrong line rather than any
 * disclosure the sharers could not already make by looking at the screen. */
const OWN_ROUTE_PREFIX = 'mowkoban:route:';

function ownRouteKey(date: string): string {
  return `${OWN_ROUTE_PREFIX}${date}`;
}

/** ISO `YYYY-MM-DD`, checked on the way OUT of storage: the key suffix is
 * whatever the browser holds, and a date that is not a date can only ever
 * produce a rejected offer. */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function saveOwnRoute(date: string, directions: Direction[]): void {
  try {
    localStorage.setItem(ownRouteKey(date), JSON.stringify(directions));
  } catch {
    /* storage full or unavailable: the board just draws no own route */
  }
}

/** The stored route, or null for anything that is not recognisably a move
 * sequence. A route drawn on a completed board is a claim about how the player
 * actually played, so a partial or coerced value must read as absent — the
 * board draws nothing rather than drawing something wrong. */
export function loadOwnRoute(date: string): Direction[] | null {
  try {
    const raw = localStorage.getItem(ownRouteKey(date));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    // An empty array is rejected with the malformed values: every completed
    // run has at least one move, so zero means the entry is wrong, not that
    // someone finished without moving.
    if (!Array.isArray(parsed) || parsed.length === 0) return null;
    if (!parsed.every((d) => typeof d === 'string' && DIRECTIONS.includes(d))) return null;
    return parsed as Direction[];
  } catch {
    return null;
  }
}

/** One route this device holds, as the recovery upload offers it. */
export interface StoredOwnRoute {
  date: string;
  directions: Direction[];
}

/**
 * Every route this device holds, newest date first (R5).
 *
 * Reading a route needs only its date, so nothing until now had to enumerate
 * them; recovery does, because the whole point is offering routes for dates the
 * caller has no other reason to name.
 *
 * Every candidate goes back through `loadOwnRoute`, so a malformed entry is
 * rejected here on exactly the terms it is rejected on the drawing path — one
 * shape rule, one place. A key whose suffix is not an ISO date never gets that
 * far: it cannot be a date the server holds a result for.
 *
 * Newest first so a truncated offer (see MAX_ROUTE_UPLOAD_ENTRIES) keeps the
 * dates a player is likeliest to open, and so the offer is deterministic rather
 * than dependent on the browser's key order.
 */
export function scanOwnRoutes(): StoredOwnRoute[] {
  const routes: StoredOwnRoute[] = [];
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key?.startsWith(OWN_ROUTE_PREFIX)) continue;
      const date = key.slice(OWN_ROUTE_PREFIX.length);
      if (!ISO_DATE.test(date)) continue;
      const directions = loadOwnRoute(date);
      if (directions) routes.push({ date, directions });
    }
  } catch {
    /* storage unavailable: this device simply has nothing to offer */
  }
  return routes.sort((a, b) => (a.date < b.date ? 1 : -1));
}

export function attemptKey(date: string): string {
  return `mowkoban:attempt:${date}`;
}

export function loadAttempt(date: string): StoredAttempt | null {
  try {
    const raw = localStorage.getItem(attemptKey(date));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredAttempt;
    if (
      parsed.date !== date ||
      typeof parsed.attemptId !== 'string' ||
      !Array.isArray(parsed.moves) ||
      typeof parsed.startedAtEpochMs !== 'number'
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function saveAttempt(attempt: StoredAttempt): void {
  try {
    localStorage.setItem(attemptKey(attempt.date), JSON.stringify(attempt));
  } catch {
    /* storage full or unavailable: the run continues in memory */
  }
}

export function clearAttempt(date: string): void {
  try {
    localStorage.removeItem(attemptKey(date));
  } catch {
    /* ignore */
  }
}

/** True on a browser's first-ever visit (how-to-play auto-expands then). */
export function isFirstVisit(): boolean {
  try {
    return localStorage.getItem(HOWTO_KEY) === null;
  } catch {
    return false;
  }
}

export function markHowToSeen(): void {
  try {
    localStorage.setItem(HOWTO_KEY, '1');
  } catch {
    /* ignore */
  }
}

export function storedAnonId(): string | null {
  try {
    return localStorage.getItem(ANON_KEY);
  } catch {
    return null;
  }
}

export function storeAnonId(anonId: string): void {
  try {
    localStorage.setItem(ANON_KEY, anonId);
  } catch {
    /* ignore */
  }
}

export function clearAnonId(): void {
  try {
    localStorage.removeItem(ANON_KEY);
  } catch {
    /* ignore */
  }
}

/** 128-bit hex attempt id, generated at Start (KTD16). */
export function generateAttemptId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Client-minted 128-bit hex anonymous id: created before the FIRST submit so
 * a lost-response retry reuses the same identity (server minting stays a
 * fallback — a server-returned anonId overwrites this one). */
export function generateAnonId(): string {
  return generateAttemptId();
}
