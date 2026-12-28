import {
  Component,
  ElementRef,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { Observable, defer } from 'rxjs';

import { MerchantItem, MerchantRef, MerchantUnion as Union, Merchants } from '../api/models';
import { WalletApi } from '../api/wallet-api';
import { ReadablePipe, readable } from '../text/readable';
import { plural } from '../text/plural';

/** Che cosa è cambiato: la pagina ricarica i suoi dati e, insieme, mostra la frase con "Annulla". */
export interface MerchantChange {
  merchant: MerchantRef; // l'esercente guardato, dopo: unendolo a un altro prende la chiave e il nome dell'altro
  text: string; // "«Chiosco Gino» ora si conta con «Bar da Gino»."
  undo: Observable<unknown> | null; // null: non c'è niente da annullare con un tocco
}

/** Le parole più corte non dicono che due nomi si somigliano ("DA", "DI", "S"). */
const MIN_SIMILAR_WORD = 3;

/**
 * "Unisci o separa esercenti" (docs/esercenti-uniti.md): un pulsante e il suo foglio. Si sceglie con quale esercente
 * contare quello guardato; in cima quelli già uniti, da separare, e i nomi che si somigliano. Lo usano la scheda di un
 * movimento e l'elenco dei movimenti di un esercente.
 */
@Component({
  selector: 'app-merchant-union',
  imports: [ReadablePipe],
  templateUrl: './merchant-union.html',
})
export class MerchantUnion {
  private readonly api = inject(WalletApi);

  readonly merchant = input.required<MerchantRef>();
  readonly changed = output<MerchantChange>();

  /** Gli esercenti: null = il foglio è chiuso. Si apre quando sono arrivati, già pieno (caricamento-senza-scatti.md). */
  protected readonly data = signal<Merchants | null>(null);
  protected readonly search = signal('');
  protected readonly error = signal<string | null>(null);
  /** Sta partendo un'unione o una separazione: un secondo tocco non ne fa partire un'altra. */
  protected readonly busy = signal(false);

  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  protected readonly title = computed(
    () => $localize`Unisci «${readable(this.merchant().name)}:name:» con…`,
  );

  /** Gli esercenti già uniti a questo. */
  protected readonly unions = computed(
    () => this.data()?.unions.filter((u) => u.groupKey === this.merchant().key) ?? [],
  );

  /** Gli altri: prima quelli che hanno una parola in comune con questo, poi tutti; filtrati dalla ricerca. */
  protected readonly sections = computed(() => {
    const mine = this.merchant();
    const search = this.search().trim().toLowerCase();
    const others = (this.data()?.merchants ?? []).filter(
      (m) => m.key !== mine.key && m.name.toLowerCase().includes(search),
    );
    const words = new Set(wordsOf(mine));
    const similar = others.filter((m) => wordsOf(m).some((w) => words.has(w)));
    const rest = others.filter((m) => !similar.includes(m));
    return [
      { title: $localize`Nomi che si somigliano`, items: similar },
      { title: $localize`Tutti gli esercenti`, items: rest },
    ].filter((s) => s.items.length > 0);
  });

  constructor() {
    // Il foglio è un <dialog>, aperto e chiuso seguendo i dati (come quello della categoria).
    effect(() => {
      const dialog = this.dialog().nativeElement;
      if (this.data() !== null && !dialog.open) {
        dialog.showModal?.();
      } else if (this.data() === null && dialog.open) {
        dialog.close();
      }
    });
  }

  protected movements(m: MerchantItem): string {
    return plural(m.movements, {
      one: $localize`1 movimento`,
      other: $localize`${m.movements}:count: movimenti`,
    });
  }

  open(): void {
    this.error.set(null);
    this.api.merchants().subscribe({
      next: (data) => {
        this.search.set('');
        this.data.set(data);
      },
      error: () =>
        this.error.set($localize`Impossibile caricare gli esercenti: il backend è avviato?`),
    });
  }

  close(): void {
    this.data.set(null);
  }

  /** Un clic sullo sfondo scuro (fuori dal contenuto del foglio) lo chiude. */
  onDialogClick(event: MouseEvent): void {
    if (event.target === this.dialog().nativeElement) {
      this.close();
    }
  }

  unite(other: MerchantItem): void {
    const mine = this.merchant();
    this.run(this.api.uniteMerchants(mine.key, other.key), (union) => ({
      merchant: { key: union.key, name: union.name },
      text: $localize`«${readable(mine.name)}:name:» ora si conta con «${readable(union.name)}:other:».`,
      undo: defer(() => this.api.separateMerchants(union.id)), // parte solo se si tocca "Annulla"
    }));
  }

  separate(union: Union): void {
    this.run(this.api.separateMerchants(union.id), () => ({
      merchant: this.merchant(),
      text: $localize`«${readable(union.name)}:name:» è di nuovo un esercente a sé.`,
      undo: null,
    }));
  }

  private run<T>(request: Observable<T>, change: (result: T) => MerchantChange): void {
    if (this.busy()) {
      return;
    }
    this.busy.set(true);
    request.subscribe({
      next: (result) => {
        this.busy.set(false);
        this.close();
        this.changed.emit(change(result));
      },
      error: (response) => {
        this.busy.set(false);
        this.close();
        this.error.set(response.error?.detail ?? $localize`Non è stato possibile: riprova.`);
      },
    });
  }
}

function wordsOf(merchant: MerchantRef): string[] {
  return merchant.key.split(' ').filter((w) => w.length >= MIN_SIMILAR_WORD);
}
