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
      !['U', 'D', 'L', 'R'].includes(parsed.facing)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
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
