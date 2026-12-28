import { Component, input, linkedSignal } from '@angular/core';

/**
 * Un riquadro in cima a una pagina che può arrivare dopo il resto (gli avvisi del Riepilogo, i suggerimenti di
 * Movimenti): se è in ritardo si apre in un quarto di secondo, e la pagina sotto scende piano invece di saltare in
 * basso di colpo (docs/caricamento-senza-scatti.md). Se c'era già all'apertura della pagina, sta lì e basta.
 *
 * L'altezza si anima con una griglia di una riga sola, da 0fr a 1fr: è il modo di arrivare a un'altezza che non si
 * conosce prima (con max-height servirebbe un numero, e un avviso lungo alla fine scatterebbe). Finita l'animazione,
 * la griglia se ne va: resterebbe il taglio delle ombre delle schede.
 */
@Component({
  selector: 'app-late-panel',
  template: `<div><ng-content /></div>`,
  host: { '[class.opening]': 'opening()', '(animationend)': 'opening.set(false)' },
  styles: `
    :host {
      display: block;
    }
    @media (prefers-reduced-motion: no-preference) {
      :host(.opening) {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        grid-template-rows: 1fr;
        animation: late-panel-open 0.28s var(--ease, ease-out);
      }
      :host(.opening) > div {
        display: flow-root; /* anche i margini del contenuto fanno parte dell'altezza da aprire */
        min-height: 0;
        overflow: clip;
      }
    }
    @keyframes late-panel-open {
      from {
        grid-template-rows: 0fr;
        opacity: 0;
      }
    }
  `,
})
export class LatePanel {
  /** Il contenuto è arrivato quando la pagina era già sullo schermo? */
  readonly late = input.required<boolean>();
  protected readonly opening = linkedSignal(() => this.late());
}
