/* Share card (R13): a fixed, board-spoiler-free text block, one tap to copy --
 * plus the small formatting helpers the result surfaces share with it, which
 * live here because the share card was their first consumer and the leaderboard
 * already imports from this module. `shownScore` below is used by the result
 * screen, the archive row and the share card alike. */

/** M:SS (share card and result display: minutes unpadded). */
export function formatTime(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * The two figures a player is shown for a result, both clamped.
 *
 * A player can finish in FEWER moves than the day's stored optimum -- only on a
 * hand-authored board, whose optimum is carried from an external solver rather
 * than being a floor the board cannot beat. When that happens the raw figures
 * render as a self-contradiction: `+-1  129 moves · optimal 130`, a negative
 * deviation beside a best the player just beat.
 *
 * So the deviation floors at zero and the shown best comes down to the player's
 * own move count: `+0  129 moves · optimal 129`. The player's real move count is
 * never clamped -- it is the one figure that is theirs.
 *
 * ONE function rather than a `Math.max` at each display site. Both figures
 * derive from the same comparison, so computing them together makes them agree
 * structurally instead of by four call sites being maintained in step. The
 * day's true stored optimum is unchanged and still what the referee records;
 * this is a display rule, not a scoring one.
 */
export interface ShownScore {
  /** Moves above the shown best. Never negative. */
  over: number;
  /** The best shown beside the player's score. Never above their own moves. */
  optimal: number;
}

export function shownScore(moves: number, optimalMoves: number): ShownScore {
  const optimal = Math.min(optimalMoves, moves);
  return { over: moves - optimal, optimal };
}

/** MM:SS for the running clock display. */
export function formatClock(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/**
 * EXACT share format: `Mowkoban YYYY-MM-DD\n+N (M:SS) 🔥 <streak>\nhttps://mowkoban.com/?s=share`.
 * The flame segment is omitted entirely when no streak value is known.
 * The `?s=share` source marker is U17's share-tap demand signal: landing with
 * it fires the share-tap beacon (see src/analytics.ts), then the URL is cleaned.
 */
export function shareCardText(
  date: string,
  movesOverOptimal: number,
  timeMs: number,
  streak?: number,
): string {
  const flame = typeof streak === 'number' ? ` 🔥 ${streak}` : '';
  return `Mowkoban ${date}\n+${movesOverOptimal} (${formatTime(timeMs)})${flame}\nhttps://mowkoban.com/?s=share`;
}

/** One-tap copy: async clipboard first, execCommand textarea fallback. */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the legacy path */
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    textarea.remove();
    return ok;
  } catch {
    return false;
  }
}
