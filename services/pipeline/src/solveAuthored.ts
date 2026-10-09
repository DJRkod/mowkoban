/**
 * Prove (or refute) the stored optimum of each authored board.
 *
 * WHY THIS EXISTS. `validateLevel` checks a board's `optimalMoves` against the
 * length of the route stored beside it. That catches a number copied wrong; it
 * cannot tell whether the ROUTE is the best one, because deciding that means
 * solving the board. So an author who draws a picture and supplies a route
 * four moves longer than necessary passes every check in the repo, ships a day
 * whose optimum is wrong, and the first strong player beats it -- which is
 * what `below-optimal-run` and its alarm exist to catch after the fact. This
 * command is the before-the-fact version.
 *
 * It touches no AWS service and reads no table: the corpus is in the repo and
 * the solver is local, so this runs with no credentials at all.
 *
 * ROUTES ARE NOT PRINTED BY DEFAULT. A proven route is the answer to the
 * puzzle. It is needed only when a board's stored number turns out wrong and
 * an operator has to correct the corpus, so it is behind `--show-route` rather
 * than in the normal output -- the same reason an authored board's route never
 * reaches a bench artifact.
 */
import { solveLevelExact, type SolveMethod } from './solve/index.js';

import { AUTHORED_BOARDS, type AuthoredBoard } from './authored/index.js';

export interface SolveAuthoredOptions {
  /** Restrict to one board by name. Omit to take the whole corpus. */
  boardName?: string;
  /** Per-board wall-clock ceiling. The solver's own default is 300s. */
  timeLimitMs: number;
  /** Print the proven route, needed only to correct a board. */
  showRoute: boolean;
  /** Include boards flagged as pipeline scaffolding. */
  includePlaceholders: boolean;
  /** `'search'` skips the integer program (the notebook's `Method -> "Search"`). */
  method?: 'auto' | 'search' | undefined;
}

export type BoardVerdict =
  /** Stored number proven correct. */
  | 'proven-correct'
  /** Stored number proven wrong: the solver found something shorter. */
  | 'proven-wrong'
  /** Ran out of time. No verdict either way. */
  | 'inconclusive'
  /** The board cannot be finished at all. */
  | 'unsolvable';

export interface BoardReport {
  name: string;
  date: string;
  verdict: BoardVerdict;
  /** Which solver produced the answer, when one did. */
  method: SolveMethod | undefined;
  floor: number;
  storedMoves: number;
  storedOptimalMoves: number;
  /** The solver's best, when it found one. */
  solvedMoves: number | undefined;
  /** The best proven floor on any route, when the solver ran. */
  lowerBound: number | undefined;
  elapsedMs: number;
}

export interface SolveAuthoredReport {
  boards: BoardReport[];
  /** True when every board examined came back `proven-correct`. */
  ok: boolean;
}

/** Boards flagged as scaffolding rather than real puzzles. */
function isPlaceholder(board: AuthoredBoard): boolean {
  return (board as { placeholder?: boolean }).placeholder === true;
}

export async function runSolveAuthored(
  log: (line: string) => void,
  options: SolveAuthoredOptions,
): Promise<SolveAuthoredReport> {
  const selected = AUTHORED_BOARDS.filter((board) => {
    if (options.boardName !== undefined) return board.name === options.boardName;
    return options.includePlaceholders || !isPlaceholder(board);
  });

  if (selected.length === 0) {
    log(
      options.boardName === undefined
        ? 'solve-authored: no boards selected (the corpus holds only placeholders; pass --placeholders)'
        : `solve-authored: no authored board named "${options.boardName}"`,
    );
    return { boards: [], ok: false };
  }

  const boards: BoardReport[] = [];
  for (const board of selected) {
    // A hard board spends minutes inside one attempt. Without this the
    // operator sees nothing between "started" and "gave up", and a slow board
    // is indistinguishable from a hung one. Easy boards make one or two
    // attempts, so this stays quiet where there is nothing to say.
    const startedAt = Date.now();
    const result = await solveLevelExact(board.level, {
      timeLimitMs: options.timeLimitMs,
      ...(options.method === undefined ? {} : { method: options.method }),
      onAttempt: ({ budget, bestWaste, provenWaste }) => {
        log(
          `  [${String(Math.round((Date.now() - startedAt) / 1000)).padStart(5)}s] ${board.name}: ` +
            `trying waste ${budget}; best so far ${bestWaste}, proven at least ${provenWaste}`,
        );
      },
    });

    if (!result.solvable) {
      log(`solve-authored: ${board.name} (${board.date}) UNSOLVABLE -- ${result.reason}`);
      boards.push({
        name: board.name,
        date: board.date,
        // Out of time reads as inconclusive; genuinely unreachable grass is a
        // broken board. The solver distinguishes them in its reason string,
        // and conflating the two would turn a slow board into a false alarm.
        verdict: /cannot be reached/.test(result.reason) ? 'unsolvable' : 'inconclusive',
        floor: 0,
        storedMoves: board.moves,
        storedOptimalMoves: board.optimalMoves,
        method: undefined,
        solvedMoves: undefined,
        lowerBound: undefined,
        elapsedMs: result.elapsedMs,
      });
      continue;
    }

    const verdict: BoardVerdict = !result.optimal
      ? 'inconclusive'
      : result.moves === board.optimalMoves
        ? 'proven-correct'
        : 'proven-wrong';

    boards.push({
      name: board.name,
      date: board.date,
      verdict,
      method: result.method,
      floor: result.floor,
      storedMoves: board.moves,
      storedOptimalMoves: board.optimalMoves,
      solvedMoves: result.moves,
      lowerBound: result.lowerBound,
      elapsedMs: result.elapsedMs,
    });

    const cost = `${result.method}, ${(result.elapsedMs / 1000).toFixed(1)}s`;
    const shape = `floor ${result.floor}, stored ${board.optimalMoves}`;
    if (verdict === 'proven-correct') {
      log(
        `solve-authored: ${board.name} (${board.date}) OK -- ${board.optimalMoves} moves is ` +
          `optimal, proven (${shape}; ${cost})`,
      );
    } else if (verdict === 'proven-wrong') {
      log(
        `solve-authored: ${board.name} (${board.date}) WRONG -- stored ${board.optimalMoves}, ` +
          `true optimum ${result.moves}, ${board.optimalMoves - result.moves} fewer (${shape}; ${cost})`,
      );
      log(
        `  a player finishing in ${result.moves} would beat the stored optimum and trip ` +
          'below-optimal-run. Replace this board\'s route and both move counts before the date.',
      );
      if (options.showRoute) log(`  proven-optimal route: ${result.directions.join('')}`);
    } else {
      log(
        `solve-authored: ${board.name} (${board.date}) INCONCLUSIVE -- best found ${result.moves}, ` +
          `proven floor ${result.lowerBound}; nothing shorter ruled out (${shape}; ${cost})`,
      );
      log(
        `  raise --time-limit-ms, or treat ${board.name} as unproven: anything in ` +
          `[${result.lowerBound}, ${result.moves}] may be the real optimum.`,
      );
    }
  }

  const ok = boards.every((b) => b.verdict === 'proven-correct');
  const counts = boards.reduce<Record<string, number>>((acc, b) => {
    acc[b.verdict] = (acc[b.verdict] ?? 0) + 1;
    return acc;
  }, {});
  log(
    `solve-authored: ${boards.length} board(s) -- ` +
      Object.entries(counts)
        .map(([k, v]) => `${v} ${k}`)
        .join(', '),
  );
  return { boards, ok };
}
