/**
 * Bank pipeline CLI (U5). Plain process.argv subcommands:
 *
 *   tsx src/cli.ts generate       [--count N] [--seed N] [--size N] [--dry-run]
 *   tsx src/cli.ts assign-calendar [--years X] [--start YYYY-MM-DD] [--dry-run]
 *   tsx src/cli.ts publish        [--start YYYY-MM-DD] [--dry-run]
 *   tsx src/cli.ts verify         [--start YYYY-MM-DD] [--dry-run]
 *   tsx src/cli.ts depth-report   [--min-days N] [--dry-run]
 *   tsx src/cli.ts recalibrate    [--dry-run --min-results N --today YYYY-MM-DD]
 *   tsx src/cli.ts reassign-calendar [--today YYYY-MM-DD] [--dry-run]
 *   tsx src/cli.ts solve-authored  [--board NAME] [--time-limit-ms N]
 *                                  [--show-route] [--placeholders] [--search-only]
 *   tsx src/cli.ts all            (generate -> assign -> publish -> verify -> depth)
 *
 * With flags but no subcommand (the Verification Contract gate:
 * `pnpm --filter @mowkoban/pipeline run generate -- --dry-run --count 60
 * --years 0.1`), --dry-run implies `all`: the full pipeline against
 * shared in-memory fakes, printing what would happen. `--dry-run` swaps
 * the injected AWS clients for the in-memory fakes; command logic is
 * identical either way (clients are always injected, never constructed
 * inside logic). EXCEPTION: for `reassign-calendar`, --dry-run is the
 * command's own read-only mode over the REAL clients (the KTD4 pre-flight
 * gate must inspect the production table, not a fake). Flags: --table and
 * --bucket override the real targets.
 */
import { runAssignCalendar } from './assign.js';
import { runDepthReport } from './depth.js';
import type { PipelineDeps } from './deps.js';
import { runGenerate } from './generate.js';
import { realDeps } from './handler.js';
import { isoDateUTC } from './layout.js';
import { runPublish, runVerify } from './publish.js';
import { REAL_CLIENT_DRY_RUN, REWRITE_FLAGS, USAGE } from './commands.js';
import { runReassignCalendar } from './reassign.js';
import { runRefreshCalendar } from './refresh.js';
import { runAuthoredCalendar } from './authoredCalendar.js';
import { runSolveAuthored } from './solveAuthored.js';
import { MIN_RESULTS_DEFAULT, runRecalibrate, type RecalibrateDeps } from './recalibrate/index.js';

interface Flags {
  dryRun: boolean;
  count: number;
  seed: number;
  years: number;
  start: string;
  minDays: number;
  minResults: number;
  today: string;
  table: string | undefined;
  bucket: string | undefined;
  /** generate only: restrict to one square size's profiles (6..16). Not the
   * S3 --bucket override. */
  size: number | undefined;
  /** place-authored only: the calendar date to act on. */
  date: string | undefined;
  /** place-authored only: which corpus board to place. Omit to withdraw. */
  board: string | undefined;
  /** solve-authored only: per-board wall-clock ceiling for the solver. */
  timeLimitMs: number;
  /** solve-authored only: print a proven route (the puzzle's answer). */
  showRoute: boolean;
  /** solve-authored only: include boards flagged as scaffolding. */
  placeholders: boolean;
  /** solve-authored only: skip the integer program (notebook `Method -> "Search"`). */
  searchOnly: boolean;
}

function parseArgs(argv: string[]): {
  command: string | undefined;
  flags: Flags;
  seen: Set<string>;
} {
  let command: string | undefined;
  const seen = new Set<string>();
  const flags: Flags = {
    dryRun: false,
    count: 1200,
    seed: 20260814,
    years: 3,
    start: isoDateUTC(new Date()),
    minDays: 180,
    minResults: MIN_RESULTS_DEFAULT,
    today: isoDateUTC(new Date()),
    date: undefined,
    board: undefined,
    table: undefined,
    bucket: undefined,
    size: undefined,
    // The solver's own default, matching the notebook's TimeConstraint -> 300.
    timeLimitMs: 300_000,
    showRoute: false,
    placeholders: false,
    searchOnly: false,
  };
  const args = [...argv];
  while (args.length > 0) {
    const arg = args.shift()!;
    const next = (): string => {
      const value = args.shift();
      if (value === undefined) throw new Error(`${arg} needs a value`);
      return value;
    };
    if (arg === '--') continue; // pnpm forwards the separator itself
    if (arg.startsWith('--')) seen.add(arg);
    if (arg === '--dry-run') flags.dryRun = true;
    else if (arg === '--count') flags.count = Number(next());
    else if (arg === '--seed') flags.seed = Number(next());
    else if (arg === '--years') flags.years = Number(next());
    else if (arg === '--start') flags.start = next();
    else if (arg === '--min-days') flags.minDays = Number(next());
    else if (arg === '--min-results') flags.minResults = Number(next());
    else if (arg === '--today') flags.today = next();
    else if (arg === '--date') flags.date = next();
    else if (arg === '--board') flags.board = next();
    else if (arg === '--table') flags.table = next();
    else if (arg === '--bucket') flags.bucket = next();
    else if (arg === '--size') flags.size = Number(next());
    else if (arg === '--time-limit-ms') flags.timeLimitMs = Number(next());
    else if (arg === '--show-route') flags.showRoute = true;
    else if (arg === '--placeholders') flags.placeholders = true;
    else if (arg === '--search-only') flags.searchOnly = true;
    else if (!arg.startsWith('-') && command === undefined) command = arg;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return { command, flags, seen };
}

async function makeDeps(flags: Flags): Promise<PipelineDeps> {
  if (flags.dryRun) {
    // In-memory fakes of the narrow client surfaces (same modules the
    // test suite injects); nothing leaves the process.
    const [{ FakeBankTable }, { FakePuzzleBucket }] = await Promise.all([
      import('../test/fakes/dynamo.js'),
      import('../test/fakes/s3.js'),
    ]);
    return {
      bank: new FakeBankTable(),
      tableName: flags.table ?? 'dry-run-bank',
      s3: new FakePuzzleBucket(),
      bucketName: flags.bucket ?? 'dry-run-puzzles',
      log: (line) => console.log(line),
    };
  }
  const deps = realDeps();
  if (flags.table !== undefined) deps.tableName = flags.table;
  if (flags.bucket !== undefined) deps.bucketName = flags.bucket;
  return deps;
}

/**
 * Recalibrate needs one extra client surface (the counters table). With
 * --dry-run the counters fake is injected alongside the other fakes;
 * otherwise the bank's DocumentClient serves both tables.
 */
async function makeRecalibrateDeps(flags: Flags, deps: PipelineDeps): Promise<RecalibrateDeps> {
  if (flags.dryRun) {
    const { FakeCountersTable } = await import('../test/fakes/counters.js');
    return { ...deps, counters: new FakeCountersTable(), countersTableName: 'dry-run-counters' };
  }
  return {
    ...deps,
    counters: deps.bank,
    countersTableName: process.env['COUNTERS_TABLE'] ?? 'mowkoban-counters',
  };
}

// Command tables live in commands.ts so they are reachable from tests —
// this module runs main() on import.

async function main(): Promise<number> {
  const { command: parsed, flags, seen } = parseArgs(process.argv.slice(2));
  // Flags-only invocation: --dry-run implies the full pipeline.
  const command = parsed ?? (flags.dryRun ? 'all' : undefined);
  if (command === undefined) {
    console.error(USAGE);
    return 1;
  }
  if (REAL_CLIENT_DRY_RUN.has(command)) {
    // The neighboring bank commands all take --start etc.; warn instead of
    // silently ignoring a flag this command does not consume.
    const consumed = new Set(REWRITE_FLAGS);
    for (const flag of seen) {
      if (!consumed.has(flag)) {
        console.error(`warning: ${command} ignores ${flag} (it takes --today, --dry-run, --table)`);
      }
    }
  }
  // For the calendar-rewrite commands, --dry-run is the command's own
  // read-only mode over the real clients (KTD4 pre-flight gate) — never
  // the fake swap, which would report zeros over an empty table and
  // manufacture confidence right before a destructive step.
  const deps = REAL_CLIENT_DRY_RUN.has(command)
    ? await makeDeps({ ...flags, dryRun: false })
    : await makeDeps(flags);
  const days = Math.max(1, Math.round(flags.years * 365.25));
  if (flags.dryRun) {
    console.log(
      `[dry-run] table=${deps.tableName} bucket=${deps.bucketName} start=${flags.start} ` +
        `count=${flags.count} days=${days}`,
    );
  }

  let failed = false;
  const doGenerate = async () => {
    const report = await runGenerate(deps, {
      count: flags.count,
      baseSeed: flags.seed,
      ...(flags.size !== undefined ? { onlySize: flags.size } : {}),
    });
    for (const rejection of report.rejected) {
      console.log(`  rejected seed=${rejection.seed}: ${rejection.issues.join('; ')}`);
    }
  };
  const doAssign = async () => {
    const report = await runAssignCalendar(deps, { startDate: flags.start, days });
    if (report.shortages.length > 0) failed = true;
  };
  const doPublish = async () => {
    await runPublish(deps, { today: flags.start });
  };
  const doVerify = async () => {
    const report = await runVerify(deps, { today: flags.start });
    if (report.gaps.length > 0) failed = true;
  };
  const doDepth = async () => {
    const report = await runDepthReport(deps, { today: flags.start, thresholdDays: flags.minDays });
    if (!report.ok) failed = true;
  };

  switch (command) {
    case 'generate':
      await doGenerate();
      break;
    case 'assign-calendar':
      await doAssign();
      break;
    case 'publish':
      await doPublish();
      await doVerify();
      break;
    case 'verify':
      await doVerify();
      break;
    case 'depth-report':
      await doDepth();
      break;
    case 'recalibrate': {
      const recalDeps = await makeRecalibrateDeps(flags, deps);
      await runRecalibrate(recalDeps, {
        today: flags.today,
        dryRun: flags.dryRun,
        minResults: flags.minResults,
      });
      break;
    }
    case 'reassign-calendar': {
      const report = await runReassignCalendar(deps, {
        today: flags.today,
        dryRun: flags.dryRun,
      });
      if (report.shortages.length > 0) failed = true;
      break;
    }
    case 'refresh-calendar': {
      const report = await runRefreshCalendar(deps, {
        today: flags.today,
        dryRun: flags.dryRun,
      });
      if (report.shortages.length > 0) failed = true;
      break;
    }
    case 'place-authored': {
      if (flags.date === undefined) {
        deps.log('place-authored needs --date YYYY-MM-DD');
        failed = true;
        break;
      }
      const report = await runAuthoredCalendar(deps, {
        date: flags.date,
        ...(flags.board === undefined ? {} : { boardName: flags.board }),
        action: flags.board === undefined ? 'withdraw' : 'place',
      });
      // Every refusal is a real decision the operator needs to see as a
      // failure, not a line in a log they might skim past.
      if (report.outcome.startsWith('refused')) failed = true;
      break;
    }
    case 'solve-authored': {
      // No AWS client is touched: the corpus is in the repo and the solver is
      // local, so this is the one command that runs with no credentials.
      const report = await runSolveAuthored(deps.log, {
        ...(flags.board === undefined ? {} : { boardName: flags.board }),
        timeLimitMs: flags.timeLimitMs,
        showRoute: flags.showRoute,
        includePlaceholders: flags.placeholders,
        ...(flags.searchOnly ? { method: 'search' as const } : {}),
      });
      // Anything short of a proven-correct board fails. An inconclusive run is
      // not a pass: the whole point is to produce a verdict, and exiting 0
      // without one reads exactly like a clean proof.
      if (!report.ok) failed = true;
      break;
    }
    case 'all': {
      await doGenerate();
      await doAssign();
      await doPublish();
      await doVerify();
      // In an `all` run the calendar is only `days` deep by design; report
      // depth against the smaller of the flag and what was just assigned.
      const threshold = Math.min(flags.minDays, days);
      const report = await runDepthReport(deps, { today: flags.start, thresholdDays: threshold });
      if (!report.ok) failed = true;
      break;
    }
    default:
      console.error(`Unknown command: ${command}\n${USAGE}`);
      return 1;
  }
  return failed ? 1 : 0;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (err) => {
    console.error(err);
    process.exitCode = 1;
  },
);
