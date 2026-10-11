/* U5: the page the Owner uses to vet a change.
 *
 * A control bar and a frame. The frame is the load-bearing part: it gives the
 * app a genuine viewport, so orientation, viewport height, dynamic viewport
 * units and container queries all resolve against the chosen dimensions. A
 * CSS-scaled preview would have rendered the desktop layout at reduced size
 * and looked entirely convincing while being wrong. (That failure is written
 * up in proxy-holds-while-the-property-fails.md, which is banked on the
 * feat/mobile-arrow-pad branch and reaches docs/solutions/ when it merges.)
 *
 * Scenario changes reload the frame rather than mutating it, because the app
 * boots from its data: there is no way to hand a running app a different
 * board.
 */
import { createSignal, For, onCleanup, onMount, type Component } from 'solid-js';
import { BENCH_SIZES, DEFAULT_SCENARIO, scenarioToSearch, type Scenario } from './fakeBackend';
import { DEFAULT_PRESET_ID, VIEWPORT_PRESETS, isNative, presetById } from './viewports';
import './bench.css';

export interface BenchShellProps {
  /** Branch and commit of the build being shown, or a marker when unknown. */
  buildId: string;
  /** Document the frame loads. Overridable for tests. */
  appPath?: string;
}

export const BenchShell: Component<BenchShellProps> = (props) => {
  const [presetId, setPresetId] = createSignal(DEFAULT_PRESET_ID);
  const [scenario, setScenario] = createSignal<Scenario>(DEFAULT_SCENARIO);

  const preset = () => presetById(presetId());
  /* The build id rides along in the frame's URL, and it is load-bearing.
   *
   * The frame is a SEPARATE document with its own cache entry, created by
   * script rather than by the shell's own markup — so a hard reload of the
   * shell does not reliably bypass the cache for it. A scenario's query string
   * is otherwise stable (`?size=6&played=0&signedIn=1&archive=0`), which means
   * the default scenario resolves to the same URL forever and a browser that
   * cached it once can keep serving that copy after a publish.
   *
   * That is not hypothetical: it showed a current build id in this header
   * around a framed app from a previous build, and the picker it was supposed
   * to be demonstrating was missing. Changing any control appeared to fix it,
   * because that changes the query string and so misses the cache — which made
   * it look like a bug in whatever the control did.
   *
   * `Cache-Control: no-store` on /test/* (infra) stops NEW responses being
   * stored; it cannot evict what a browser already holds. This does, for every
   * reader, without anyone having to know to clear anything: a new build is a
   * new URL. `scenarioFromSearch` reads only the keys it knows, so the extra
   * parameter is inert in the app. */
  const frameSrc = () =>
    `${props.appPath ?? 'app.html'}${scenarioToSearch(scenario())}` +
    `&build=${encodeURIComponent(props.buildId)}`;
  const update = (patch: Partial<Scenario>) => setScenario({ ...scenario(), ...patch });

  /* The frame's REAL size, read back from layout rather than assumed from the
   * preset. On the native preset there is no nominal number to show, and on a
   * fixed preset this is what catches the frame not actually being the size
   * its label claims. */
  const [measured, setMeasured] = createSignal<{ w: number; h: number } | null>(null);
  let frame: HTMLIFrameElement | undefined;

  onMount(() => {
    if (!frame) return;
    /* clientWidth/Height, not getBoundingClientRect: the rect is the BORDER
     * box, and the frame has a 1px border, so it read 450x923 for a 448x921
     * preset. The number that matters is the content box -- the viewport the
     * framed app actually gets, which is what window.innerWidth reports inside
     * it. A readout two pixels off is a small lie, but it is still a lie about
     * the one measurement this page exists to give. */
    const read = () => {
      setMeasured({ w: frame!.clientWidth, h: frame!.clientHeight });
    };
    read();
    /* ResizeObserver is the precise signal, but it is absent in jsdom and in
     * older engines. Falling back to window resize keeps the readout working
     * rather than throwing on mount and taking the whole shell with it. */
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', read);
      onCleanup(() => window.removeEventListener('resize', read));
      return;
    }
    const observer = new ResizeObserver(read);
    observer.observe(frame);
    onCleanup(() => observer.disconnect());
  });

  return (
    <div class="bench" data-testid="bench">
      <header class="bench__bar">
        <div class="bench__group" role="group" aria-label="Viewport">
          <For each={VIEWPORT_PRESETS}>
            {(option) => (
              <button
                type="button"
                data-testid={`preset-${option.id}`}
                class="bench__chip"
                aria-pressed={presetId() === option.id}
                onClick={() => setPresetId(option.id)}
              >
                {option.label}
                <span class="bench__dim">
                  {isNative(option) ? 'fills the window' : `${option.width}x${option.height}`}
                </span>
              </button>
            )}
          </For>
        </div>

        <div class="bench__group" role="group" aria-label="Board size">
          <label class="bench__field">
            Board
            <select
              data-testid="scenario-size"
              value={String(scenario().size)}
              onChange={(event) => update({ size: Number(event.currentTarget.value) })}
            >
              <For each={BENCH_SIZES}>
                {(size) => (
                  <option value={String(size)}>
                    {size}x{size}
                  </option>
                )}
              </For>
            </select>
          </label>

          <label class="bench__field">
            <input
              type="checkbox"
              data-testid="scenario-played"
              checked={scenario().played}
              onChange={(event) => update({ played: event.currentTarget.checked })}
            />
            Already played
          </label>

          <label class="bench__field">
            <input
              type="checkbox"
              data-testid="scenario-signed-in"
              checked={scenario().signedIn}
              onChange={(event) => update({ signedIn: event.currentTarget.checked })}
            />
            Signed in
          </label>

          {/* Its own toggle rather than a side effect of "Already played":
              that one is about today, and today is the one date the archive
              list never shows. Vetting a past-day surface needs past days. */}
          <label class="bench__field">
            <input
              type="checkbox"
              data-testid="scenario-archive"
              checked={scenario().archive}
              onChange={(event) => update({ archive: event.currentTarget.checked })}
            />
            Archive history
          </label>
        </div>

        {/* R8. A vetting pass has to name something specific; "the current
            version" is not a thing anyone can check later. */}
        {/* The measured frame size, not the preset's label. A nominal number
            beside a frame that is not that size is the confident wrong answer
            this whole design exists to avoid. */}
        <p class="bench__build" data-testid="bench-build-id">
          <span data-testid="bench-measured">
            {measured() && measured()!.w > 0
              ? `${measured()!.w}x${measured()!.h}`
              : 'measuring'}
          </span>{' '}
          &middot; showing <code>{props.buildId}</code>
        </p>
      </header>

      <main class="bench__stage" classList={{ 'bench__stage--native': isNative(preset()) }}>
        <iframe
          ref={frame}
          data-testid="bench-frame"
          class="bench__frame"
          classList={{ 'bench__frame--native': isNative(preset()) }}
          title="Mowkoban at the selected viewport"
          src={frameSrc()}
          {...(isNative(preset()) ? {} : { width: preset().width, height: preset().height })}
          style={
            isNative(preset())
              ? {}
              : { width: `${preset().width}px`, height: `${preset().height}px` }
          }
        />
      </main>
    </div>
  );
};
