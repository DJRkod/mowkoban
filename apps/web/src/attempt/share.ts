/* Share card (R13): a fixed, board-spoiler-free text block, one tap to copy. */

/** M:SS (share card and result display: minutes unpadded). */
export function formatTime(ms: number): string {
  const totalSeconds = Math.floor(ms / 1000);
  const m = Math.floor(totalSeconds / 60);
  const s = totalSeconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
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
