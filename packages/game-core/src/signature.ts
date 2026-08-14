/**
 * Level signatures (Node-only subpath export `@mowkoban/game-core/signature`).
 *
 * Identifies the level itself, not the route to it: same board and same
 * fences means same signature. Kept out of the engine so the engine stays
 * dependency-free and browser-safe.
 */
import { createHash } from 'node:crypto';

import { canonicalSerialize, type Level } from './level.js';

/** SHA-256 hex (64 chars) over the canonical serialization of the level. */
export function levelSignature(level: Level): string {
  return createHash('sha256').update(canonicalSerialize(level), 'utf8').digest('hex');
}
