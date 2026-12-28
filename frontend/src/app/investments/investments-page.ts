import { formatCurrency } from '@angular/common';
import {
  Component,
  LOCALE_ID,
  OnInit,
  computed,
  inject,
  linkedSignal,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';

import { investmentGroupName } from '../api/labels';
import { InvestmentGroup, InvestmentPeriod, Investments } from '../api/models';
import { WalletApi } from '../api/wallet-api';
import { BarChart } from '../explore/bar-chart';
import { MoneyPipe } from '../privacy/money.pipe';
import { PrivacyStore } from '../privacy/privacy-store';
import { DateStyle, LocalDatePipe, capitalized, formatLocalDate } from '../text/dates';
import { ReadablePipe } from '../text/readable';
import { merchantSearch } from '../transactions/merchant-search';
import { CloseButton } from '../ui/close-button';
import { DismissedNotices } from '../ui/dismissed-notices';
import { InvestmentMovements } from './investment-movements';
import { UpperFirstPipe } from '../text/upper-first.pipe';
import { TrendChart } from './trend-chart';

// Come in tutte le barre dei periodi (Analisi, il grafico di una categoria): prima "Quest'anno", poi "12 mesi".
const PERIODS: { value: InvestmentPeriod; label: string }[] = [
  { value: 'YEAR_TO_DATE', label: $localize`Quest'anno` }, // da gennaio a oggi (YTD): la scelta di serie
  { value: 'YEAR', label: $localize`12 mesi` },
  { value: 'TWO_YEARS', label: $localize`2 anni` },
  { value: 'ALL', label: $localize`Tutto` },
];

/**
 * La pagina Investimenti (docs/investimenti.md, parte I). Tre cose, ognuna con il suo nome:
 * <ul>
 *   <li>l'<b>investito in titoli</b>: acquisti meno vendite, la linea che cresce mese per mese, e sotto acquistato e
 *       rientrato dalle vendite, separati;</li>
 *   <li>i <b>bonifici verso i conti di investimento</b>: i soldi spostati dai conti di tutti i giorni, barre mese per
 *       mese (non dicono quanti ne sono stati investiti);</li>
 *   <li>le <b>rendite</b>: cedole, dividendi e interessi. Le vendite non ci sono: restituiscono soprattutto capitale.</li>
 * </ul>
 * Sotto, i movimenti che fanno i due grafici. L'investito non è quanto valgono oggi i titoli: l'app non conosce le
 * quotazioni, e la pagina lo dice.
 */
/** Gli elenchi della colonna "Cedole, dividendi e interessi" e della liquidità (docs/investimenti.md, parte I). */
export type RowList = 'type' | 'source' | 'taxes' | 'cash';

/** La chiave dell'avviso "si vedono solo i bonifici", per ricordarlo chiuso (DismissedNotices). */
export function onlyTransfersKey(accounts: string[]): string {
  return `only-transfers:${[...accounts].sort().join('|')}`;
}

/** Quante righe si vedono di un elenco lungo, prima di "Mostra tutti". */
export const FIRST_ROWS = 5;

/** Un elenco si accorcia solo se è più lungo di così: nascondere una o due righe sarebbe solo un clic in più. */
export const SHORTEN_FROM = 8;

/** Gli elenchi delle rendite: di tutto il periodo, o del mese della barra in evidenza. */
export type IncomeScope = 'period' | 'month';

/** Dal primo giorno del mese {@code from} all'ultimo del mese {@code to}: "2026-07", "2026-07" → 1-31 luglio. */
export function monthRange(from: string, to: string): { from: string; to: string } {
  const [year, month] = to.split('-').map(Number);
  const last = new Date(year, month, 0).getDate();
  return { from: `${from}-01`, to: `${to}-${String(last).padStart(2, '0')}` };
}

@Component({
  selector: 'app-investments-page',
  imports: [
    BarChart,
    CloseButton,
    LocalDatePipe,
    InvestmentMovements,
    MoneyPipe,
    ReadablePipe,
    RouterLink,
    TrendChart,
    UpperFirstPipe,
  ],
  templateUrl: './investments-page.html',
})
export class InvestmentsPage implements OnInit {
  private readonly api = inject(WalletApi);
  private readonly locale = inject(LOCALE_ID);
  private readonly privacy = inject(PrivacyStore);
  private readonly dismissed = inject(DismissedNotices);

  protected readonly periods = PERIODS;
  /** Il nome di una voce: il suo, oppure la frase del suo tipo ("Altre rendite", "Senza categoria"...). */
  protected readonly groupName = investmentGroupName;

  protected readonly period = signal<InvestmentPeriod>('YEAR_TO_DATE'); // di serie: Quest'anno
  protected readonly currency = signal<string | null>(null);
  protected readonly data = signal<Investments | null>(null);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  /** Il mese su cui si scorre nel grafico (null = nessuno): la cifra grande mostra quel mese. */
  protected readonly scrubIndex = signal<number | null>(null);

  /**
   * Gli elenchi aperti con "Mostra tutti". Tornano chiusi con dati nuovi (un altro periodo, un'altra valuta): un elenco
   * di 30 titoli aperto spingerebbe in fondo alla pagina gli acquisti e le vendite.
   */
  protected readonly openLists = linkedSignal<Investments | null, ReadonlySet<RowList>>({
    source: this.data,
    computation: () => new Set<RowList>(),
  });

  private lastRequest = 0;

  /**
   * I conti di cui si vedono solo i bonifici (parte I), se l'avviso non è stato chiuso. La chiave dell'avviso sono i
   * nomi dei conti: chiuso per un conto, ricompare se se ne aggiunge un altro.
   */
  protected readonly onlyTransfers = computed(() => {
    const accounts = this.data()?.onlyTransfers ?? [];
    return accounts.length > 0 && !this.dismissed.isDismissed(onlyTransfersKey(accounts))
      ? accounts
      : [];
  });

  protected closeOnlyTransfers(): void {
    this.dismissed.dismiss(onlyTransfersKey(this.data()?.onlyTransfers ?? []));
  }

  /** Niente di niente in tutta la storia: né acquisti, né bonifici, né rendite. La pagina spiega come farli riconoscere. */
  protected readonly empty = computed(() => {
    const d = this.data();
    return (
      d !== null &&
      d.investedTotal === 0 &&
      d.transferredTotal === 0 &&
      d.months.every(
        (m) =>
          m.bought === 0 &&
          m.sold === 0 &&
          m.transferred === 0 &&
          m.income === 0 &&
          m.withholding === 0 &&
          m.otherTaxes === 0,
      )
    );
  });

  /** La liquidità: la somma dei saldi conosciuti dei conti di investimento. */
  protected readonly cashTotal = computed(() =>
    (this.data()?.cash ?? []).reduce((sum, c) => sum + (c.balance?.amount ?? 0), 0),
  );

  /**
   * La linea dell'investito NEL PERIODO: parte da zero all'inizio del periodo e somma mese per mese (acquisti meno
   * vendite). Non da tutta la storia: l'app conosce solo i movimenti che la banca le ha dato, e un totale "da sempre"
   * sembrerebbe vero anche quando lo storico è più corto (docs/investimenti.md, parte S).
   */
  protected readonly invested = computed(() => {
    const months = this.data()?.months ?? [];
    if (months.length === 0) {
      return [];
    }
    // L'investito prima del periodo: il cumulato del primo mese, tolto quello che è successo nel primo mese.
    const before = months[0].investedCumulative - (months[0].bought - months[0].sold);
    return months.map((m) => m.investedCumulative - before);
  });

  /** L'investito nel periodo: acquisti meno vendite dei mesi scelti. */
  protected readonly investedInPeriod = computed(() => {
    const d = this.data();
    return d === null ? 0 : d.boughtInPeriod - d.soldInPeriod;
  });
  protected readonly transferred = computed(
    () => this.data()?.months.map((m) => m.transferred) ?? [],
  );
  /**
   * Le barre delle rendite: il NETTO di ogni mese, lordo più ritenute (docs/investimenti.md, parte K). Così ogni mese
   * si legge allo stesso modo, che la banca paghi il lordo e trattenga la ritenuta a parte (Fineco) o accrediti già il
   * netto (Trade Republic).
   */
  protected readonly income = computed(
    () => this.data()?.months.map((m) => m.income + m.withholding) ?? [],
  );

  /** La barra toccata (null = nessuna: si guarda l'ultimo mese con un valore). */
  protected readonly incomePick = signal<number | null>(null);
  protected readonly transferPick = signal<number | null>(null);

  /** La barra in evidenza delle rendite: quella toccata, o l'ultimo mese con una rendita (null se non ce n'è). */
  protected readonly incomeBar = computed(() => this.incomePick() ?? lastNonZero(this.income()));

  /** La barra in evidenza dei bonifici: quella toccata, o l'ultimo mese con un bonifico. */
  protected readonly transferBar = computed(
    () => this.transferPick() ?? lastNonZero(this.transferred()),
  );

  /** Il netto delle rendite nel periodo: lordo più ritenute (negative). */
  protected readonly netIncome = computed(() => {
    const d = this.data();
    return d === null ? 0 : d.incomeInPeriod + d.withholdingInPeriod;
  });

  /** "ottobre 2026: 1.600,00 € netti", per la barra in evidenza: lo stesso per ogni mese e ogni banca. */
  protected readonly incomeBarText = computed(() => {
    const d = this.data();
    const i = this.incomeBar();
    return d === null || i === null || !d.months[i]
      ? ''
      : $localize`${this.monthNames()[i]}:value:: ${this.euros(this.income()[i], d.currency, 2)}:amount: netti`;
  });

  /** "ottobre 2026: 1.200 €", per la barra in evidenza dei bonifici. */
  protected readonly transferBarText = computed(() => {
    const d = this.data();
    const i = this.transferBar();
    return d === null || i === null || !d.months[i]
      ? ''
      : `${this.monthNames()[i]}: ${this.euros(d.months[i].transferred, d.currency, 2)}`;
  });

  /**
   * Che cosa mostrano "Per tipo" e "Da dove": le rendite di tutto il periodo (come sempre), o solo quelle del mese della
   * barra in evidenza. Resta com'è cambiando periodo o valuta: è un modo di guardare, non un dato.
   */
  protected readonly incomeScope = signal<IncomeScope>('period');

  /** Il mese della barra in evidenza, "2026-07" (null senza rendite nel periodo). */
  private readonly incomeMonth = computed(() => {
    const i = this.incomeBar();
    return i === null ? null : (this.data()?.months[i]?.month ?? null);
  });

  /** L'etichetta del secondo pulsante: "Luglio 2026", il mese della barra. */
  protected readonly incomeMonthLabel = computed(() => {
    const i = this.incomeBar();
    const name = i === null ? '' : (this.monthNames()[i] ?? '');
    return capitalized(name);
  });

  /**
   * Gli elenchi delle rendite da mostrare, con il periodo che coprono (per i collegamenti a Movimenti) e le parole per
   * dire "niente": tutto il periodo, o il mese della barra.
   */
  protected readonly incomeLists = computed(() => {
    const d = this.data();
    const month = this.incomeMonth();
    if (d === null) {
      return null;
    }
    if (this.incomeScope() === 'month' && month !== null) {
      const found = (d.incomeByMonth ?? []).find((m) => m.month === month);
      return {
        byType: found?.byType ?? [],
        bySource: found?.bySource ?? [],
        range: monthRange(month, month),
        empty: $localize`Nessuna rendita in ${this.monthName(month, 'monthYear')}:month:.`,
      };
    }
    return {
      byType: d.incomeByType,
      bySource: d.incomeBySource,
      range: monthRange(d.from, d.to),
      empty: $localize`Nessuna rendita in questo periodo.`,
    };
  });

  /** La media al mese delle barre, per la linea tratteggiata: un riferimento per leggere le altezze. */
  protected readonly incomeAverage = computed(() => average(this.income()));
  protected readonly transferAverage = computed(() => average(this.transferred()));
  protected readonly incomeAverageLabel = computed(() => this.averageLabel(this.incomeAverage()));
  protected readonly transferAverageLabel = computed(() =>
    this.averageLabel(this.transferAverage()),
  );

  /** I mesi abbreviati ("nov") per l'asse della linea. */
  protected readonly monthLabels = computed(
    () =>
      this.data()?.months.map((m) => this.monthName(m.month, 'monthShort').replace('.', '')) ?? [],
  );

  /** I mesi per esteso ("ottobre 2026"). */
  protected readonly monthNames = computed(
    () => this.data()?.months.map((m) => this.monthName(m.month, 'monthYear')) ?? [],
  );

  /** Le etichette delle barre: l'iniziale del mese; con più di 12 mesi, solo una ogni tanto. */
  protected readonly barLabels = computed(() => {
    const months = this.data()?.months ?? [];
    const every = Math.ceil(months.length / 12);
    return months.map((m, i) =>
      (months.length - 1 - i) % every === 0
        ? this.monthName(m.month, 'monthInitial').toUpperCase()
        : '',
    );
  });

  /** Il nome di ogni barra per il lettore di schermo: "ottobre 2026, 200 €". */
  protected readonly incomeBarNames = computed(() => this.barNames(this.income()));
  protected readonly transferBarNames = computed(() => this.barNames(this.transferred()));

  /**
   * La cifra grande: l'investito nel periodo scelto, o dall'inizio del periodo al mese scelto scorrendo il grafico
   * ("Investito da dicembre 2024 a marzo 2026").
   */
  protected readonly figure = computed(() => {
    const d = this.data();
    if (d === null) {
      return null;
    }
    const i = this.scrubIndex();
    const names = this.monthNames();
    if (i !== null && d.months[i]) {
      return {
        label:
          i === 0
            ? $localize`Investito a ${names[0]}:value:`
            : $localize`Investito da ${names[0]}:value: a ${names[i]}:value2:`,
        value: this.invested()[i],
      };
    }
    return {
      label: $localize`Investito in titoli · ${this.periodLabel(d.period)}:periodLabel:`,
      value: this.investedInPeriod(),
    };
  });

  /** "1.200 € quest'anno · 0 € questo mese"; con "Quest'anno" solo il mese (l'anno è già la cifra grande). */
  protected readonly comparison = computed(() => {
    const d = this.data();
    if (d === null) {
      return '';
    }
    const month = $localize`${this.euros(d.investedThisMonth, d.currency)}:amount: questo mese`;
    return d.period === 'YEAR_TO_DATE'
      ? month
      : $localize`${this.euros(d.investedThisYear, d.currency)}:amount: quest'anno · ${month}:month:`;
  });

  protected readonly lineDescription = computed(() => {
    const d = this.data();
    return d === null
      ? ''
      : $localize`Investito in titoli, acquisti meno vendite, mese per mese: ${this.euros(this.investedInPeriod(), d.currency)}:amount: ${this.periodLabel(d.period)}:periodLabel:`;
  });

  protected readonly transferDescription = computed(() => {
    const d = this.data();
    return d === null
      ? ''
      : $localize`Bonifici verso i conti di investimento, mese per mese: ${this.euros(d.transferredInPeriod, d.currency)}:amount: nel periodo`;
  });

  protected readonly incomeDescription = computed(() => {
    const d = this.data();
    return d === null
      ? ''
      : $localize`Cedole, dividendi e interessi netti, mese per mese: ${this.euros(this.netIncome(), d.currency)}:amount: nel periodo`;
  });

  /** Il periodo guardato, per i filtri di Movimenti: dal primo giorno del primo mese all'ultimo dell'ultimo. */
  private periodRange(d: Investments): { from: string; to: string } {
    return monthRange(d.from, d.to);
  }

  /**
   * "Per tipo": le rendite di quel tipo (la ricerca trova anche il nome della categoria), nel periodo degli elenchi:
   * tutto il periodo, o il mese della barra.
   */
  protected typeQuery(g: InvestmentGroup): Record<string, string> {
    const range = this.incomeLists()?.range ?? {};
    if (g.kind === 'OTHER_INCOME') {
      return { ...range, type: 'INVESTMENT_INCOME', uncategorized: 'true' };
    }
    return { ...range, type: 'INVESTMENT_INCOME', text: this.groupName(g).toLowerCase() };
  }

  /** "Da dove": i movimenti di quel titolo (rendite e ritenute), o di quel conto, nel periodo degli elenchi. */
  protected sourceQuery(g: InvestmentGroup): Record<string, string> {
    const range = this.incomeLists()?.range ?? {};
    if (g.accountId) {
      const query: Record<string, string> = {
        ...range,
        accountId: String(g.accountId),
        type: 'INVESTMENT_INCOME',
      };
      if (g.search) {
        query['text'] = g.search;
      }
      return query;
    }
    return { ...range, text: merchantSearch(this.groupName(g)) };
  }

  /** "Altre tasse": le tasse di quella categoria nel periodo. */
  protected taxQuery(d: Investments, g: InvestmentGroup): Record<string, string> {
    const range = this.periodRange(d);
    return g.kind === 'UNCATEGORIZED'
      ? { ...range, type: 'INVESTMENT_TAX', uncategorized: 'true' }
      : { ...range, type: 'INVESTMENT_TAX', text: this.groupName(g).toLowerCase() };
  }

  /** Le righe da mostrare: tutte se l'elenco è corto o è stato aperto, altrimenti le prime {@link FIRST_ROWS}. */
  protected rows<T>(list: RowList, items: readonly T[]): readonly T[] {
    return items.length < SHORTEN_FROM || this.openLists().has(list)
      ? items
      : items.slice(0, FIRST_ROWS);
  }

  /** true se l'elenco è abbastanza lungo da avere "Mostra tutti". */
  protected shortened(items: readonly unknown[]): boolean {
    return items.length >= SHORTEN_FROM;
  }

  /**
   * Apre o richiude un elenco. Richiudendo, se il titolo dell'elenco è uscito dallo schermo (l'elenco aperto era
   * lungo), lo si riporta in vista: altrimenti ci si troverebbe più in basso, in mezzo ad altro.
   */
  protected toggle(list: RowList, title?: HTMLElement): void {
    const open = new Set(this.openLists());
    if (open.delete(list)) {
      this.openLists.set(open);
      if (title && title.getBoundingClientRect().top < 0) {
        title.scrollIntoView({ block: 'start', behavior: 'smooth' });
      }
    } else {
      open.add(list);
      this.openLists.set(open);
    }
  }

  ngOnInit(): void {
    this.load();
  }

  /** "ultimi 12 mesi", "da inizio anno", "ultimi 2 anni", "da sempre": accanto ai titoli delle schede e degli elenchi. */
  protected periodLabel(period: InvestmentPeriod): string {
    switch (period) {
      case 'YEAR':
        return $localize`ultimi 12 mesi`;
      case 'YEAR_TO_DATE':
        return $localize`da inizio anno`;
      case 'TWO_YEARS':
        return $localize`ultimi 2 anni`;
      default:
        return $localize`da sempre`;
    }
  }

  choosePeriod(period: InvestmentPeriod): void {
    this.period.set(period);
    this.load();
  }

  onCurrency(event: Event): void {
    this.currency.set((event.target as HTMLSelectElement).value);
    this.load();
  }

  private load(): void {
    this.loading.set(true);
    this.error.set(null);
    const request = ++this.lastRequest;
    this.api.investments(this.period(), this.currency()).subscribe({
      next: (data) => {
        if (request === this.lastRequest) {
          // Le barre scelte si dimenticano insieme all'arrivo dei dati nuovi: al tocco, la cifra tornava per un attimo
          // a quella dell'ultimo mese del periodo che si stava lasciando (docs/caricamento-senza-scatti.md).
          this.scrubIndex.set(null);
          this.incomePick.set(null);
          this.transferPick.set(null);
          this.data.set(data);
          this.loading.set(false);
        }
      },
      error: () => {
        if (request === this.lastRequest) {
          this.error.set($localize`Impossibile caricare gli investimenti: il backend è avviato?`);
          this.loading.set(false);
        }
      },
    });
  }

  private averageLabel(value: number | null): string {
    const d = this.data();
    return d === null || value === null
      ? ''
      : $localize`media ${this.euros(value, d.currency)}:amount: al mese`;
  }

  private barNames(values: number[]): string[] {
    const d = this.data();
    return d === null
      ? []
      : values.map((v, i) => `${this.monthNames()[i]}, ${this.euros(v, d.currency)}`);
  }

  private monthName(month: string, style: DateStyle): string {
    return formatLocalDate(`${month}-01`, style, this.locale);
  }

  /** Un importo senza decimali, con le cifre nascoste in modalità discreta (docs/42). */
  private euros(value: number, currency: string, decimals = 0): string {
    const digits = decimals === 0 ? '1.0-0' : `1.${decimals}-${decimals}`;
    return this.privacy.hide(
      formatCurrency(value, this.locale, currency === 'EUR' ? '€' : currency, currency, digits),
    );
  }
}

/** L'ultima posizione con un valore diverso da zero (null se sono tutti zero). */
function lastNonZero(values: number[]): number | null {
  for (let i = values.length - 1; i >= 0; i--) {
    if (values[i] !== 0) {
      return i;
    }
  }
  return null;
}

/** La media dei valori, o null se sono tutti zero (una linea della media a zero non dice niente). */
function average(values: number[]): number | null {
  if (values.length === 0 || values.every((v) => v === 0)) {
    return null;
  }
  return values.reduce((sum, v) => sum + v, 0) / values.length;
}
