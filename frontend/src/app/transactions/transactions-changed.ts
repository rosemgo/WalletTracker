import { Injectable, signal } from '@angular/core';

import { MerchantRef } from '../api/models';

/** Un esercente che ha cambiato gruppo: la chiave di prima, e la chiave e il nome di adesso. */
export interface Renamed {
  from: string;
  to: MerchantRef;
}

/**
 * Un "segnale" condiviso tra il dettaglio di un movimento e l'elenco (docs/37, parte E): quando il dettaglio cambia
 * qualcosa (categoria, tipo, nota), l'elenco accanto si ricarica. Sul PC si vedono insieme; sul telefono l'elenco è
 * già aggiornato quando ci si torna.
 */
@Injectable({ providedIn: 'root' })
export class TransactionsChanged {
  /** Cresce di uno a ogni cambiamento: chi lo legge in un `effect` viene richiamato. */
  readonly version = signal(0);

  /** Un esercente chiesto dal dettaglio ("Tutti i movimenti di questo esercente"): l'elenco mostra solo lui. */
  readonly merchant = signal<MerchantRef | null>(null);

  /**
   * L'esercente appena unito a un altro dalla scheda (o di nuovo separato), e come si chiama adesso: se l'elenco sta
   * mostrando proprio lui, ne prende il nome nuovo. Null se il cambiamento è un altro.
   */
  renamed: Renamed | null = null;

  notify(renamed: Renamed | null = null): void {
    this.renamed = renamed;
    this.version.update((v) => v + 1);
  }

  /** Un oggetto nuovo a ogni richiesta: anche lo stesso esercente chiesto di nuovo fa ripartire l'elenco. */
  showMerchant(merchant: MerchantRef): void {
    this.merchant.set({ ...merchant });
  }
}
