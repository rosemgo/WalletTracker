import { NgTemplateOutlet, formatCurrency } from '@angular/common';
import { Component, LOCALE_ID, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';

import { AlertsPanel } from '../alerts/alerts-panel';
import { Overview, OverviewCategory } from '../api/models';
import { WalletApi } from '../api/wallet-api';
import { InvestmentsCard } from '../investments/investments-card';
import { MoneyPipe } from '../privacy/money.pipe';
import { PrivacyStore } from '../privacy/privacy-store';
import { LocalDatePipe, capitalized, formatLocalDate } from '../text/dates';
import { plural } from '../text/plural';
import { LiquidityCard } from './liquidity-card';
import { MonthChart, Trend } from './month-chart';
import { UpperFirstPipe } from '../text/upper-first.pipe';

/** Quante categorie mostrare in "Spese per categoria": le altre sono in Analisi. */
export const TOP_CATEGORIES = 5;

/** Sotto questa differenza (in euro) si è "in linea con il solito": 3 € di scarto non sono una notizia. */
export const SAME_AS_USUAL = 5;

/** "2026-10" ± n mesi, sempre nel formato "2026-10". */
export function addMonths(month: string, n: number): string {
  const [year, m] = month.split('-').map(Number);
  const date = new Date(year, m - 1 + n, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

/** Il mese di una data, nel formato "2026-10" (dell'ora locale, non di Greenwich). */
export function monthOf(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

/**
 * Il Riepilogo (docs/36): il mese in corso a colpo d'occhio. Una cifra grande (quanto hai speso finora) con la frase
 * che la spiega rispetto al solito, il grafico del mese, dove vanno i soldi, che cosa arriva nei prossimi giorni e
 * che cosa c'è da sistemare. Con le frecce si guardano i mesi passati.
 *
 * I numeri li calcola il backend (GET /api/overview): la pagina li mette in parole.
 */
@Component({
  selector: 'app-overview-page',
  imports: [
    AlertsPanel,
    LocalDatePipe,
    InvestmentsCard,
    LiquidityCard,
    MoneyPipe,
    MonthChart,
    NgTemplateOutlet,
    RouterLink,
    UpperFirstPipe,
  ],
  templateUrl: './overview-page.html',
})
export class OverviewPage implements OnInit {
  private readonly api = inject(WalletApi);
  private readonly locale = inject(LOCALE_ID);
  private readonly privacy = inject(PrivacyStore);

  /** Il mese di oggi: non si va oltre. */
  protected readonly currentMonth = monthOf(new Date());

  protected readonly month = signal(this.currentMonth);
  /** La valuta scelta; null = quella con più spese (la decide il backend). */
  protected readonly currency = signal<string | null>(null);
  protected readonly overview = signal<Overview | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);

  /** Il numero dell'ultima richiesta: con le frecce premute in fretta conta solo l'ultima risposta. */
  private lastRequest = 0;

  protected readonly isCurrent = computed(() => this.month() === this.currentMonth);

  /** "Ottobre 2026". */
  protected readonly monthTitle = computed(() =>
    capitalized(formatLocalDate(`${this.month()}-01`, 'monthYear', this.locale)),
  );

  /**
   * Il mese dei dati mostrati. Con le frecce il titolo cambia subito, ma i numeri arrivano dopo: fino ad allora restano
   * quelli del mese prima, e tutto ciò che li descrive (le date del grafico, l'etichetta dell'anno) deve restare con
   * loro. Se seguisse il titolo, il grafico ripartirebbe due volte: con i dati vecchi al clic, con quelli nuovi
   * all'arrivo (docs/caricamento-senza-scatti.md).
   */
  private readonly shownMonth = computed(() => this.overview()?.month ?? this.month());

  /**
   * I dati mostrati sono del mese in corso. La frase sotto la cifra e la sua etichetta seguono i dati, non il titolo:
   * seguendo il titolo, al clic cambiavano subito con i numeri del mese lasciato ("70 € in meno del solito." invece di
   * "... a questo punto del mese"), la frase passava da due righe a una e tutta la pagina saliva, per poi riscendere
   * all'arrivo dei dati.
   */
  protected readonly shownIsCurrent = computed(() => this.shownMonth() === this.currentMonth);

  /** "Ottobre 2026", nella legenda del grafico: il mese della linea disegnata, non quello del titolo. */
  protected readonly shownMonthTitle = computed(() =>
    capitalized(formatLocalDate(`${this.shownMonth()}-01`, 'monthYear', this.locale)),
  );

  /** "ott", per le date sotto il grafico. */
  protected readonly monthShort = computed(() =>
    formatLocalDate(`${this.shownMonth()}-01`, 'monthShort', this.locale).replace('.', ''),
  );

  /** Sopra il titolo: "Domenica 25" per il mese in corso, "Tutto il mese" per uno passato. */
  protected readonly dayLabel = computed(() => {
    const o = this.overview();
    if (!this.isCurrent() || o === null) {
      return $localize`Tutto il mese`;
    }
    return capitalized(formatLocalDate(o.day, 'weekdayDay', this.locale));
  });

  /** Il giorno su cui si scorre nel grafico (null = nessuno): la cifra grande mostra quel giorno (docs/41, parte G). */
  protected readonly scrubDay = signal<number | null>(null);

  /** La cifra grande e la sua etichetta: il mese fino a oggi, o il giorno scelto scorrendo il grafico. */
  protected readonly figure = computed(() => {
    const o = this.overview();
    if (o === null) {
      return null;
    }
    const day = this.scrubDay();
    if (day !== null && day <= o.spentByDay.length) {
      return {
        label: $localize`Speso fino al ${day}:day: ${this.monthShort()}:monthShort:`,
        value: o.spentByDay[day - 1],
      };
    }
    return {
      label: this.shownIsCurrent() ? $localize`Speso finora` : $localize`Speso nel mese`,
      value: o.spent,
    };
  });

  /** La frase sotto la cifra grande: com'è il mese rispetto al solito. */
  /** Sotto o sopra il solito (docs/tema-blu-oceano.md, parte C): il colore del grafico e della frase. */
  protected readonly trend = computed(() => {
    const o = this.overview();
    return o === null ? null : trendOf(o);
  });

  protected readonly comparison = computed(() => {
    const o = this.overview();
    return o === null
      ? ''
      : comparisonSentence(o, this.shownIsCurrent(), (v) => this.euros(v, o.currency));
  });

  /** I filtri di Movimenti per le spese senza categoria del mese guardato (fino a oggi, per il mese in corso). */
  protected readonly uncategorizedQuery = computed(() => {
    const o = this.overview();
    return o === null
      ? {}
      : { uncategorized: 'true', type: 'EXPENSE', from: `${o.month}-01`, to: o.day };
  });

  protected readonly topCategories = computed(() =>
    (this.overview()?.categories ?? []).slice(0, TOP_CATEGORIES),
  );

  /** La lunghezza delle barre: la categoria più alta è lunga tutta la riga. */
  protected readonly highest = computed(() =>
    Math.max(1, ...this.topCategories().map((c) => c.amount)),
  );

  /** L'etichetta del totale dell'anno: "Da inizio 2026", "Gen–mar 2025"... */
  protected readonly yearLabel = computed(() =>
    yearLabel(this.shownMonth(), this.shownIsCurrent(), this.monthShort()),
  );

  /** La descrizione del grafico per chi usa un lettore di schermo. */
  protected readonly chartDescription = computed(() => {
    const o = this.overview();
    if (o === null) {
      return '';
    }
    const spent = $localize`Spesa accumulata nel mese: ${this.euros(o.spent, o.currency)}:amount: al giorno ${o.spentByDay.length}:length:`;
    return o.usualSoFar === null
      ? spent
      : $localize`${spent}:spent:, contro ${this.euros(o.usualSoFar, o.currency)}:amount: di un mese tipico allo stesso giorno`;
  });

  protected readonly toReviewLabel = computed(() => {
    const n = this.overview()?.toReview ?? 0;
    return plural(n, {
      one: $localize`1 movimento da verificare`,
      other: $localize`${n}:n: movimenti da verificare`,
    });
  });

  protected readonly suggestionsLabel = computed(() => {
    const n = this.overview()?.suggestions ?? 0;
    return plural(n, {
      one: $localize`1 categoria suggerita`,
      other: $localize`${n}:n: categorie suggerite`,
    });
  });

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    const request = ++this.lastRequest;
    this.api.overview(this.month(), this.currency()).subscribe({
      next: (overview) => {
        if (request === this.lastRequest) {
          this.overview.set(overview);
          this.loading.set(false);
        }
      },
      error: (response) => {
        if (request === this.lastRequest) {
          this.error.set(
            response.status === 400
              ? (response.error?.detail ?? $localize`Richiesta non valida.`)
              : $localize`Impossibile caricare il riepilogo: il backend è avviato?`,
          );
          this.loading.set(false);
        }
      },
    });
  }

  previous(): void {
    this.month.set(addMonths(this.month(), -1));
    this.load();
  }

  next(): void {
    if (!this.isCurrent()) {
      this.month.set(addMonths(this.month(), 1));
      this.load();
    }
  }

  onCurrency(event: Event): void {
    this.currency.set((event.target as HTMLSelectElement).value);
    this.load();
  }

  /** La riga sotto una categoria: la differenza dal solito, o quante volte se non c'è un solito. */
  protected categoryNote(category: OverviewCategory, currency: string): string {
    // hide anche sulla frase intera: il segno lo aggiunge categoryNote, davanti all'importo già nascosto.
    return this.privacy.hide(categoryNote(category, (v) => this.euros(v, currency)));
  }

  protected categoryName(category: OverviewCategory): string {
    return category.name ?? $localize`Senza categoria`;
  }

  /** Un importo senza decimali: "1.284 €". */
  private euros(value: number, currency: string): string {
    // Con la modalità discreta, le cifre nascoste (docs/42): anche nelle frasi costruite qui.
    return this.privacy.hide(
      formatCurrency(value, this.locale, currency === 'EUR' ? '€' : currency, currency, '1.0-0'),
    );
  }
}

/**
 * La frase sul mese rispetto al solito. Esportata per i test: è la parte della pagina con più casi.
 *
 * @param euros come scrivere un importo ("126 €")
 */
/**
 * Sotto o sopra il solito: la spesa fino a oggi contro quella di un mese tipico (la media degli ultimi mesi) allo
 * stesso giorno. "In linea" (meno di SAME_AS_USUAL di differenza) conta come sotto: non è un allarme. Null senza un
 * solito.
 */
export function trendOf(o: Overview): Trend | null {
  if (o.usualSoFar === null) {
    return null;
  }
  return o.spent - o.usualSoFar >= SAME_AS_USUAL ? 'over' : 'under';
}

export function comparisonSentence(
  o: Overview,
  isCurrent: boolean,
  euros: (v: number) => string,
): string {
  if (o.usualSoFar === null) {
    return $localize`Il confronto con il solito comincia dopo il primo mese completo di movimenti.`;
  }
  const when = isCurrent ? $localize` a questo punto del mese` : '';
  const difference = o.spent - o.usualSoFar;
  if (Math.abs(difference) < SAME_AS_USUAL) {
    return $localize`In linea con il solito${when}:when:.`;
  }
  return difference < 0
    ? $localize`${euros(-difference)}:amount: in meno del solito${when}:when:.`
    : $localize`${euros(difference)}:amount: più del solito${when}:when:.`;
}

/**
 * L'etichetta del totale dell'anno: "Da inizio 2026" nel mese in corso; per un mese passato il periodo che conta,
 * "Gen–mar 2025" (o "Tutto il 2025" a dicembre, "Gen 2025" a gennaio).
 *
 * @param monthShort il mese abbreviato: "mar"
 */
export function yearLabel(month: string, isCurrent: boolean, monthShort: string): string {
  const [year, m] = month.split('-').map(Number);
  if (isCurrent) {
    return $localize`Da inizio ${year}:year:`;
  }
  if (m === 12) {
    return $localize`Tutto il ${year}:year:`;
  }
  // "Gen": gennaio abbreviato, come lo scrive la lingua dell'app, con la maiuscola perché apre l'etichetta.
  const january = capitalized(formatLocalDate(`${year}-01-01`, 'monthShort').replace('.', ''));
  return m === 1 ? `${january} ${year}` : `${january}–${monthShort} ${year}`;
}

/** La riga sotto una categoria. */
export function categoryNote(category: OverviewCategory, euros: (v: number) => string): string {
  if (category.usualSoFar === null) {
    return plural(category.movements, {
      one: $localize`1 movimento`,
      other: $localize`${category.movements}:movements: movimenti`,
    });
  }
  const difference = category.amount - category.usualSoFar;
  if (Math.abs(difference) < SAME_AS_USUAL) {
    return $localize`come al solito`;
  }
  return $localize`${difference > 0 ? '+' : '−'}:value:${euros(Math.abs(difference))}:amount: sul solito`;
}
