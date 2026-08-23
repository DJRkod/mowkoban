/* One board element, drawn at swatch size.
 *
 * Built from the board's own classes so the active theme styles it with no
 * lookup here (see legend.ts note 1). A fence needs two cells: it lives on the
 * edge BETWEEN tiles, which one cell cannot show.
 *
 * Always `aria-hidden`. Every surface that renders a swatch names the thing in
 * adjacent prose, so announcing the art too would only repeat it.
 */
import { Component, Match, Switch } from 'solid-js';
import { tileClass } from '../styles/tiles';
import type { LegendRow } from './legend';
import './swatch.css';

export const Swatch: Component<{ row: LegendRow }> = (props) => (
  <Switch>
    <Match when={props.row.swatch === 'tile'}>
      <div class="swatch" data-legend={props.row.id} aria-hidden="true">
        <div class={props.row.className} />
      </div>
    </Match>
    <Match when={props.row.swatch === 'player'}>
      <div class="swatch" data-legend={props.row.id} aria-hidden="true">
        <div class={tileClass('mowed')} />
        <div class={props.row.className} />
      </div>
    </Match>
    <Match when={props.row.swatch === 'fence'}>
      <div class="swatch swatch--pair" data-legend={props.row.id} aria-hidden="true">
        <div class={tileClass('grass')} />
        <div class={tileClass('grass')} />
        {/* Exactly how Board.tsx draws a fence: the near-edge half on each of
            the two cells, meeting on the shared grid line. */}
        <div
          class={`${props.row.className} board__fence--right`}
          style={{ top: '0%', left: '0%' }}
        />
        <div
          class={`${props.row.className} board__fence--left`}
          style={{ top: '0%', left: '50%' }}
        />
      </div>
    </Match>
  </Switch>
);
