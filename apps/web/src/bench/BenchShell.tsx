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
import { createSignal, For, type Component } from 'solid-js';
import { BENCH_SIZES, DEFAULT_SCENARIO, scenarioToSearch, type Scenario } from './fakeBackend';
import { DEFAULT_PRESET_ID, VIEWPORT_PRESETS, presetById } from './viewports';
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
  const frameSrc = () => `${props.appPath ?? 'app.html'}${scenarioToSearch(scenario())}`;
  const update = (patch: Partial<Scenario>) => setScenario({ ...scenario(), ...patch });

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
                  {option.width}x{option.height}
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
        </div>

        {/* R8. A vetting pass has to name something specific; "the current
            version" is not a thing anyone can check later. */}
        <p class="bench__build" data-testid="bench-build-id">
          Showing <code>{props.buildId}</code>
        </p>
      </header>

      <main class="bench__stage">
        <iframe
          data-testid="bench-frame"
          class="bench__frame"
          title="Mowkoban at the selected viewport"
          src={frameSrc()}
          width={preset().width}
          height={preset().height}
          style={{ width: `${preset().width}px`, height: `${preset().height}px` }}
        />
      </main>
    </div>
  );
};
