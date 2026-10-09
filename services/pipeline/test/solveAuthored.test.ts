/* `solve-authored`: proving the corpus's stored optimal move counts (#61).
 *
 * The search is tested in game-core (`test/solve.test.ts`) against independent
 * oracles. What is checked HERE is the composed solver and the operator-facing
 * contract, because that is where a wrong call does damage:
 *
 *   - a board whose stored optimum is proven correct reports OK,
 *   - a board whose stored optimum is beatable reports WRONG and fails the
 *     command, since shipping it means a player beats the day's optimum,
 *   - a board no solver could settle reports INCONCLUSIVE and ALSO fails,
 *     because "no verdict" must never read as "proven fine".
 *
 * That last one is the point. Exiting 0 on an unproven board is the single
 * failure mode that would make this command worse than useless: an operator
 * would take a clean exit as a proof it never performed.
 */
import { describe, expect, it } from 'vitest';

import { runSolveAuthored } from '../src/solveAuthored.js';
import { solveLevelExact } from '../src/solve/index.js';
import { AUTHORED_BOARDS } from '../src/authored/index.js';

/** Collect the command's log lines rather than asserting on stdout. */
function capture() {
  const lines: string[] = [];
  return { lines, log: (line: string) => lines.push(line) };
}

const BUDGET_MS = 120_000;

describe('solve-authored over the real corpus', () => {
  for (const name of ['corridor', 'hollow']) {
    it(`proves ${name}, which has a perfect route`, async () => {
      const { lines, log } = capture();
      const report = await runSolveAuthored(log, {
        boardName: name,
        timeLimitMs: BUDGET_MS,
        showRoute: false,
        includePlaceholders: true,
      });
      expect(report.boards).toHaveLength(1);
      const board = report.boards[0]!;
      expect(board.verdict).toBe('proven-correct');
      expect(board.solvedMoves).toBe(board.storedOptimalMoves);
      // A perfect board's optimum IS the floor; if these ever diverge the
      // fixture stopped being the thing this test claims to cover.
      expect(board.solvedMoves).toBe(board.floor);
      expect(report.ok).toBe(true);
      expect(lines.join('\n')).toContain('OK');
    });
  }

  /* The board this whole issue turned on.
   *
   * It is the only authored board that is NOT perfect: floor 122, route 130,
   * so eight moves of the picture are doubling back. Nothing in the repo could
   * tell whether 130 was the true minimum -- the validator only checks that
   * the stored number matches the stored route's length. The depth-first
   * search ran 974 million nodes over fifteen minutes without settling it;
   * the integer program proves it in about two seconds.
   *
   * If this ever reports anything but proven-correct, a real puzzle day is
   * scoring players against a number nobody proved. */
  it('proves the jack-o-lantern, the one board that is not perfect', async () => {
    const { log } = capture();
    const report = await runSolveAuthored(log, {
      boardName: 'jack-o-lantern',
      timeLimitMs: BUDGET_MS,
      showRoute: false,
      includePlaceholders: true,
    });
    const board = report.boards[0]!;
    expect(board.verdict).toBe('proven-correct');
    expect(board.solvedMoves).toBe(130);
    expect(board.lowerBound).toBe(130);
    // The fixture must stay imperfect, or this covers nothing the perfect
    // boards above do not already cover.
    expect(board.floor).toBe(122);
    expect(board.solvedMoves).toBeGreaterThan(board.floor);
    expect(report.ok).toBe(true);
  });

  it('proves every real board in the corpus', async () => {
    const { log } = capture();
    const report = await runSolveAuthored(log, {
      timeLimitMs: BUDGET_MS,
      showRoute: false,
      includePlaceholders: true,
    });
    expect(report.boards).toHaveLength(AUTHORED_BOARDS.length);
    expect(report.boards.length).toBeGreaterThan(0);
    for (const board of report.boards) {
      expect(board.verdict, `${board.name} is not proven`).toBe('proven-correct');
    }
    expect(report.ok).toBe(true);
  });

  it('names a board that is not in the corpus instead of reporting success', async () => {
    const { lines, log } = capture();
    const report = await runSolveAuthored(log, {
      boardName: 'no-such-board',
      timeLimitMs: 1_000,
      showRoute: false,
      includePlaceholders: true,
    });
    expect(report.boards).toHaveLength(0);
    expect(report.ok).toBe(false);
    expect(lines.join('\n')).toContain('no authored board named');
  });

  it('withholds the route unless it is asked for', async () => {
    // A proven route is the answer to the puzzle. It is printed only when an
    // operator needs it to correct a board.
    const { lines, log } = capture();
    await runSolveAuthored(log, {
      boardName: 'hollow',
      timeLimitMs: BUDGET_MS,
      showRoute: false,
      includePlaceholders: true,
    });
    expect(lines.join('\n')).not.toContain('proven-optimal route');
  });
});

describe('the two solvers agree, and either can be used alone', () => {
  /* Both methods are exact, so on any board both can settle they must return
   * the same MOVE COUNT. The routes may differ -- a board can have many
   * optimal routes -- so only the count is compared. A disagreement here means
   * one of the two is wrong, which no single-method test could reveal. */
  it('gives the same optimum with and without the integer program', async () => {
    for (const name of ['corridor', 'hollow']) {
      const board = AUTHORED_BOARDS.find((b) => b.name === name)!;
      const viaIlp = await solveLevelExact(board.level, { timeLimitMs: 60_000 });
      const viaSearch = await solveLevelExact(board.level, {
        timeLimitMs: 60_000,
        method: 'search',
      });
      expect(viaIlp.solvable && viaSearch.solvable).toBe(true);
      if (!viaIlp.solvable || !viaSearch.solvable) return;
      expect(viaIlp.optimal, `${name} unproven via the integer program`).toBe(true);
      expect(viaSearch.optimal, `${name} unproven via the search`).toBe(true);
      expect(viaIlp.moves, `${name}: the two solvers disagree`).toBe(viaSearch.moves);
      // Guard the guard: if `method: 'search'` ever stopped skipping the ILP,
      // this comparison would be the integer program against itself.
      expect(viaSearch.method).toBe('search');
      expect(viaIlp.method).toBe('integer-program');
    }
  });

  it('settles the jack-o-lantern with the integer program, which the search cannot', async () => {
    const board = AUTHORED_BOARDS.find((b) => b.name === 'jack-o-lantern')!;
    const result = await solveLevelExact(board.level, { timeLimitMs: 120_000 });
    expect(result.solvable).toBe(true);
    if (!result.solvable) return;
    expect(result.method).toBe('integer-program');
    expect(result.optimal).toBe(true);
    expect(result.moves).toBe(130);
  });
});

describe('solve-authored treats an unproven board as a failure', () => {
  it('fails the command when no solver can settle the board in time', async () => {
    // A 1ms budget. Either it somehow proves it -- in which case the verdict
    // is a real proof and OK is right -- or it cannot, and the command must
    // NOT report success.
    const { lines, log } = capture();
    const report = await runSolveAuthored(log, {
      boardName: 'jack-o-lantern',
      timeLimitMs: 1,
      showRoute: false,
      includePlaceholders: true,
    });
    expect(report.boards).toHaveLength(1);
    const board = report.boards[0]!;
    if (board.verdict === 'proven-correct') {
      expect(report.ok).toBe(true);
      return;
    }
    expect(['inconclusive', 'unsolvable']).toContain(board.verdict);
    expect(report.ok).toBe(false);
    expect(lines.join('\n')).toMatch(/INCONCLUSIVE|UNSOLVABLE/);
  });

  it('never reports a board as unsolvable merely for being slow', async () => {
    // `unsolvable` must mean unreachable grass. Conflating it with "the clock
    // ran out" would send an operator to redraw art when all they needed was
    // a longer budget.
    const { log } = capture();
    const report = await runSolveAuthored(log, {
      boardName: 'corridor',
      timeLimitMs: BUDGET_MS,
      showRoute: false,
      includePlaceholders: true,
    });
    for (const board of report.boards) {
      expect(board.verdict).not.toBe('unsolvable');
    }
  });
});
