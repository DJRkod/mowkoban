/* U9: the daily attempt flow, parameterized by date so U14's archive can
 * mount it for past days (today is just AttemptFlow with currentPuzzleDate()).
 *
 * State machine (F1/F6):
 *
 *   loading ──result exists──────────────▶ recap (F6)
 *      │
 *      ├──puzzle unavailable─────────────▶ unavailable
 *      ├──stored attempt for the date────▶ active (resume, R26/AE8)
 *      └──otherwise──────────────────────▶ ready (board hidden, R7;
 *                                            how-to-play, R28)
 *   ready ──Start──▶ active ──lawn complete──▶ submitting ──recorded──▶ result
 *                                                  │  ▲                    │
 *                                                  ▼  │ backoff (R30)      ▼
 *                                               retry ─┘             free play (R8)
 *                                                  │
 *                                                  └──non-retryable──▶ rejected
 *                                                                    (free play open)
 *
 * The component owns BoardState and the move list; the Board is pure. Every
 * applied move persists to localStorage, and batches of ~5 are appended to
 * the server attempt (fire-and-forget; a failed batch is retried with the
 * next one). Pre-result UI never shows the optimal count (hidden par).
 */
import {
  Component,
  Match,
  Show,
  Switch,
  createEffect,
  createMemo,
  createSignal,
  onCleanup,
  onMount,
} from 'solid-js';
import {
  applyMove,
  createBoardState,
  isComplete,
  type BoardState,
  type Direction,
  type IllegalReason,
  type Level,
} from '@mowkoban/game-core/engine';
import {
  isBeforeLocalRouteStorage,
  isBetaDate,
  isRouteRecoveryOpen,
  type ScoreSubmitRequest,
  type ScoreSubmitResponse,
} from '@mowkoban/api-contract';
import { Board } from '../board/Board';
import { DIRECTION_WORD, REJECT_WORD } from '../board/announce';
import { legendRow } from '../board/legend';
import { Swatch } from '../board/Swatch';
import {
  fetchPuzzle,
  fetchResult,
  fetchSolution,
  postAttemptMoves,
  postAttemptStart,
  submitScore,
} from './api';
import {
  currentPuzzleDate,
  isBetaNow,
  isCurrentPuzzle,
  isRouteRevealed,
  releaseInstantMs,
} from './date';
import { ClosingSoonNotice, NextPuzzleCountdown, useNowTick } from './NextPuzzle';
import { publishRunActive } from './runPhase';
import { noteFinishedDates } from '../styles/unlock';
import { listableSeasons } from '../styles/themes';
import { RoutePath } from '../board/RoutePath';
import {
  setShowOptimalRoute,
  setShowOwnRoute,
  showOptimalRoute,
  showOwnRoute,
} from '../board/overlays';
import {
  clearAttempt,
  generateAnonId,
  generateAttemptId,
  isFirstVisit,
  loadAttempt,
  loadFinalPose,
  loadOwnRoute,
  markHowToSeen,
  saveAttempt,
  saveFinalPose,
  saveOwnRoute,
  storeAnonId,
  storedAnonId,
  type FinalPose,
  type StoredAttempt,
} from './storage';
import { copyText, formatClock, formatTime, shareCardText, shownScore } from './share';
import { viewHref } from '../router';
import { monthKey } from '../archive/dates';
import { preloadAllThemeArt } from '../styles/themes';
import './attempt.css';

type Phase =
  | 'loading'
  | 'unavailable'
  | 'ready'
  | 'active'
  | 'submitting'
  | 'result'
  | 'rejected'
  | 'recap';

const MOVE_BATCH_SIZE = 5;
const RETRY_BASE_MS = 1000;
const RETRY_CAP_MS = 30000;
/** A puzzle fetch failing this soon after the date's release is treated as
 * skew/propagation rather than an outage, and retried once. */
const NEAR_RELEASE_MS = 60_000;
const PUZZLE_RETRY_MS = 3000;

/* R15: the line that stands where the own-route toggle would, for a signed-in
 * player with no route to draw. Three states, because they differ in what the
 * player can DO about it — the only reason there is more than one.
 *
 * Below LOCAL_ROUTE_STORAGE_START no device anywhere holds a route for the
 * date, so any instruction would send the player hunting for something that
 * cannot exist. Above the floor the route may still be sitting on the browser
 * that played it, so while recovery is open they are told exactly how to bring
 * it across. Once R17 has switched recovery off, that same instruction would
 * be advice that does nothing, so it goes and the plain fact stays.
 *
 * Named module constants rather than inline JSX so the three read side by
 * side: what distinguishes them is one clause, and that is easy to lose. */
const OWN_ROUTE_HINT_NEVER_STORED = "Routes weren't saved yet when you played this one.";
const OWN_ROUTE_HINT_RECOVERABLE =
  'Your route is saved on the device you played on. Open the Archive there while signed in to bring it across.';
const OWN_ROUTE_HINT_STRANDED = 'Your route is saved on the device you played on.';

/** Fields the result screens display; streak arrives once U13 exists. */
interface DisplayResult {
  moves: number;
  optimalMoves: number;
  timeMs: number;
  late: boolean;
  /** Open Beta result — ONLY ever from the server's wire field, never a clock. */
  beta?: boolean;
  streak?: number;
  /** 003: the date's mean over-optimal across all on-time finishers. Absent
   * below the 3-finisher floor, and a genuine 0 is a real value — so every
   * check on this field must be presence, never truthiness. */
  allPlayersAverage?: number;
}

export interface AttemptFlowProps {
  /** The puzzle date (YYYY-MM-DD) this flow plays. */
  date: string;
  /** Client-local date override for the ambient Open Beta line (KTD4: this
   * surface is CLIENT-derived); defaults to `localCalendarDate()`. Tests pass it
   * explicitly so both sides of the boundary are deterministic. */
  today?: string | undefined;
  /** Called whenever a run starts or stops being interruptible.
   *
   * TodayView keys the whole flow on the puzzle date, so a rollover disposes
   * and rebuilds this component. That is fine between runs and destructive
   * during one: a player mid-move would lose the board to the next puzzle's
   * Ready screen. The parent uses this to hold the swap until the run ends. */
  onBusyChange?: (busy: boolean) => void;
  /**
   * Whether a session exists — `undefined` while the caller is still finding
   * out (R21).
   *
   * Three states, not two, and the third is load-bearing. A signed-in
   * player's own route can arrive from the server, so the answer is not
   * settled until that round trip is; an anonymous player's can only come
   * from this device, so it is settled at once. Defaulting the unknown to
   * `false` would paint the anonymous answer and then flip it the moment the
   * session resolved, which is exactly the defect R21 exists to prevent — so
   * the unknown holds the own-route toggle instead.
   *
   * Optional because TodayView deliberately never passes it, and must not
   * start. Every route control — the toggles and U7's absence hint alike —
   * renders only under `finishedRevealed()`, and a date's route reveals only
   * once its SUCCESSOR releases, at which point the date is no longer current.
   * TodayView always mounts with `currentPuzzleDate()`, so that gate is false
   * for its whole life and nothing downstream of this prop can ever paint.
   * Adding a `/me` call there would buy a cold-start round trip for a surface
   * that cannot show the thing it answers about. The archive day branch
   * resolves it instead, where the controls actually render.
   */
  signedIn?: boolean | undefined;
}

export const AttemptFlow: Component<AttemptFlowProps> = (props) => {
  const [phase, setPhase] = createSignal<Phase>('loading');
  /* One shared clock tick for every time-dependent predicate in this flow.
   * Date.now() read inside a tracking scope is not reactive, so predicates
   * built on it go stale the moment they matter — at a boundary. */
  const nowTick = useNowTick();

  /* A run is interruptible only while it is actually being played. Report it
   * up so a release-instant rollover cannot pull the board out mid-move.
   *
   * Two readers, two predicates, on purpose (KTD4). `onBusyChange` guards board
   * DISPOSAL in TodayView, which swaps the date this flow is keyed on, so it must
   * keep the wider `active || submitting` — disposing a submitting board loses the
   * run. `publishRunActive` guards REPAINTING, which loses nothing, so it takes
   * the narrower `active`: trySubmit retries without a ceiling, and the wider
   * predicate there would strand a player on the wrong skin for the session.
   * Publishing rather than lifting also covers archive runs for free — this fires
   * whichever parent mounted the flow, including one passing no onBusyChange. */
  createEffect(() => {
    const ph = phase();
    props.onBusyChange?.(ph === 'active' || ph === 'submitting');
    publishRunActive(ph === 'active');
  });
  onCleanup(() => {
    props.onBusyChange?.(false);
    publishRunActive(false);
  });
  const [level, setLevel] = createSignal<Level | null>(null);
  const [board, setBoard] = createSignal<BoardState | null>(null);
  const [moveCount, setMoveCount] = createSignal(0);
  const [elapsedMs, setElapsedMs] = createSignal(0);
  const [announcement, setAnnouncement] = createSignal('');
  const [displayResult, setDisplayResult] = createSignal<DisplayResult | null>(null);
  const [replaying, setReplaying] = createSignal(false);
  // Finish view: overlay temporarily dismissed to admire the mowed lawn.
  const [viewingBoard, setViewingBoard] = createSignal(false);
  const [copied, setCopied] = createSignal(false);

  // Optimal path for a finished date whose route has been revealed (never
  // shown in Replay). Fetched once, and only when the server can actually
  // answer: the reveal boundary is the successor's release instant, exactly
  // the moment this date left the current-puzzle slot. Gating on the same
  // predicate the server uses means there is no window where a date sits in
  // the archive with a result and a withheld route, so there is no waiting
  // state to render — and no guaranteed-404 request to make.
  const [solution, setSolution] = createSignal<Direction[] | null>(null);
  /* The server's copy of THIS identity's own route for the date, when it holds
   * one (R10). It rides back on the same response as the optimal route, so it
   * costs no request of its own — and arrives on the same schedule, which is
   * why the toggle needs the settled gate below. */
  const [serverOwnRoute, setServerOwnRoute] = createSignal<Direction[] | null>(null);
  /* R21: has the server-sourced half of the own-route answer come back — by
   * ANY road, including a dead one? Set once the fetch resolves, never unset;
   * see ownRouteSettled for why "resolved or failed" is the condition and
   * "resolved with a route" is not. */
  const [solutionSettled, setSolutionSettled] = createSignal(false);
  let solutionRequested = false;
  /* Driven by a ticking signal, not a bare Date.now(): the effect's only other
   * dependencies are phase and props.date, so without this a recap held across
   * its own reveal instant would never fetch. */
  const revealed = () => isRouteRevealed(props.date, nowTick());

  /* R1/R9: the reveal state a FINISHED view was opened with, sampled once.
   *
   * `revealed()` above is re-derived from the ticking clock, and TodayView arms
   * its rollover a second AFTER the release instant — so a daily recap on
   * screen at midnight sat in a window where its own predicate had flipped but
   * nothing had swapped it out yet, repainting to the original lawn and growing
   * route controls for about a second. Sampling makes a mounted finished view
   * incapable of changing, rather than asking two independent schedulers to
   * agree about when.
   *
   * The tiles, the controls and both overlays read this together. Sampling only
   * the lawn would be worse than not sampling at all: both overlay flags
   * default on, so the controls would appear and immediately paint route lines
   * across a board just frozen as mowed — the featureless-board state the
   * original-lawn rule exists to remove.
   *
   * `??=`, never `||=` or a truthiness check: a sampled `false` has to stick,
   * and `||=` would re-evaluate it on every read and silently undo this.
   * Archived mounts sample true (the archive never lists an unrevealed date);
   * daily mounts sample false (TodayView keys this flow on the date, so a
   * rollover builds a fresh component rather than mutating this one).
   *
   * The fetch effect below deliberately stays on live `revealed()`; narrowing
   * it is a separate change. That makes the sampled gate on the overlays
   * load-bearing rather than belt-and-braces: the effect still resolves for a
   * held daily recap and sets `solution()`, so only that gate keeps the gold
   * line off the frozen lawn. A held recap makes one request nothing renders. */
  let sampledRevealed: boolean | undefined;
  const finishedRevealed = (): boolean => (sampledRevealed ??= revealed());

  createEffect(() => {
    const ph = phase();
    if ((ph === 'result' || ph === 'recap') && revealed() && !solutionRequested) {
      solutionRequested = true;
      void fetchSolution(props.date).then((routes) => {
        if (disposed) return;
        if (routes) {
          setSolution(routes.directions);
          if (routes.ownRoute) setServerOwnRoute(routes.ownRoute);
        }
        // A null means the server disagreed that this date is revealed, which
        // a client clock running fast can produce. Un-latch so the next tick
        // retries instead of leaving the route missing for this whole mount.
        else solutionRequested = false;
        /* Settled LAST, and on both roads out of the branch.
         *
         * Last, because these writes are not batched: each setter runs its
         * subscribers synchronously, and this one is what opens the gate that
         * makes ownRoute decide and latch. Announcing "settled" before writing
         * the route it settles would have the memo read a serverOwnRoute that
         * is still null, latch the device's copy, and ignore the server's
         * answer for the rest of the mount. Three tests fail on that ordering.
         *
         * Both roads, because the gate asks whether the round trip is OVER,
         * not whether it worked (R21). Setting this only in the success arm
         * would hold the toggle for the whole life of a mount whose network is
         * down, hiding a local route that needs no network at all. */
        setSolutionSettled(true);
      });
    }
  });

  /** The mower's position on a completed board: the stored FinalPose, i.e. the
   * position/facing of the most recent completing move on this device —
   * written by the official finish AND by replay completions, so "Back to
   * result" after a replay keeps the mower where that replay ended. Without a
   * pose (played on another device) it falls back to the start.
   *
   * Which LAWN sits under it is finishedBoard's decision, just below. */
  const storedPose = (): FinalPose | null => {
    const lvl = level();
    const pose = loadFinalPose(props.date);
    if (!lvl || !pose) return null;
    const inBounds =
      pose.row >= 0 && pose.row < lvl.size.rows && pose.col >= 0 && pose.col < lvl.size.cols;
    return inBounds ? pose : null;
  };

  const finishedBoard = (): BoardState | null => {
    const lvl = level();
    if (!lvl) return null;
    const pose = storedPose();
    /* R5/KTD4: a revealed date shows the lawn as it was SET, not as it was
     * left. A finished board is uniformly mowed and therefore featureless, so
     * a route drawn across it passes over nothing the player can see — which
     * is the whole reason the annotations were hard to read.
     *
     * The original lawn wins over the live played board too, so an archive run
     * someone has just completed and an archive result someone is revisiting
     * render identically. The cost is real and deliberate: finishing an
     * ARCHIVE run no longer ends on a mown lawn. The daily puzzle, which is
     * never revealed at finish time, keeps that beat untouched.
     *
     * Gated on finishedRevealed(), the reveal state sampled when this view
     * first painted — not on solution(), which arrives from the network moments
     * later (gating tiles on the fetch would paint the mowed lawn first and
     * visibly flip it), and not on live revealed(), which would repaint a board
     * the player is already looking at. */
    const base = finishedRevealed()
      ? createBoardState(lvl)
      : (board() ?? {
          ...createBoardState(lvl),
          grid: createBoardState(lvl).grid.map((row) =>
            row.map((tile) => (tile === 'Rock' ? tile : 'Mowed')),
          ),
        });
    return pose ? { ...base, player: { row: pose.row, col: pose.col } } : base;
  };

  /** The facing to show on a completed board: the final move's direction. */
  const finishedFacing = (): Direction => storedPose()?.facing ?? 'D';

  /* R21: can the own-route answer still change?
   *
   * `ownRoute` below had ONE input while routes lived only on this device: a
   * synchronous localStorage read that was already correct the first time the
   * memo ran. Nothing could arrive later, so nothing needed to wait. Two of
   * its three inputs are now asynchronous, and the branch that was safe
   * because it could not be wrong before the data landed is the one this gate
   * exists to hold shut.
   *
   * Settled when:
   *   - the sign-in state is KNOWN. `undefined` is not "anonymous"; it is the
   *     caller still asking. Reading it as anonymous paints the device answer
   *     and flips it a moment later, and R21 is precisely about not doing
   *     that.
   *   - and, for a signed-in viewer only, the solution request is OVER.
   *     An anonymous viewer's answer cannot come from the server, so waiting
   *     on the network would make a purely local route hostage to a round
   *     trip it does not need.
   *
   * "Over" means resolved OR failed, and the distinction is the whole point.
   * fetchSolution folds network error, non-2xx and a bodyless 200 into one
   * null (api.ts), and the effect above deliberately un-latches on null so the
   * next tick retries — so a gate that waited for a non-null solution would
   * NEVER open on a failing network, and would hide a perfectly good local
   * route behind it. That is strictly worse than the behaviour this replaces,
   * which read localStorage and never touched the network at all.
   *
   * Latched, in the manner of sampledRevealed above and for the same reason:
   * settled is a one-way door. A later sign-out, or a retry that comes back
   * empty, must not pull a toggle back off a board the player is looking at. */
  let sampledSettled = false;
  const ownRouteSettled = createMemo((): boolean => {
    if (sampledSettled) return true;
    const signedIn = props.signedIn;
    if (signedIn === undefined) return false;
    if (signedIn && !solutionSettled()) return false;
    sampledSettled = true;
    return true;
  });

  /* R10/R13/KTD2: the player's own route for this date, or null when there is
   * nothing trustworthy to draw.
   *
   * The server's copy wins when there is one, so a player who signs in on a
   * new phone sees the route they actually walked rather than nothing (R10).
   * The device's copy is the fallback, and remains the ONLY source for an
   * anonymous player and for every date recorded before routes followed
   * accounts. Reading it is not recovery, so R17's window does not reach it:
   * this keeps working after recovery has closed forever.
   *
   * The length check is the guard, not a formality, and it applies to
   * whichever source supplied the route (R13) — a server copy is no more
   * trustworthy here than a local one, since both are claims about a run this
   * screen is displaying a score for. A route whose move count disagrees with
   * the recorded result did not produce that result, so drawing it would put a
   * line of one length beside a score of another. That covers routes written
   * by an older format, a half-written entry, and any path KTD1 did not
   * foresee. A presence check would render all of them. The check runs AFTER
   * the source is chosen rather than as part of choosing: a server route that
   * fails it is a contradiction to be shown nothing about, not an invitation
   * to go looking for a second opinion on the same run.
   *
   * Null is also the honest answer for a result recorded in another browser
   * and never uploaded. R8 hides the toggle in that case rather than offering
   * one that does nothing.
   *
   * DECIDED ONCE, then latched for the life of the mount — the same rule the
   * lawn under it follows, and for the same reason. CONCEPTS.md's Recap entry:
   * "Deciding at first paint rather than tracking the reveal instant live is
   * what keeps a recap stable: a view already on screen when its date reveals
   * keeps the board it opened with, along with its annotations and their
   * controls, until the next puzzle replaces it. So the tiles never change
   * under a player who is already looking at them." A drawn route IS one of
   * those annotations, so it is covered by that sentence and not merely by
   * R21 — which catches only the flip that happens before anything is drawn.
   *
   * The late flip this closes is real: the effect above un-latches on a failed
   * fetch and retries, so a mount that settled on the device's copy over a
   * dead network would swap in the server's the moment the network returned —
   * after the player has had time to start reading the line, which is worse
   * than flipping at paint, not better. The two sources disagree only where a
   * shared browser holds a route the server attributes elsewhere, which this
   * plan already accepts as residue; a reload gets the server's answer. A
   * stable view is worth more than a rare late correction.
   *
   * Latched by wrapper object, not by the route itself: a decided "no route"
   * has to stick too, or the toggle (and U7's hint beside it) would appear
   * mid-view on the same retry. Nothing is latched until every input is
   * present — this memo runs eagerly at setup, where displayResult is still
   * null, and latching THAT would leave the board permanently bare. */
  let sampledOwnRoute: { route: Direction[] | null } | undefined;
  const ownRoute = createMemo((): Direction[] | null => {
    if (sampledOwnRoute) return sampledOwnRoute.route;
    if (!finishedRevealed()) return null;
    if (!ownRouteSettled()) return null;
    const result = displayResult();
    if (!result) return null;
    const stored = serverOwnRoute() ?? loadOwnRoute(props.date);
    const decided = !stored || stored.length !== result.moves ? null : stored;
    sampledOwnRoute = { route: decided };
    return decided;
  });

  /* R14/R15/R16/R21: which absence line to show, or none.
   *
   * NOT latched, and deliberately so — it needs no latch of its own. Every
   * input that could change late is `ownRoute`'s, and that memo is already
   * sampled once per mount including its decided "no route". So this reads a
   * frozen answer and cannot flip behind the toggle's back; a second latch
   * here would be a second thing to keep in step with the first.
   *
   * Reading `ownRoute()` is what forces that decision and freezes it, so the
   * order below matters: the settled gate is checked FIRST, or an unsettled
   * mount would latch a "no route" the moment this ran.
   *
   * `props.signedIn !== true`, not `!props.signedIn`: `undefined` is the
   * caller still asking (R21) and false is anonymous (R16). Neither shows a
   * line, but they are not the same state and the gate above already turns
   * `undefined` away, so this is the anonymous case alone.
   *
   * The window is read from `currentPuzzleDate()` — the same clock and the
   * same helper recovery itself uses (routeRecovery.ts) — so the sentence
   * offering the Archive route cannot appear on a day the scan would refuse
   * to run. Read once, non-reactively, like the rest of this view's decisions:
   * a mount held across the window's final midnight keeps the words it opened
   * with rather than rewriting them under the reader. */
  const ownRouteHint = (): string | undefined => {
    if (!finishedRevealed()) return undefined;
    if (!ownRouteSettled()) return undefined;
    if (props.signedIn !== true) return undefined;
    if (!displayResult()) return undefined;
    if (ownRoute()) return undefined;
    /* The floor is a fact about WHEN THE RESULT WAS RECORDED; `props.date` is
     * the puzzle's own date, which is a different thing. They agree for an
     * on-time result — one recorded inside its own window, by definition —
     * and part company for a LATE one, which is an archive run made on some
     * later day that may well be after local route storage shipped. Keyed on
     * the date alone, a pre-floor archive replay is told its route was never
     * saved while the route sits on the device that is asking.
     *
     * The two possible errors are not symmetric. Reading RECOVERABLE when the
     * route truly never existed costs the player one look at another device.
     * Reading NEVER_STORED when it does exist tells them to stop looking for
     * something they still have, and nothing later corrects it.
     *
     * So the floor now applies only where it can be trusted. A genuine
     * day-after late submission made before the floor falls through to the
     * recoverable wording, which is the smaller and self-correcting mistake. */
    if (isBeforeLocalRouteStorage(props.date) && !displayResult()!.late) {
      return OWN_ROUTE_HINT_NEVER_STORED;
    }
    return isRouteRecoveryOpen(currentPuzzleDate())
      ? OWN_ROUTE_HINT_RECOVERABLE
      : OWN_ROUTE_HINT_STRANDED;
  };

  // Non-reactive attempt bookkeeping.
  let moves: Direction[] = [];
  let attemptId = '';
  let startedAtEpochMs = 0;
  let sentCount = 0;
  let batchInFlight = false;
  let finalElapsedMs = 0;
  let clockInterval: ReturnType<typeof setInterval> | undefined;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false;
  /** One quiet retry for a near-release puzzle fetch; see NEAR_RELEASE_MS. */
  let puzzleRetried = false;

  onCleanup(() => {
    disposed = true;
    clearInterval(clockInterval);
    clearTimeout(retryTimer);
  });

  const startClock = () => {
    const tick = () => setElapsedMs(Date.now() - startedAtEpochMs);
    tick();
    clockInterval = setInterval(tick, 250);
  };

  // ---- landing: completed-day check FIRST, so a finished day never
  // resurrects as an active attempt (plan, U9 approach). --------------------
  async function load() {
    const [result, lvl] = await Promise.all([
      fetchResult(props.date),
      fetchPuzzle(props.date).catch(() => null),
    ]);
    if (disposed) return;
    if (result) {
      clearAttempt(props.date); // any stale in-progress state is void
      setDisplayResult({
        moves: result.moves,
        optimalMoves: result.optimalMoves,
        timeMs: result.timeMs,
        late: result.late,
        ...betaOf(result),
        ...streakOf(result),
        ...averageOf(result),
      });
      if (lvl) setLevel(lvl);
      setPhase('recap');
      return;
    }
    if (!lvl) {
      /* A fetch that fails just after a release is very likely clock skew or
       * CDN propagation rather than a real outage: the edge gate is exact, so a
       * device a few seconds fast asks before CloudFront will serve. Retry once
       * quietly instead of showing "check your connection" for a puzzle that is
       * about to exist. */
      const sinceRelease = Date.now() - releaseInstantMs(props.date);
      if (sinceRelease >= 0 && sinceRelease < NEAR_RELEASE_MS && !puzzleRetried) {
        puzzleRetried = true;
        setTimeout(() => {
          if (!disposed) void load();
        }, PUZZLE_RETRY_MS);
        return;
      }
      setPhase('unavailable');
      return;
    }
    setLevel(lvl);
    const stored = loadAttempt(props.date);
    if (stored) {
      resume(lvl, stored);
    } else {
      setPhase('ready');
    }
  }
  onMount(() => {
    // Warm the sprite cache for EVERY theme before the board can render: on a
    // fresh day the player reads the Ready screen while art fetches, and a
    // resumed session lands straight on the active board — either way, a
    // mid-attempt theme switch must never fetch cold sprites while the clock
    // runs (R9). The module once-flag makes duplicate calls free.
    preloadAllThemeArt();
    void load();
  });

  /** The streak spread, exactOptionalPropertyTypes-safe (omitted when absent). */
  function streakOf(value: { streak?: number }): { streak?: number } {
    return typeof value.streak === 'number' ? { streak: value.streak } : {};
  }

  /** The beta spread, same convention: recorded-outcome beta status comes
   * ONLY from the server's wire field (KTD4) — never a client clock. */
  function betaOf(value: { beta?: boolean }): { beta?: boolean } {
    return value.beta === true ? { beta: true } : {};
  }

  /** The all-player-average spread (003), same convention.
   *
   * `typeof === 'number'`, NOT truthiness: 0 is a legitimate value meaning
   * every on-time finisher hit optimal, and a `value.allPlayersAverage ? ...`
   * test would drop exactly that case.
   *
   * This exists because `displayResult` is built at THREE sites — recap on
   * load, the already-played fallback, and fresh submit — each a literal
   * mapping that silently drops any field it does not name. Adding the field
   * to the type and the renderer alone would leave it permanently undefined on
   * the recap screen, so F3 would never show the figure and nothing would
   * error. All three call this. */
  function averageOf(value: { allPlayersAverage?: number }): { allPlayersAverage?: number } {
    return typeof value.allPlayersAverage === 'number'
      ? { allPlayersAverage: value.allPlayersAverage }
      : {};
  }

  /** The Ready-screen beta line is about THIS PUZZLE, not the reader's date.
   *
   * It sits above the Start button and reads as a statement about the run being
   * started, so it keys on the played date. Keying it to the local calendar
   * (as the topbar badge correctly does) went wrong west of Central: at 22:30
   * Pacific on 2026-08-16 the current puzzle is already 2026-08-17, an official
   * date, while the reader's calendar still says the 16th — so the screen
   * promised a beta run and the recap then correctly reported an official one.
   * `props.today` still overrides, for tests that pin both sides. */
  const betaNow = () => (props.today !== undefined ? isBetaNow(props.today) : isBetaDate(props.date));

  // ---- start / resume -----------------------------------------------------
  function start() {
    const lvl = level();
    if (!lvl) return;
    attemptId = generateAttemptId();
    startedAtEpochMs = Date.now();
    moves = [];
    sentCount = 0;
    setBoard(createBoardState(lvl));
    setMoveCount(0);
    persist();
    postAttemptStart({ date: props.date, attemptId });
    startClock();
    setPhase('active');
  }

  /** R26: restore from the last persisted move; wall-clock elapsed includes
   * the closed interval. A partially recoverable move list resumes from the
   * last legal persisted move. */
  function resume(lvl: Level, stored: StoredAttempt) {
    let state = createBoardState(lvl);
    const applied: Direction[] = [];
    for (const direction of stored.moves) {
      const result = applyMove(lvl, state, direction);
      if (!result.legal) break;
      state = result.state;
      applied.push(direction);
    }
    attemptId = stored.attemptId;
    startedAtEpochMs = stored.startedAtEpochMs;
    moves = applied;
    // Don't resend what the server may already hold; batches restart from here.
    sentCount = applied.length;
    setBoard(state);
    setMoveCount(applied.length);
    startClock();
    setPhase('active');
    if (isComplete(state.grid)) {
      finish();
    }
  }

  // ---- the attempt itself -------------------------------------------------
  function persist() {
    saveAttempt({
      date: props.date,
      attemptId,
      moves: [...moves],
      startedAtEpochMs,
      lastSavedAt: Date.now(),
    });
  }

  /** Batch unsent moves to the server (~every 5; a failed batch just rides
   * along with the next one). Fire-and-forget. */
  function flushMoves(force: boolean) {
    if (batchInFlight) return;
    const unsent = moves.slice(sentCount);
    if (unsent.length === 0 || (!force && unsent.length < MOVE_BATCH_SIZE)) return;
    batchInFlight = true;
    void postAttemptMoves({ date: props.date, attemptId, moves: unsent }).then((ok) => {
      batchInFlight = false;
      if (ok) sentCount += unsent.length;
    });
  }

  const onMove = (direction: Direction) => {
    const lvl = level();
    const state = board();
    if (phase() !== 'active' || !lvl || !state) return;
    const result = applyMove(lvl, state, direction);
    if (!result.legal) return;
    setBoard(result.state);
    moves.push(direction);
    setMoveCount(moves.length);
    persist();
    flushMoves(false);
    if (isComplete(result.state.grid)) {
      setAnnouncement('lawn complete');
      finish();
    } else {
      setAnnouncement(`moved ${DIRECTION_WORD[direction]}`);
    }
  };

  const onRejected = (reason: IllegalReason) => {
    setAnnouncement(REJECT_WORD[reason]);
  };

  // ---- submission (R30): retry indefinitely on retryable failures ---------
  function finish() {
    finalElapsedMs = Date.now() - startedAtEpochMs;
    clearInterval(clockInterval);
    setElapsedMs(finalElapsedMs);
    // Remember where (and which way) the mower ended, so completed-board
    // views keep it on the finishing cell after the attempt is cleared.
    const finalState = board();
    const lastMove = moves[moves.length - 1];
    if (finalState && lastMove) {
      saveFinalPose(props.date, { ...finalState.player, facing: lastMove });
    }
    flushMoves(true);
    setPhase('submitting');
    // Mint the anonymous id client-side BEFORE the first submit so a
    // lost-response retry carries the SAME identity (no duplicate minting).
    // A server-returned anonId still overwrites this one (see recorded()).
    let anonId = storedAnonId();
    if (!anonId) {
      anonId = generateAnonId();
      storeAnonId(anonId);
    }
    const request: ScoreSubmitRequest = {
      date: props.date,
      attemptId,
      directions: [...moves],
      clientElapsedMs: finalElapsedMs,
      anonId,
    };
    void trySubmit(request, RETRY_BASE_MS);
  }

  async function trySubmit(request: ScoreSubmitRequest, delayMs: number) {
    const outcome = await submitScore(request);
    /* R3/R10: the DURABLE half of a recorded outcome runs before the disposed
     * guard. The server has recorded this run; whether anyone is still watching
     * decides what to render, not what to persist. Without this a component
     * unmounted between request and response — navigating off an archive day
     * while a submit backs off — lost the route for a result that exists, with
     * no recovery path.
     *
     * `clearAttempt` travels with the route write because the two were one
     * statement block: a stored route beside a resumable attempt record is a
     * state this codebase has never produced, and a resumed run would overwrite
     * the FinalPose the stored route is drawn against.
     *
     * `storeAnonId` deliberately stays inside recorded(): it is pre-existing,
     * untested at disposal, and nothing here depends on it. */
    if (outcome.kind === 'recorded') {
      clearAttempt(props.date);
      saveOwnRoute(props.date, [...moves]);
      /* Finishing IS the unlock (R24). Recorded here rather than waiting for the
       * next boot's server read, so an archive run completed months later offers
       * the theme from that moment (F4) — and so it works with no network at all
       * beyond the submission that just succeeded. Late counts the same, which is
       * why nothing here looks at the outcome's `late` flag. */
      noteFinishedDates([{ date: props.date }], listableSeasons());
      if (disposed) return;
      recorded(outcome.result);
      return;
    }
    if (disposed) return;
    if (outcome.kind === 'rejected') {
      clearAttempt(props.date);
      if (outcome.error.code === 'already-played') {
        // A stored result exists for this identity — show it truthfully as
        // the recap instead of claiming the day has no official result.
        const result = await fetchResult(props.date);
        if (disposed) return;
        if (result) {
          setDisplayResult({
            moves: result.moves,
            optimalMoves: result.optimalMoves,
            timeMs: result.timeMs,
            late: result.late,
            ...betaOf(result),
            ...streakOf(result),
            ...averageOf(result),
          });
          setPhase('recap');
          return;
        }
      }
      // Terminal: honest not-recorded state; the day keeps no official result.
      setPhase('rejected');
    } else {
      retryTimer = setTimeout(() => {
        void trySubmit(request, Math.min(delayMs * 2, RETRY_CAP_MS));
      }, delayMs);
    }
  }

  /* Reached only from trySubmit's recorded branch, and only when the flow is
   * still mounted. The durable writes (clearAttempt, saveOwnRoute) happen at
   * that call site instead, ahead of the disposed guard — see the comment
   * there. What stays here is the part that only matters to a live view.
   *
   * The route is written on a RECORDED outcome and nowhere else. finish() is
   * where the move list is complete and legal, which makes it the tempting
   * site and the wrong one: a completed run whose submit comes back
   * `already-played` never becomes this date's result, so the recap that then
   * renders belongs to an earlier run — possibly another device, a different
   * move count — and would be drawn under a route the score contradicts.
   * Idempotent resubmission is safe for the same reason it is idempotent: the
   * server returns this attempt's own stored result. */
  function recorded(result: ScoreSubmitResponse) {
    if (result.anonId) storeAnonId(result.anonId);
    setDisplayResult({
      moves: result.moves,
      optimalMoves: result.optimalMoves,
      timeMs: result.timeMs,
      late: result.late,
      ...betaOf(result),
      ...streakOf(result),
      ...averageOf(result),
    });
    setPhase('result');
  }

  // ---- share card (R13) ---------------------------------------------------
  async function copyShareCard() {
    const r = displayResult();
    if (!r) return;
    const ok = await copyText(
      shareCardText(props.date, shownScore(r.moves, r.optimalMoves).over, r.timeMs, r.streak),
    );
    setCopied(ok);
  }

  // ---- screens ------------------------------------------------------------
  const ReadyScreen: Component = () => {
    const firstVisit = isFirstVisit();
    onMount(() => markHowToSeen());
    return (
      <section data-testid="attempt-ready" class="attempt__ready">
        <p class="attempt__date">{props.date}</p>
        <p>Today's lawn is waiting. Mow it as efficiently as possible.</p>
        <Show when={betaNow()}>
          <p class="attempt__beta">
            Open Beta. Results before Monday 17 Aug don't count toward streaks or history.
          </p>
        </Show>
        {/* R28: reachable always, auto-expanded on a browser's first-ever
            visit; viewing it never starts the clock. */}
        <details class="attempt__howto" open={firstVisit}>
          <summary>How to play</summary>
          {/* Each rule that names a board element shows it, in the active
              theme's own art (board/legend.ts). The swatches are aria-hidden:
              the rule beside them already says what they are. */}
          <ul class="attempt__howto-rules">
            <li>
              <span class="attempt__howto-art">
                <Swatch row={legendRow('grass')} />
              </span>
              <span>Move onto regular grass to mow it.</span>
            </li>
            <li>
              <span class="attempt__howto-art">
                <Swatch row={legendRow('tallgrass')} />
              </span>
              <span>Tall grass takes two passes.</span>
            </li>
            <li>
              <span class="attempt__howto-art">
                <Swatch row={legendRow('rock')} />
                <Swatch row={legendRow('fence')} />
              </span>
              <span>Rocks and fences block your way.</span>
            </li>
            <li>
              <span class="attempt__howto-art" />
              <span>New puzzle at midnight central time every day.</span>
            </li>
          </ul>
          {/* The tutorial is a separate route, so opening it leaves the Ready
              screen without ever starting the clock (R28 holds). */}
          <p class="attempt__howto-tutorial">
            <a href={viewHref('tutorial')}>Tutorial</a>
          </p>
        </details>
        {/* Only on the live puzzle. The archive mounts this same flow for past
            dates, where a ticking "next puzzle" clock belongs to nothing on
            screen — the exact noise KTD8 kept it off the topbar to avoid. */}
        <Show when={isCurrentPuzzle(props.date, nowTick())}>
          <NextPuzzleCountdown />
        </Show>
        <div class="actions">
          <button type="button" onClick={start}>
            Start
          </button>
        </div>
      </section>
    );
  };

  /* Where the recap's "Archive" link goes (R7).
   *
   * The recap is shared: the archive mounts it for a past date, and Today
   * mounts it for the current puzzle once a result exists. Only the first has
   * a month to return to — on Today "Archive" means the Archive itself, and a
   * month there would send the player to a page they never came from.
   *
   * `isCurrentPuzzle(props.date, nowTick())` is the same discriminator the
   * countdown and the closing notice already use in this file, and it
   * partitions the two mount sites exactly: ArchiveView only opens day mode
   * for a param strictly before `currentPuzzleDate()`, and TodayView always
   * mounts `currentPuzzleDate()`. Through `nowTick()` so a recap held across a
   * release instant follows the date it is now about, rather than freezing the
   * answer it was mounted with.
   *
   * The month comes from the date's own text (`monthKey`), never from a parsed
   * Date — see dates.ts: a parsed key files every first-of-month under the
   * month before it for any viewer west of UTC. */
  const archiveHref = () =>
    isCurrentPuzzle(props.date, nowTick())
      ? viewHref('archive')
      : `${viewHref('archive')}/${monthKey(props.date)}`;

  const ResultSummary: Component<{ testid: string; onViewBoard?: () => void }> = (p) => {
    const r = () => displayResult()!;
    // Both figures clamped together, so a run that beat the stored optimum
    // cannot render `+-1 ... optimal 130`. See shownScore in ./share.
    const shown = () => shownScore(r().moves, r().optimalMoves);
    return (
      <section data-testid={p.testid} class="attempt__result">
        <p class="attempt__date">{props.date}</p>
        <p class="attempt__score">
          <strong>+{shown().over}</strong> {r().moves} moves · optimal{' '}
          {shown().optimal}
        </p>
        <p>Time {formatTime(r().timeMs)}</p>
        {/* Beta note ONLY from the server's wire field; when both beta and
            late are true, the beta note wins (lateness is moot for a result
            that never counts). */}
        <Show
          when={r().beta}
          fallback={
            <Show when={r().late}>
              <p class="attempt__late">Recorded outside the daily window. This one counts as late.</p>
            </Show>
          }
        >
          <p class="attempt__beta">Beta result. It won't count toward streaks or history.</p>
        </Show>
        {/* Streak slot: filled once U13's streak arrives in the response. */}
        <span data-slot="streak">
          <Show when={typeof r().streak === 'number'}>🔥 {r().streak}</Show>
        </span>
        {/* 003: how everyone else did. LABELLED, not bare (KTD10) — a lone
            `+0.5` sitting beside the player's own `+2` reads as a second
            personal statistic, which is the one misreading that makes this
            worse than absent.

            NOT "today": CONCEPTS.md retires unqualified "today" as ambiguous
            (the current puzzle and the viewer's local date diverge every
            evening west of Central), and this component is what the ARCHIVE
            mounts for past dates, so it would caption a weeks-old puzzle.
            Still pinned by a test.

            The label named its population until 2026-08-25 ("Everyone who
            finished on time") and now names the statistic instead. A
            deliberate trade, not a regression: the figure still covers
            ON-TIME finishers only — late finishers do play and do see this
            same recap, with the "counts as late" line directly above, and
            contribute nothing to it — so the label is now silent about the
            population rather than describing it. CONCEPTS.md "All-player
            average" stays the definition of record.

            The whole element lives INSIDE the Show, unlike the streak slot
            above. Copying that always-render-the-wrapper shape would emit a
            new empty <span> on every pre-deploy date, breaking the claim that
            a date without the figure renders byte-identically to before this
            shipped (AE6/R7).

            `typeof === 'number'`, never truthiness: 0 means everyone hit
            optimal and must render as +0.0. */}
        <Show when={typeof r().allPlayersAverage === 'number'}>
          <p data-slot="all-players-average" class="attempt__average">
            Average above optimal: <strong>+{r().allPlayersAverage!.toFixed(1)}</strong>
          </p>
        </Show>
        <div class="actions">
          <button type="button" onClick={() => void copyShareCard()}>
            {copied() ? 'Copied!' : 'Copy share card'}
          </button>
          <Show when={level()}>
            <button type="button" onClick={() => setReplaying(true)}>
              Replay
            </button>
          </Show>
          <Show when={p.onViewBoard}>
            <button type="button" onClick={() => p.onViewBoard?.()}>
              View board
            </button>
          </Show>
        </div>
        <Show when={p.testid === 'attempt-recap'}>
          <p class="attempt__links">
            <a href={archiveHref()}>Archive</a>{' '}
            {/* No month on the Leaderboard link, and not an oversight: that
                view carries no date in its route at all (its only param is an
                invite token) and always ranks the current puzzle, so there is
                no month page to return to. An archive day's own standings are
                reached from the list row's disclosure, not from here. If the
                view ever grows paged state, it joins the line above. */}
            <a href={viewHref('leaderboard')}>Leaderboard</a>
          </p>
        </Show>
      </section>
    );
  };

  return (
    <div class="attempt">
      <Switch>
        <Match when={phase() === 'loading'}>
          <p>Loading…</p>
        </Match>
        <Match when={phase() === 'unavailable'}>
          <p>Couldn't load the puzzle for {props.date}. Check your connection.</p>
          <div class="actions">
            <button
              type="button"
              onClick={() => {
                setPhase('loading');
                void load();
              }}
            >
              Try again
            </button>
          </div>
        </Match>
        <Match when={phase() === 'ready'}>
          <ReadyScreen />
        </Match>
        <Match when={phase() === 'active' || phase() === 'submitting'}>
          <section data-testid="attempt-active" class="attempt__active">
            <p class="attempt__date">{props.date}</p>
            {/* Only meaningful while this date is the live puzzle; an archive
                run is already recording late and has nothing to race. */}
            <Show when={isCurrentPuzzle(props.date, nowTick())}>
              <ClosingSoonNotice />
            </Show>
            <div class="attempt__hud">
              <span data-testid="attempt-clock">{formatClock(elapsedMs())}</span>
              <span data-testid="attempt-moves">
                {moveCount()} {moveCount() === 1 ? 'move' : 'moves'}
              </span>
            </div>
            <Board
              level={level()!}
              state={board()!}
              onMove={onMove}
              onRejected={onRejected}
              announcement={announcement()}
              disabled={phase() === 'submitting'}
              arrows
            />
            <Show when={phase() === 'submitting'}>
              <p role="status" class="attempt__saving">
                Saving your run…
              </p>
            </Show>
          </section>
        </Match>
        {/* Finished day: the lawn STAYS on screen with the score floating
            over it; Replay swaps the view to an undo-friendly practice run.
            Both keep the active view's date + HUD header.

            The board does RESIZE across that transition, and this comment used
            to claim it never did. Measured on the shipped layout: unchanged at
            412x915 (388px, where the lawn is width-limited on both sides of
            the transition), 307 -> 441px at 375x667, and 231 -> 149px at
            667x375. The direction depends on the viewport because the lawn is
            sized from the space left over — the recap drops the arrow pad,
            which returns height, and adds the next-puzzle countdown, which
            takes some back.

            Left as-is deliberately. Holding the size steady would mean
            reserving the pad's footprint on a surface that has no pad, and the
            recap's chrome differs by more than the pad alone, so an exact
            reservation is not reachable anyway — it would be a gap shaped like
            a control that is not there. What the player needs across the
            transition is that their lawn is still in front of them, which is
            what the test pins. */}
        <Match when={phase() === 'result' || phase() === 'recap'}>
          <Show
            when={replaying() && level()}
            fallback={
              <Show when={finishedBoard()} fallback={<ResultSummary testid={phase() === 'recap' ? 'attempt-recap' : 'attempt-result'} />}>
                {/* Its own class, not the live board's. This surface renders no
                    pad and cannot be played; borrowing `attempt__active` made
                    the viewport pin treat it as a playing surface. It still
                    shares the flex-column shape — see attempt.css. */}
                <section class="attempt__finished">
                  <p class="attempt__date">{props.date}</p>
                  <div class="attempt__hud">
                    <span>{formatClock(displayResult()?.timeMs ?? 0)}</span>
                    <span>
                      {displayResult()?.moves} {displayResult()?.moves === 1 ? 'move' : 'moves'}
                    </span>
                  </div>
                  <div
                    class="attempt__finish"
                    classList={{ 'attempt__finish--viewing': viewingBoard() }}
                  >
                    <Board
                      level={level()!}
                      state={finishedBoard()!}
                      initialFacing={finishedFacing()}
                      onMove={() => {}}
                      disabled
                      overlay={
                        /* Own route FIRST in document order: both overlays
                           share a z-index, so the later element paints on top
                           and the optimal route stays the one you see where
                           the two agree (R9/AE7). */
                        <Show when={finishedRevealed()}>
                          <Show when={showOwnRoute() && ownRoute()}>
                            <RoutePath
                              level={level()!}
                              directions={ownRoute()!}
                              variant="own"
                            />
                          </Show>
                          {/* The optimal overlay needs the sampled gate of its
                              own: solution() is set by an effect still keyed to
                              live revealed(), so without this a recap held
                              across its reveal instant paints a gold line over
                              the lawn the sample just froze as mowed. */}
                          <Show when={showOptimalRoute() && solution()}>
                            <RoutePath
                              level={level()!}
                              directions={solution()!}
                              variant="optimal"
                            />
                          </Show>
                        </Show>
                      }
                    />
                    <Show
                      when={!viewingBoard()}
                      fallback={
                        <div class="actions">
                          <button type="button" onClick={() => setViewingBoard(false)}>
                            Show result
                          </button>
                        </div>
                      }
                    >
                      {/* Clicking the backdrop (anywhere outside the card) is
                          the same as "View board". */}
                      <div
                        class="attempt__overlay"
                        onClick={(e) => {
                          if (e.target === e.currentTarget) setViewingBoard(true);
                        }}
                      >
                        <ResultSummary
                          testid={phase() === 'recap' ? 'attempt-recap' : 'attempt-result'}
                          onViewBoard={() => setViewingBoard(true)}
                        />
                      </div>
                    </Show>
                  </div>
                  {/* The annotation controls, below the board where the route
                      note already sat, so the note reads as their caption.
                      Gated on finishedRevealed() — the same sampled state as
                      the lawn — so a board with nothing to annotate shows no
                      controls at all, and a view opened before its reveal never
                      grows them mid-life.

                      The own-route toggle is ABSENT, not disabled, when this
                      device holds no route for the date (R8): a disabled
                      switch invites the player to work out how to enable it,
                      and there is nothing they can do. */}
                  <Show when={finishedRevealed()}>
                    <div class="attempt__routes" data-testid="route-controls">
                      <label class="attempt__routetoggle attempt__routetoggle--optimal">
                        <input
                          type="checkbox"
                          checked={showOptimalRoute()}
                          onChange={(e) => setShowOptimalRoute(e.currentTarget.checked)}
                        />
                        Optimal route
                      </label>
                      <Show when={ownRoute()}>
                        <label class="attempt__routetoggle attempt__routetoggle--own">
                          <input
                            type="checkbox"
                            checked={showOwnRoute()}
                            onChange={(e) => setShowOwnRoute(e.currentTarget.checked)}
                          />
                          Your route
                        </label>
                      </Show>
                      {/* R15: in the toggle's own slot, inside the same row, so
                          the controls region keeps its shape whether the route
                          is there or not. Never both: this renders only when
                          ownRoute() is null, which is exactly when the toggle
                          above does not. */}
                      <Show when={ownRouteHint()}>
                        {(text) => (
                          <p class="attempt__routehint" data-testid="own-route-hint">
                            {text()}
                          </p>
                        )}
                      </Show>
                    </div>
                    {/* R4: "one optimal route", not "the". A level can have
                        several routes at the minimal move count; the line draws
                        the one the generator recorded. */}
                    <Show when={showOptimalRoute() && solution()}>
                      <p class="attempt__pathnote">One optimal route is shown.</p>
                    </Show>
                  </Show>
                  <Show when={isCurrentPuzzle(props.date, nowTick())}>
                    <NextPuzzleCountdown />
                  </Show>
                </section>
              </Show>
            }
          >
            <Replay
              date={props.date}
              level={level()!}
              optimalMoves={displayResult()?.optimalMoves}
              onBack={() => setReplaying(false)}
              onComplete={(pose) => saveFinalPose(props.date, pose)}
            />
          </Show>
        </Match>
        <Match when={phase() === 'rejected'}>
          <section data-testid="attempt-rejected" class="attempt__rejected">
            <p role="alert">
              This run couldn't be recorded. Today keeps no official result. You can still
              replay the board below.
            </p>
          </section>
          {/* The player has already seen the board — no spoiler risk. */}
          <Show when={level()}>
            <Replay
              date={props.date}
              level={level()!}
              onComplete={(pose) => saveFinalPose(props.date, pose)}
            />
          </Show>
        </Match>
      </Switch>
    </div>
  );
};

/** R8: replay the same board, visibly unscored — and WITH undo (button or Z),
 * so perfectionists can hunt the optimal route. No persistence, no submission.
 * The "not scored" notice lives in the top bar's mode slot, and the header
 * matches the active view (date + HUD) so the board doesn't reflow.
 * `optimalMoves` is provided only when a recorded result already revealed par
 * (the rejected path keeps par hidden — no official result exists). */
const Replay: Component<{
  date: string;
  level: Level;
  optimalMoves?: number | undefined;
  onBack?: () => void;
  /** Fired on every lawn completion with the completing move's pose, so the
   * flow can remember where the mower last finished (FinalPose). */
  onComplete?: (pose: FinalPose) => void;
}> = (props) => {
  // Full state history: index 0 is the fresh lawn, the last entry is current.
  const [history, setHistory] = createSignal<BoardState[]>([createBoardState(props.level)]);
  const [announcement, setAnnouncement] = createSignal('');
  // Completion card dismissed to look at the lawn; any move brings it back.
  const [peeking, setPeeking] = createSignal(false);
  const state = () => history()[history().length - 1]!;
  const count = () => history().length - 1;
  const complete = () => isComplete(state().grid);
  const cardShown = () => complete() && !peeking();

  const setModeSlot = (text: string) => {
    const slot = document.querySelector('[data-slot="mode"]');
    if (slot) slot.textContent = text;
  };

  const onMove = (direction: Direction) => {
    const result = applyMove(props.level, state(), direction);
    if (!result.legal) return;
    // A FRESH completion re-opens the card; wasted moves made while peeking
    // at an already-complete lawn don't yank it back.
    const fresh = !complete();
    if (fresh) setPeeking(false);
    setHistory((h) => [...h, result.state]);
    if (isComplete(result.state.grid)) {
      setAnnouncement('lawn complete');
      if (fresh) props.onComplete?.({ ...result.state.player, facing: direction });
    } else {
      setAnnouncement(`moved ${DIRECTION_WORD[direction]}`);
    }
  };

  const undo = () => {
    if (count() === 0) return;
    setPeeking(false);
    setHistory((h) => h.slice(0, -1));
    setAnnouncement('move undone');
  };

  const restart = () => {
    setPeeking(false);
    setHistory([createBoardState(props.level)]);
    setAnnouncement('board reset');
  };

  // Z = undo (same input guards as the Board's arrow/WASD listener).
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'z' && event.key !== 'Z') return;
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
      return;
    }
    event.preventDefault();
    undo();
  };
  onMount(() => {
    window.addEventListener('keydown', onKeyDown);
    setModeSlot('Replay (not scored)');
  });
  onCleanup(() => {
    window.removeEventListener('keydown', onKeyDown);
    setModeSlot('');
  });

  return (
    <section data-testid="attempt-replay" class="attempt__replay">
      <p class="attempt__date">{props.date}</p>
      <div class="attempt__hud">
        <span>
          {count()} {count() === 1 ? 'move' : 'moves'}
        </span>
        <Show when={complete()}>
          <span>lawn complete (not scored)</span>
        </Show>
      </div>
      <div class="attempt__finish" classList={{ 'attempt__finish--viewing': !cardShown() }}>
        <Board
          level={props.level}
          state={state()}
          onMove={onMove}
          onRejected={(reason) => setAnnouncement(REJECT_WORD[reason])}
          announcement={announcement()}
          disabled={cardShown()}
          arrows
        />
        <Show when={cardShown()}>
          <div
            class="attempt__overlay"
            onClick={(e) => {
              if (e.target === e.currentTarget) setPeeking(true);
            }}
          >
            <section data-testid="replay-complete" class="attempt__result">
              <p class="attempt__score">
                Lawn complete in <strong>{count()}</strong> {count() === 1 ? 'move' : 'moves'}
              </p>
              <Show when={typeof props.optimalMoves === 'number'}>
                <p>
                  {/* `<=`, not `===`. A practice run CAN come in under the
                      stored optimum on a hand-authored board, and replay is
                      where that actually happens -- undo and restart are
                      allowed here, so this is the surface a player hunting a
                      shorter route uses. With `===` such a run fell to the
                      else-branch and read `+-1 over optimal 3` beneath a lower
                      move count -- the else-branch is never clamped, so the
                      negative reached the screen raw. Matching or beating the
                      best route is the same achievement. */}
                  {/* "Perfect mow" is gone, and this was the only place the
                      product said it. On a hand-authored board the best
                      possible route can step on grass it has already cut, so
                      calling a matched optimum perfect would be false on
                      exactly the boards this copy is most likely to appear on.
                      "Optimal route" is true on every board and matches the
                      tutorial's existing wording. */}
                  {count() <= props.optimalMoves!
                    ? 'Optimal route. 🏆'
                    : `+${count() - props.optimalMoves!} over optimal ${props.optimalMoves}`}
                </p>
              </Show>
              <p class="attempt__unscored">Not scored. Undo or restart to keep tinkering.</p>
              <div class="actions">
                <button type="button" onClick={() => setPeeking(true)}>
                  View board
                </button>
              </div>
            </section>
          </div>
        </Show>
      </div>
      <div class="actions">
        <button type="button" onClick={undo} disabled={count() === 0}>
          Undo (Z)
        </button>
        <button type="button" onClick={restart}>
          Restart
        </button>
        <Show when={props.onBack}>
          <button type="button" onClick={() => props.onBack?.()}>
            Back to result
          </button>
        </Show>
      </div>
    </section>
  );
};
