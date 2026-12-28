import { NgTemplateOutlet, formatCurrency } from '@angular/common';
import { Component, LOCALE_ID, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Observable, catchError, forkJoin, map, of, shareReplay, switchMap } from 'rxjs';

import {
  CategoryKind,
  ExploreGroup,
  ExploreGroups,
  ExplorePeriod,
  ExploreSeries,
  GroupBy,
  Metric,
  Transaction,
} from '../api/models';
import { WalletApi } from '../api/wallet-api';
import { plural } from '../text/plural';
import { MoneyPipe } from '../privacy/money.pipe';
import { PrivacyStore } from '../privacy/privacy-store';
import { ReadablePipe } from '../text/readable';
import { groupByDay, nameOf } from '../transactions/day-groups';
import { BarChart } from './bar-chart';
import { barLabel, barName, lastPastBar, monthOfDay, perUnit } from './explore-labels';
import { Avatar } from '../transactions/avatar';

/** Sotto questa differenza (in euro) una categoria è "come al solito", come nel Riepilogo. */
const SAME_AS_USUAL = 5;

// Le scelte, con le parole che usa la pagina e quelle dell'indirizzo (/analisi?cosa=entrate&periodo=anno).
export const METRICS: { value: Metric; label: string; slug: string }[] = [
  { value: 'EXPENSES', label: $localize`Spese`, slug: 'spese' },
  { value: 'INCOME', label: $localize`Entrate`, slug: 'entrate' },
  { value: 'NET', label: $localize`Netto`, slug: 'netto' },
];
// Come in tutte le barre dei periodi (Investimenti, il grafico di una categoria): prima "Quest'anno", la scelta di serie,
// poi "12 mesi", poi gli altri allontanandosi dai 12 mesi.
export const PERIODS: { value: ExplorePeriod; label: string; slug: string }[] = [
  // L'anno in corso, da gennaio a oggi (YTD).
  { value: 'YEAR_TO_DATE', label: $localize`Quest'anno`, slug: 'questanno' },
  // "anno" resta nell'indirizzo per i link già salvati: sono gli ultimi 12 mesi.
  { value: 'YEAR', label: $localize`12 mesi`, slug: 'anno' },
  { value: 'SIX_MONTHS', label: $localize`6 mesi`, slug: '6mesi' },
  { value: 'MONTH', label: $localize`Mese`, slug: 'mese' },
  { value: 'WEEK', label: $localize`Settimana`, slug: 'settimana' },
];
export const GROUPINGS: { value: GroupBy; label: string; slug: string }[] = [
  { value: 'CATEGORY', label: $localize`Categoria`, slug: 'categoria' },
  { value: 'MERCHANT', label: $localize`Esercente`, slug: 'esercente' },
  { value: 'ACCOUNT', label: $localize`Conto`, slug: 'conto' },
];

/** Una riga dell'elenco, già messa in parole. */
interface Row {
  group: ExploreGroup;
  name: string;
  share: string; // "32%"
  note: string; // "+32 € sul solito", "4 movimenti"
  width: number; // la barra, in percentuale della più alta
}

/** Il periodo di una barra, per chiederne l'elenco. */
interface Bar {
  from: string;
  to: string;
  currency: string;
}

/**
 * Quello che la pagina mostra: i dati arrivati, insieme alle scelte con cui sono stati chiesti. Cambia tutto in un colpo
 * (docs/caricamento-senza-scatti.md): il titolo, le righe e i collegamenti parlano sempre degli stessi numeri.
 */
interface View {
  metric: Metric;
  by: GroupBy;
  category: { id: number; name: string } | null;
  series: ExploreSeries;
  index: number; // la barra guardata
  groups: ExploreGroups | null; // null: non sono arrivati (l'errore dice perché)
  movements: Transaction[];
}

/**
 * Analisi (docs/38): l'esploratore. Che cosa (spese, entrate, netto) × periodo (settimana, mese, 6 mesi, 12 mesi,
 * quest'anno) ×
 * raggruppamento (categoria, esercente, conto). Si tocca una barra per guardare quel periodo, una categoria per
 * guardare solo lei (con i suoi movimenti, giorno per giorno). Le scelte stanno nell'indirizzo: ricaricando la pagina
 * o tornando indietro si ritrova la stessa vista.
 */
@Component({
  selector: 'app-explore-page',
  imports: [Avatar, BarChart, MoneyPipe, NgTemplateOutlet, ReadablePipe, RouterLink],
  templateUrl: './explore-page.html',
})
export class ExplorePage implements OnInit {
  private readonly api = inject(WalletApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly locale = inject(LOCALE_ID);
  private readonly privacy = inject(PrivacyStore);

  protected readonly metrics = METRICS;
  protected readonly periods = PERIODS;
  protected readonly groupings = GROUPINGS;
  protected readonly nameOf = nameOf;

  // Le scelte: cambiano al tocco, accendono i pulsanti e dicono che cosa chiedere. Il contenuto della pagina non le legge:
  // legge `view`, che le segue quando i dati sono arrivati.
  protected readonly metric = signal<Metric>('EXPENSES');
  protected readonly period = signal<ExplorePeriod>('YEAR_TO_DATE'); // di serie: Quest'anno
  protected readonly by = signal<GroupBy>('CATEGORY');
  protected readonly category = signal<{ id: number; name: string } | null>(null);
  /** Il tipo di ogni categoria (spesa, entrata...): una categoria di spesa non ha senso tra le entrate. */
  private readonly kinds = signal(new Map<number, CategoryKind>());
  protected readonly currency = signal<string | null>(null);
  /** La barra scelta; null = l'ultima già successa. */
  protected readonly selected = signal<number | null>(null);
  /** La barra appena toccata: si accende subito, mentre arrivano i suoi dati. */
  private readonly picked = signal<number | null>(null);

  /**
   * Quello che si vede. Prima ogni pezzo cambiava per conto suo: toccando una categoria l'elenco si ricreava subito con i
   * dati vecchi (le barre ripartivano da zero) e di nuovo con quelli nuovi, uno scatto.
   */
  protected readonly view = signal<View | null>(null);
  protected readonly series = computed(() => this.view()?.series ?? null);
  private readonly groups = computed(() => this.view()?.groups ?? null);
  protected readonly error = signal<string | null>(null);
  protected readonly loading = signal(true);
  /** Solo l'elenco sta arrivando (un'altra barra, un altro raggruppamento): quello di prima è attenuato e non si tocca. */
  protected readonly groupsLoading = signal(false);

  /** Il numero dell'ultima richiesta: toccando in fretta conta solo l'ultima risposta. */
  private lastRequest = 0;

  /** La barra guardata. */
  protected readonly bar = computed(() => {
    const v = this.view();
    return v === null ? null : { index: v.index, bar: v.series.bars[v.index] };
  });

  /** La barra accesa nel grafico: quella toccata, anche se i suoi dati stanno ancora arrivando. */
  protected readonly litBar = computed(() => this.picked() ?? this.bar()?.index ?? null);

  /**
   * Il raggruppamento acceso. Toccando "Esercente" si accende subito; toccando una categoria, invece, cambiano anche i
   * pulsanti offerti ("Categoria" sparisce): allora si aspetta, e cambiano insieme al resto.
   */
  protected readonly litBy = computed(() => {
    const v = this.view();
    return v !== null && v.category?.id !== this.category()?.id ? v.by : this.by();
  });

  protected readonly barValues = computed(() => this.series()?.bars.map((b) => b.value) ?? []);
  protected readonly barFuture = computed(() => this.series()?.bars.map((b) => b.future) ?? []);

  protected readonly labels = computed(() => {
    const s = this.series();
    return s === null ? [] : s.bars.map((b) => barLabel(b, s.unit, s.period));
  });

  protected readonly barNames = computed(() => {
    const s = this.series();
    return s === null
      ? []
      : s.bars.map(
          (b) => `${barName(b, s.unit)}: ${this.euros(b.value, s.currency, s.metric === 'NET')}`,
        );
  });

  protected readonly metricLabel = computed(
    () => METRICS.find((m) => m.value === this.view()?.metric)?.label ?? '',
  );

  /** Sopra la cifra: "Spese · Bar e ristoranti · ottobre 2026". */
  protected readonly headLabel = computed(() => {
    const s = this.series();
    const b = this.bar();
    if (s === null || b === null) {
      return '';
    }
    const parts = [this.metricLabel()];
    const category = this.view()?.category;
    if (category) {
      parts.push(category.name);
    }
    parts.push(barName(b.bar, s.unit));
    return parts.join(' · ');
  });

  protected readonly headAmount = computed(() => {
    const s = this.series();
    const b = this.bar();
    return s === null || b === null ? '' : this.euros(b.bar.value, s.currency, s.metric === 'NET');
  });

  /** Sotto la cifra: la media di solito, o per il netto le entrate e le uscite. */
  protected readonly headNote = computed(() => {
    const s = this.series();
    const g = this.groups();
    if (s === null) {
      return '';
    }
    if (s.metric === 'NET') {
      if (g === null) {
        return '';
      }
      const sum = (list: ExploreGroup[]) => list.reduce((t, x) => t + x.amount, 0);
      return $localize`Entrate ${this.euros(sum(g.income), s.currency)}:amount: · Uscite ${this.euros(sum(g.expenses), s.currency)}:amount2:`;
    }
    return s.averagePerUnit === null
      ? ''
      : $localize`Di solito ${this.euros(s.averagePerUnit, s.currency)}:amount: ${perUnit(s.unit)}:perUnit:`;
  });

  protected readonly averageLabel = computed(() => {
    const s = this.series();
    return s?.averagePerUnit == null
      ? ''
      : $localize`media ${this.euros(s.averagePerUnit, s.currency)}:amount:`;
  });

  protected readonly chartDescription = computed(() => {
    const s = this.series();
    return s === null
      ? ''
      : `${this.metricLabel()}, ${PERIODS.find((p) => p.value === s.period)?.label}`;
  });

  /** Le righe dell'elenco (spese o entrate). */
  protected readonly rows = computed(() => this.toRows(this.groups()?.groups ?? []));
  protected readonly incomeRows = computed(() => this.toRows(this.groups()?.income ?? []));
  protected readonly expenseRows = computed(() => this.toRows(this.groups()?.expenses ?? []));
  protected readonly netSections = computed(() => [
    { title: $localize`Entrate`, rows: this.incomeRows() },
    { title: $localize`Uscite`, rows: this.expenseRows() },
  ]);

  /** I movimenti della categoria scelta, giorno per giorno. */
  protected readonly days = computed(() => groupByDay(this.view()?.movements ?? [], new Date()));

  /** Una categoria si può scegliere toccandola: solo per spese o entrate, raggruppate per categoria. */
  protected readonly canPickCategory = computed(() => {
    const v = this.view();
    return v !== null && v.metric !== 'NET' && v.by === 'CATEGORY' && v.category === null;
  });

  /**
   * "Senza categoria" tra le spese o le entrate (docs/43): non si può guardare come una categoria (non è una), ma
   * sono proprio i movimenti da sistemare. Il tocco apre Movimenti con quel filtro e il periodo della barra.
   */
  protected uncategorizedQuery(row: Row): Record<string, string> | null {
    const b = this.bar();
    if (row.group.categoryId !== null || !this.canPickCategory() || b === null) {
      return null;
    }
    return {
      uncategorized: 'true',
      type: this.view()?.metric === 'EXPENSES' ? 'EXPENSE' : 'INCOME',
      from: b.bar.from,
      to: b.bar.to,
    };
  }

  /**
   * I filtri di Movimenti per una riga che non è una categoria da scegliere: i movimenti di quell'esercente o di quel
   * conto (o di quella categoria, quando non si può sceglierla qui), nel periodo della barra. Null se non c'è niente.
   */
  protected movementsQuery(row: Row): Record<string, string> | null {
    const v = this.view();
    const b = this.bar();
    if (v === null || b === null) {
      return null;
    }
    const query: Record<string, string> = { from: b.bar.from, to: b.bar.to };
    const metric = v.metric;
    if (metric !== 'NET') {
      query['type'] = metric === 'EXPENSES' ? 'EXPENSE' : 'INCOME';
    }
    const key = row.group.key;
    if (v.by === 'MERCHANT' && key) {
      // Il gruppo contato qui, non una ricerca del suo nome: i movimenti sono esattamente quelli della riga.
      query['merchant'] = key;
      query['merchantName'] = row.name.slice(0, 100);
      if (v.category !== null) {
        query['categoryId'] = String(v.category.id);
      }
    } else if (v.by === 'ACCOUNT' && key) {
      query['accountId'] = key;
    } else if (row.group.categoryId !== null) {
      query['categoryId'] = String(row.group.categoryId);
    } else {
      return null;
    }
    return query;
  }

  /** Il mese per la pagina della categoria: quello della barra, se è un mese; altrimenti quello in corso. */
  protected readonly categoryMonth = computed(() => {
    const s = this.series();
    const b = this.bar();
    return s !== null && b !== null && s.unit === 'MONTH' ? monthOfDay(b.bar.from) : null;
  });

  ngOnInit(): void {
    // Le scelte dall'indirizzo: /analisi?cosa=entrate&periodo=mese&per=esercente&categoria=7&nome=...&barra=3
    const q = this.route.snapshot.queryParamMap;
    const find = <T>(list: { value: T; slug: string }[], slug: string | null) =>
      list.find((x) => x.slug === slug)?.value;
    this.metric.set(find(METRICS, q.get('cosa')) ?? 'EXPENSES');
    this.period.set(find(PERIODS, q.get('periodo')) ?? 'YEAR_TO_DATE');
    this.by.set(find(GROUPINGS, q.get('per')) ?? 'CATEGORY');
    const categoryId = Number(q.get('categoria'));
    if (Number.isInteger(categoryId) && categoryId > 0) {
      this.category.set({
        id: categoryId,
        name: (q.get('nome') ?? $localize`Categoria`).slice(0, 100),
      });
      if (this.by() === 'CATEGORY') {
        this.by.set('MERCHANT'); // come quando la si sceglie toccandola
      }
    }
    const bar = Number(q.get('barra'));
    if (q.has('barra') && Number.isInteger(bar) && bar >= 0) {
      this.selected.set(bar);
    }
    this.load();
    this.api.categories().subscribe({
      next: (categories) => {
        this.kinds.set(new Map(categories.map((c) => [c.id, c.kind])));
        // Un indirizzo con una categoria di spesa e "entrate" (scritto a mano, o vecchio): la si toglie.
        if (this.dropMismatchedCategory()) {
          this.load();
        }
      },
    });
  }

  chooseMetric(metric: Metric): void {
    this.metric.set(metric);
    this.dropMismatchedCategory();
    this.load();
  }

  /**
   * Toglie la categoria scelta se non va con quello che si guarda (docs/43): una categoria di spesa tra le entrate
   * darebbe sempre 0 €, e i suoi movimenti (spese) sotto il titolo "Entrate". Nel netto le categorie non si scelgono.
   * Restituisce true se l'ha tolta.
   */
  private dropMismatchedCategory(): boolean {
    const category = this.category();
    if (category === null) {
      return false;
    }
    const metric = this.metric();
    const kind = this.kinds().get(category.id);
    const expected = metric === 'EXPENSES' ? 'EXPENSE' : metric === 'INCOME' ? 'INCOME' : null;
    if (metric !== 'NET' && (kind === undefined || kind === expected)) {
      return false; // va bene (o non sappiamo ancora il tipo: lo controlliamo quando arriva)
    }
    this.category.set(null);
    if (this.by() === 'MERCHANT') {
      this.by.set('CATEGORY'); // si torna all'elenco delle categorie, come con la ✕
    }
    return true;
  }

  choosePeriod(period: ExplorePeriod): void {
    this.period.set(period);
    this.selected.set(null); // nel periodo nuovo si riparte dall'ultima barra
    this.load();
  }

  chooseBy(by: GroupBy): void {
    this.by.set(by);
    this.loadList();
  }

  pickBar(index: number): void {
    if (this.view()?.series.period !== this.period()) {
      return; // sta arrivando un altro periodo: questa barra è di quello di prima
    }
    this.selected.set(index);
    this.picked.set(index);
    this.loadList();
  }

  pickCategory(row: Row): void {
    if (this.loading() || !this.canPickCategory() || row.group.categoryId === null) {
      return;
    }
    this.category.set({ id: row.group.categoryId, name: row.name });
    this.by.set('MERCHANT'); // dentro una categoria, raggruppare per categoria non direbbe niente
    this.load();
  }

  clearCategory(): void {
    this.category.set(null);
    this.by.set('CATEGORY');
    this.load();
  }

  onCurrency(event: Event): void {
    this.currency.set((event.target as HTMLSelectElement).value);
    this.load();
  }

  /** Tutto da capo: la serie delle barre e, della barra guardata, l'elenco. */
  private load(): void {
    this.loading.set(true);
    this.fetch(
      this.api.exploreSeries({
        metric: this.metric(),
        period: this.period(),
        categoryId: this.category()?.id ?? null,
        currency: this.currency(),
      }),
      this.expectedBar(),
    );
  }

  /**
   * La barra che si guarderà, se si sa già prima che arrivi la serie: cambiando categoria, o passando da Spese a
   * Entrate, i periodi delle barre restano quelli. Così elenco e serie si chiedono insieme e si aspetta la metà; null
   * se il periodo o la valuta sono altri.
   */
  private expectedBar(): Bar | null {
    const series = this.series();
    const currency = this.currency();
    if (
      series === null ||
      series.period !== this.period() ||
      (currency !== null && currency !== series.currency)
    ) {
      return null;
    }
    const bar = series.bars[this.selected() ?? lastPastBar(series.bars)];
    return bar ? { from: bar.from, to: bar.to, currency: series.currency } : null;
  }

  /** Solo l'elenco: le barre restano quelle (un'altra barra, un altro raggruppamento). */
  private loadList(): void {
    const series = this.series();
    if (series === null || this.loading()) {
      this.load(); // la serie sta già cambiando: quella mostrata è vecchia
      return;
    }
    this.groupsLoading.set(true);
    this.fetch(of(series));
  }

  /** Chiede quello che manca e, quando c'è tutto, lo mostra in un colpo solo. */
  private fetch(series$: Observable<ExploreSeries>, expected: Bar | null = null): void {
    this.remember();
    const request = ++this.lastRequest;
    const choice = { metric: this.metric(), by: this.by(), category: this.category() };
    const selected = this.selected();
    const expectedList$ = expected && this.fetchList(choice, expected).pipe(shareReplay(1));
    expectedList$?.subscribe(); // parte subito, senza aspettare la serie
    series$
      .pipe(
        switchMap((series) => {
          // Una barra che nella serie nuova non c'è, o non è ancora successa: l'ultima.
          const valid = selected !== null && series.bars[selected]?.future === false;
          const index = valid ? selected : lastPastBar(series.bars);
          const bar = { ...series.bars[index], currency: series.currency };
          const asExpected =
            bar.from === expected?.from &&
            bar.to === expected.to &&
            bar.currency === expected.currency;
          const list$ = asExpected && expectedList$ ? expectedList$ : this.fetchList(choice, bar);
          return list$.pipe(
            map(({ error, ...list }) => ({
              view: { ...choice, series, index, ...list },
              selected: valid ? selected : null,
              error,
            })),
          );
        }),
      )
      .subscribe({
        next: ({ view, selected, error }) => {
          if (request === this.lastRequest) {
            this.view.set(view);
            this.selected.set(selected);
            this.finish(error);
          }
        },
        error: (response) => {
          if (request === this.lastRequest) {
            this.finish(
              response.status === 400
                ? (response.error?.detail ?? $localize`Richiesta non valida.`)
                : $localize`Impossibile caricare l'analisi: il backend è avviato?`,
            );
          }
        },
      });
  }

  /** I gruppi della barra e, con una categoria scelta, i suoi movimenti (al massimo 200: un mese ne ha molti meno). */
  private fetchList(
    { metric, by, category }: Pick<View, 'metric' | 'by' | 'category'>,
    bar: Bar,
  ): Observable<Pick<View, 'groups' | 'movements'> & { error: string | null }> {
    const categoryId = category?.id ?? null;
    const groups$ = this.api
      .exploreGroups({
        metric,
        from: bar.from,
        to: bar.to,
        by,
        categoryId,
        currency: bar.currency,
      })
      .pipe(
        map((groups) => ({ groups, error: null })),
        // Niente elenco "vecchio" sotto un titolo nuovo: si toglie, e si dice perché.
        catchError((response) =>
          of({
            groups: null,
            error: (response.error?.detail ??
              $localize`Impossibile caricare i movimenti del periodo.`) as string,
          }),
        ),
      );
    const movements$ =
      categoryId === null
        ? of([])
        : this.api
            .transactions({
              accountId: null,
              type: null,
              uncategorized: false,
              from: bar.from,
              to: bar.to,
              text: '',
              categoryId,
              page: 0,
              size: 200,
            })
            .pipe(
              map((page) => page.items),
              catchError(() => of([])), // senza i movimenti la pagina resta utile: si vedono i gruppi
            );
    return forkJoin({ list: groups$, movements: movements$ }).pipe(
      map(({ list, movements }) => ({ ...list, movements })),
    );
  }

  private finish(error: string | null): void {
    this.picked.set(null);
    this.error.set(error);
    this.loading.set(false);
    this.groupsLoading.set(false);
  }

  /** Le scelte nell'indirizzo, senza aggiungere un passo alla cronologia (replaceUrl). */
  private remember(): void {
    const slug = <T>(list: { value: T; slug: string }[], value: T) =>
      list.find((x) => x.value === value)?.slug;
    const category = this.category();
    this.router.navigate([], {
      relativeTo: this.route,
      replaceUrl: true,
      queryParams: {
        cosa: slug(METRICS, this.metric()),
        periodo: slug(PERIODS, this.period()),
        per: slug(GROUPINGS, this.by()),
        categoria: category?.id ?? null,
        nome: category?.name ?? null,
        barra: this.selected(),
      },
    });
  }

  private toRows(groups: ExploreGroup[]): Row[] {
    const currency = this.series()?.currency ?? 'EUR';
    const total = groups.reduce((t, g) => t + Math.max(0, g.amount), 0);
    const highest = Math.max(1, ...groups.map((g) => g.amount));
    return groups.map((group) => ({
      group,
      name:
        group.name ??
        (this.view()?.by === 'CATEGORY'
          ? $localize`Senza categoria`
          : $localize`Senza descrizione`),
      share: total > 0 ? `${Math.round((Math.max(0, group.amount) / total) * 100)}%` : '',
      note: this.privacy.hide(groupNote(group, (v) => this.euros(v, currency))), // anche il segno (docs/42)
      width: Math.max(0, (group.amount / highest) * 100),
    }));
  }

  /** Un importo senza decimali: "1.284 €"; con `signed`, anche il segno più ("+829 €"). */
  private euros(value: number, currency: string, signed = false): string {
    const text = formatCurrency(
      Math.abs(value),
      this.locale,
      currency === 'EUR' ? '€' : currency,
      currency,
      '1.0-0',
    );
    const sign = value < 0 ? '−' : signed && value > 0 ? '+' : '';
    // Con la modalità discreta, le cifre (e il segno) nascoste (docs/42).
    return this.privacy.hide(sign + text);
  }
}

/** La riga sotto un gruppo: la differenza dal solito, o quanti movimenti. Esportata per i test. */
export function groupNote(group: ExploreGroup, euros: (v: number) => string): string {
  const count = plural(group.movements, {
    one: $localize`1 movimento`,
    other: $localize`${group.movements}:movements: movimenti`,
  });
  if (group.usual === null) {
    return count;
  }
  const difference = group.amount - group.usual;
  if (Math.abs(difference) < SAME_AS_USUAL) {
    return $localize`${count}:count: · come al solito`;
  }
  return $localize`${count}:count: · ${difference > 0 ? '+' : '−'}:value:${euros(Math.abs(difference))}:amount: sul solito`;
}
