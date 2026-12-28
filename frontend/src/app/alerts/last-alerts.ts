import { Injectable, signal } from '@angular/core';

import { Alert } from '../api/models';

/**
 * Gli ultimi avvisi arrivati. Il pannello nasce e muore con il Riepilogo: tornandoci, senza questi ripartirebbe vuoto e
 * a ogni visita spingerebbe giù la pagina all'arrivo degli avvisi (docs/caricamento-senza-scatti.md). Così invece li
 * mostra subito, e intanto chiede quelli nuovi.
 */
@Injectable({ providedIn: 'root' })
export class LastAlerts {
  readonly alerts = signal<Alert[]>([]);
}
