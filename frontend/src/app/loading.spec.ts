import { registerLocaleData } from '@angular/common';
import localeIt from '@angular/common/locales/it';
import { LOCALE_ID, Type } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject, Subject } from 'rxjs';

import { AccountsPage } from './accounts/accounts-page';
import { AlertsPanel } from './alerts/alerts-panel';
import { WalletApi } from './api/wallet-api';
import { BrowserLocation } from './api/browser-location';
import { BudgetPage, addMonths, monthOf } from './budget/budget-page';
import { CategoryPage } from './explore/category-page';
import { ExplorePage } from './explore/explore-page';
import { LinkPage } from './link/link-page';
import { OverviewPage } from './overview/overview-page';
import { SubscriptionsPage } from './subscriptions/subscriptions-page';
import { SuggestionsPanel } from './suggestions/suggestions-panel';
import { TransactionDetail } from './transactions/transaction-detail';
import { TransactionsChanged } from './transactions/transactions-changed';
import { TransactionsPage } from './transactions/transactions-page';

/** Una chiamata al backend rimasta in attesa: risponde quando lo decide il test. */
interface Call {
  name: string;
  args: unknown[];
  answer: Subject<unknown>;
}

const THIS_MONTH = monthOf(new Date());
const LAST_MONTH = addMonths(THIS_MONTH, -1);

/**
 * La regola di docs/caricamento-senza-scatti.md, controllata pagina per pagina: dopo un tocco il contenuto resta quello
 * di prima finché i dati nuovi non sono arrivati TUTTI, poi cambia una volta sola; e conta solo l'ultima richiesta.
 *
 * Qui il backend finto non risponde da solo: ogni chiamata resta in attesa, e il test la fa arrivare quando vuole,
 * anche nell'ordine sbagliato. Con le risposte immediate degli altri test questi difetti non si vedono.
 */
describe('loading without jumps', () => {
  let calls: Call[];
  let params: BehaviorSubject<ReturnType<typeof convertToParamMap>>;

  beforeEach(() => {
    registerLocaleData(localeIt);
    calls = [];
    params = new BehaviorSubject(convertToParamMap({ id: '1' }));
    const api = new Proxy(
      {},
      {
        get: (_, name) =>
          typeof name === 'symbol' || name === 'then'
            ? undefined
            : (...args: unknown[]) => {
                const call = { name, args, answer: new Subject<unknown>() };
                calls.push(call);
                return call.answer;
              },
      },
    );
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: WalletApi, useValue: api },
        { provide: LOCALE_ID, useValue: 'it-IT' },
        {
          provide: BrowserLocation,
          useValue: { go: () => undefined, origin: () => 'http://localhost' },
        },
        {
          provide: ActivatedRoute,
          useValue: {
            paramMap: params,
            snapshot: { queryParamMap: convertToParamMap({}), paramMap: params.value },
          },
        },
      ],
    });
  });

  /** Fa arrivare la risposta della chiamata `name` più vecchia (o più nuova) ancora in attesa. */
  function arrive(name: string, value: unknown, which: 'first' | 'last' = 'first'): void {
    const waiting = calls.filter((c) => c.name === name);
    const call = which === 'first' ? waiting[0] : waiting.at(-1);
    if (!call) {
      throw new Error(`${name} non è in attesa: ${calls.map((c) => c.name).join(', ')}`);
    }
    calls.splice(calls.indexOf(call), 1);
    call.answer.next(value);
    call.answer.complete();
  }

  async function open<T>(type: Type<T>): Promise<{ fixture: ComponentFixture<T>; page: Element }> {
    const fixture = TestBed.createComponent(type);
    await fixture.whenStable();
    return { fixture, page: fixture.nativeElement as Element };
  }

  const textOf = (element: Element | null) => (element?.textContent ?? '').replace(/\s+/g, ' ');

  function click(page: Element, text: string): void {
    const button = Array.from(page.querySelectorAll('button')).find(
      (b) => textOf(b).trim().startsWith(text) || b.getAttribute('aria-label') === text,
    );
    if (!button) {
      throw new Error(`nessun pulsante "${text}"`);
    }
    button.click();
  }

  // ---- Analisi: il difetto del video ----

  const series = (values: number[], metric = 'EXPENSES') => ({
    metric,
    period: 'YEAR',
    categoryId: null,
    currency: 'EUR',
    currencies: ['EUR'],
    unit: 'MONTH',
    bars: values.map((value, i) => ({
      from: `2026-0${i + 1}-01`,
      to: `2026-0${i + 1}-28`,
      value,
      future: false,
    })),
    averagePerUnit: null,
    usualMonths: 0,
  });
  const group = (categoryId: number | null, name: string, amount: number) => ({
    key: name,
    categoryId,
    name,
    amount,
    movements: 2,
    usual: null,
  });
  const groups = (by: string, list: unknown[]) => ({
    metric: 'EXPENSES',
    by,
    from: '2026-02-01',
    to: '2026-02-28',
    currency: 'EUR',
    total: 100,
    groups: list,
    income: [],
    expenses: [],
  });

  it('Analisi: tapping a category keeps the list as it is until everything has arrived', async () => {
    const { fixture, page } = await open(ExplorePage);
    arrive('exploreSeries', series([50, 100]));
    arrive('exploreGroups', groups('CATEGORY', [group(1, 'Shopping', 70), group(2, 'Bar', 30)]));
    await fixture.whenStable();
    const row = page.querySelector('.group-row')!;
    const before = textOf(page.querySelector('.explore'));
    expect(before).toContain('Shopping');

    (row as HTMLElement).click();
    await fixture.whenStable();
    // La riga è lo stesso elemento di prima: rifacendola, la sua barra ripartirebbe da zero.
    expect(page.querySelector('.group-row')).toBe(row);

    arrive('exploreSeries', { ...series([20, 70]), categoryId: 1 });
    await fixture.whenStable();
    expect(page.querySelector('.group-row')).toBe(row); // la serie da sola non basta: mancano gli esercenti

    arrive('exploreGroups', groups('MERCHANT', [group(null, 'Amazon', 70)]));
    if (calls.some((c) => c.name === 'transactions')) {
      await fixture.whenStable();
      expect(page.querySelector('.group-row')).toBe(row); // né gli esercenti senza i movimenti
      arrive('transactions', { items: [], totalItems: 0, page: 0, size: 20 });
    }
    await fixture.whenStable();
    expect(textOf(page.querySelector('.explore'))).toContain('Amazon');
    expect(row.isConnected).toBe(false);
  });

  // ---- Riepilogo ----

  const overview = (month: string, spent: number) => ({
    month,
    day: `${month}-20`,
    daysInMonth: 30,
    currency: 'EUR',
    currencies: ['EUR'],
    spent,
    spentYear: 900,
    income: 2000,
    spentByDay: [spent],
    usualMonths: 0,
    usualSoFar: null,
    usualMonth: null,
    usualByDay: [],
    categories: [],
    upcoming: [],
    toReview: 0,
    suggestions: 0,
  });

  it('Riepilogo: with the arrows the title changes at once, everything else with its data', async () => {
    const { fixture, page } = await open(OverviewPage);
    arrive('overview', overview(THIS_MONTH, 500));
    await fixture.whenStable();
    const title = textOf(page.querySelector('h1'));
    const before = textOf(page.querySelector('.overview'));

    click(page, 'Mese precedente');
    await fixture.whenStable();
    expect(textOf(page.querySelector('h1'))).not.toBe(title);
    expect(textOf(page.querySelector('.overview'))).toBe(before);

    arrive('overview', overview(LAST_MONTH, 800));
    await fixture.whenStable();
    expect(textOf(page.querySelector('.overview'))).toContain('Entrate del mese');
  });

  // ---- Avvisi e suggerimenti: riquadri in cima, che possono arrivare dopo la pagina ----

  const alert = {
    kind: 'BUDGET_OVER',
    severity: 'WARNING',
    bank: null,
    country: null,
    account: null,
    date: null,
    daysLeft: null,
    items: ['Shopping'],
    message: null,
  };

  it('Avvisi: they open slowly the first time, and are already there coming back', async () => {
    const first = await open(AlertsPanel);
    arrive('alerts', [alert]);
    await first.fixture.whenStable();
    expect(first.page.querySelector('app-late-panel')?.classList).toContain('opening');
    first.fixture.destroy();

    const second = await open(AlertsPanel);
    expect(textOf(second.page)).toContain('Shopping'); // prima ancora della risposta
    expect(second.page.querySelector('.opening')).toBeNull();
    const shown = second.page.querySelector('.alert');
    arrive('alerts', [{ ...alert }]);
    await second.fixture.whenStable();
    expect(second.page.querySelector('.alert')).toBe(shown); // lo stesso avviso non si rifà
    expect(second.page.querySelector('.opening')).toBeNull();
  });

  it('Suggerimenti: the confirmation arrives with the new list', async () => {
    const suggestion = {
      merchantKey: 'GINO',
      merchantName: 'Gino',
      categoryId: 5,
      category: 'Bar',
      transactions: 3,
      examples: 1,
      model: null,
    };
    const ai = { enabled: false, model: '', toAsk: 0, job: null };
    const { fixture, page } = await open(SuggestionsPanel);
    arrive('categorySuggestions', [suggestion]);
    arrive('aiSuggestionsStatus', ai);
    await fixture.whenStable();
    const before = textOf(page);

    click(page, 'Accetta');
    arrive('acceptCategorySuggestion', { updated: 3 });
    await fixture.whenStable();
    expect(textOf(page)).toBe(before);

    arrive('categorySuggestions', []);
    arrive('aiSuggestionsStatus', ai);
    await fixture.whenStable();
    expect(textOf(page)).toContain('assegnata a 3 movimenti');
    expect(page.querySelector('.suggestion-list')).toBeNull();
  });

  // ---- Budget ----

  const budget = (spent: number) => ({
    id: 1,
    categoryId: 1,
    category: 'Shopping',
    currency: 'EUR',
    monthlyAmount: 100,
    spent,
    remaining: 100 - spent,
    expectedSoFar: 50,
    averageLast3Months: 40,
    status: 'OK',
  });

  it('Budget: no sentence of the new month with the numbers of the old one, and the last tap wins', async () => {
    const { fixture, page } = await open(BudgetPage);
    arrive('budgets', [budget(60)]);
    await fixture.whenStable();
    const list = () => textOf(page.querySelector('.budget-list'));
    const before = list();

    click(page, 'Mese precedente');
    click(page, 'Mese precedente');
    await fixture.whenStable();
    expect(list()).toBe(before);

    arrive('budgets', [budget(22)], 'last');
    await fixture.whenStable();
    const after = list();
    expect(after).toContain('Rispettati 1 su 1');
    expect(after).toContain('22,00');

    arrive('budgets', [budget(11)]); // la risposta del primo tocco, in ritardo
    await fixture.whenStable();
    expect(list()).toBe(after);
  });

  // ---- La pagina di una categoria ----

  it('Categoria: with two bars tapped in a row, the late answer of the first is ignored', async () => {
    const months = Array.from({ length: 3 }, (_, i) => ({
      month: addMonths(THIS_MONTH, i - 2),
      value: 100,
    }));
    const category = (month: string, amount: number) => ({
      categoryId: 1,
      name: 'Shopping',
      metric: 'EXPENSES',
      month,
      day: `${month}-20`,
      currency: 'EUR',
      amount,
      usualSoFar: null,
      usualMonth: null,
      usualMonths: 0,
      months,
      merchants: [],
      budget: null,
    });
    const { fixture, page } = await open(CategoryPage);
    arrive('categoryOverview', category(THIS_MONTH, 100));
    await fixture.whenStable();

    fixture.componentInstance.pickMonth(fixture.componentInstance['chartMonths']().length - 2);
    fixture.componentInstance.pickMonth(fixture.componentInstance['chartMonths']().length - 1);
    // Il mese di partenza c'è già: nessuna richiesta, e la prima non deve più contare.
    calls
      .filter((c) => c.name === 'categoryOverview')
      .forEach(() => arrive('categoryOverview', category(LAST_MONTH, 777)));
    await fixture.whenStable();
    expect(textOf(page)).not.toContain('777');
    expect(page.querySelector('.loading')).toBeNull();
  });

  // ---- Movimenti ----

  const movement = (id: number, changes = {}) => ({
    id,
    accountId: 2,
    status: 'BOOKED',
    bookingDate: '2026-10-24',
    valueDate: null,
    amount: -10,
    currency: 'EUR',
    counterparty: null,
    description: `NEGOZIO ${id}`,
    type: 'EXPENSE',
    categoryId: 1,
    category: 'Shopping',
    manualType: null,
    manualCategoryId: null,
    transferPeerId: null,
    note: null,
    ...changes,
  });
  const account = { id: 2, label: 'ING conto', bank: 'ING', displayName: null, currency: 'EUR' };

  it('Movimenti: the rows wait for the names of the accounts', async () => {
    const { fixture, page } = await open(TransactionsPage);
    arrive('transactions', { items: [movement(1)], totalItems: 1, page: 0, size: 50 });
    await fixture.whenStable();
    expect(page.querySelector('.movement')).toBeNull();

    calls.filter((c) => c.name === 'accounts').forEach(() => arrive('accounts', [account]));
    await fixture.whenStable();
    expect(textOf(page.querySelector('.movement'))).toContain('Shopping · ING');
  });

  it('Movimenti: "nothing found" speaks of the text searched, not of the one being typed', async () => {
    const { fixture, page } = await open(TransactionsPage);
    calls.filter((c) => c.name === 'accounts').forEach(() => arrive('accounts', [account]));
    fixture.componentInstance['text'].set('pippo');
    fixture.componentInstance.load();
    arrive('transactions', { items: [], totalItems: 0, page: 0, size: 50 }, 'last');
    fixture.componentInstance['text'].set('pippo e');
    await fixture.whenStable();
    expect(textOf(page.querySelector('.empty'))).toContain('"pippo"');
  });

  it('Dettaglio: a new category, its confirmation and the proposal appear together', async () => {
    const detail = (changes = {}) => ({
      transaction: movement(1, changes),
      rawJson: '{}',
      bankCode: null,
      importedAt: '2026-10-25T07:02:00Z',
      origin: 'BANK',
      categoryOrigin: 'MANUAL',
      ruleName: null,
      merchant: { key: 'N', name: 'N', movements: 2, total: -20, categories: 1, recent: [] },
      suggestion: null,
    });
    const { fixture, page } = await open(TransactionDetail);
    calls.filter((c) => c.name === 'accounts').forEach(() => arrive('accounts', [account]));
    arrive('transaction', detail());
    await fixture.whenStable();
    const card = () => textOf(page.querySelector('.detail'));
    const before = card();

    fixture.componentInstance.chooseCategory(2, 'Bar');
    arrive('correctCategory', movement(1));
    arrive('transaction', detail({ categoryId: 2, category: 'Bar' }));
    await fixture.whenStable();
    expect(card()).toBe(before);

    arrive('similarTransactions', [movement(9)]);
    await fixture.whenStable();
    expect(textOf(page.querySelector('.detail-row'))).toContain('Bar');
    expect(card()).toContain('Sposta anche');
  });

  it('Movimenti: a merchant united to another changes the list and the confirmation together', async () => {
    const { fixture, page } = await open(TransactionsPage);
    calls.filter((c) => c.name === 'accounts').forEach(() => arrive('accounts', [account]));
    TestBed.inject(TransactionsChanged).showMerchant({ key: 'BAR', name: 'Bar' });
    await fixture.whenStable();
    const list = (...ids: number[]) => ({
      items: ids.map((id) => movement(id)),
      totalItems: ids.length,
      page: 0,
      size: 50,
    });
    arrive('transactions', list(1), 'last');
    await fixture.whenStable();

    // Il foglio non si apre vuoto: aspetta gli esercenti.
    click(page, 'Unisci o separa esercenti');
    await fixture.whenStable();
    expect(page.querySelector('.sheet-body')).toBeNull();
    arrive('merchants', { merchants: [{ key: 'CAFFE', name: 'Caffè', movements: 1 }], unions: [] });
    await fixture.whenStable();
    click(page, 'Caffè');
    arrive('uniteMerchants', { id: 3, key: 'CAFFE', name: 'Caffè' });
    await fixture.whenStable();
    expect(page.querySelectorAll('.movement').length).toBe(1);
    expect(page.querySelector('.done')).toBeNull();

    arrive('transactions', list(1, 2), 'last');
    await fixture.whenStable();
    expect(page.querySelectorAll('.movement').length).toBe(2);
    expect(textOf(page.querySelector('.done'))).toContain('«Bar» ora si conta con «Caffè».');
  });

  // ---- Le altre pagine ----

  it('Abbonamenti: a confirmed one passes from a list to the other in one step', async () => {
    const suggestion = {
      merchantKey: 'SPOTIFY',
      currency: 'EUR',
      name: 'Spotify',
      frequency: 'MONTHLY',
      typicalAmount: 10.99,
      occurrences: 5,
      lastDate: '2026-10-05',
      nextDate: '2026-11-05',
    };
    const nothing = { subscriptions: [], totals: [], dismissed: [] };
    const { fixture, page } = await open(SubscriptionsPage);
    arrive('subscriptions', nothing);
    await fixture.whenStable();
    expect(textOf(page)).not.toContain('Nessun suggerimento'); // non si sa ancora
    arrive('subscriptionSuggestions', [suggestion]);
    await fixture.whenStable();
    const before = textOf(page);

    click(page, 'È un abbonamento');
    arrive('confirmSubscription', {});
    arrive('subscriptions', {
      ...nothing,
      totals: [{ currency: 'EUR', monthly: 10.99, yearly: 131.88 }],
    });
    await fixture.whenStable();
    expect(textOf(page)).toBe(before);

    arrive('subscriptionSuggestions', []);
    await fixture.whenStable();
    expect(textOf(page)).toContain('aggiunto agli abbonamenti');
    expect(textOf(page)).toContain('131,88');
    expect(page.querySelector('.suggestion')).toBeNull();
  });

  it('Conti: what is below the table comes with it, and coming back the table is already there', async () => {
    const first = await open(AccountsPage);
    expect(first.page.querySelector('form')).toBeNull();
    arrive('accounts', [account]);
    await first.fixture.whenStable();
    expect(first.page.querySelector('form')).not.toBeNull();
    expect(textOf(first.page)).not.toContain('0 collegamenti');
    first.fixture.destroy();

    const second = await open(AccountsPage);
    expect(textOf(second.page.querySelector('table'))).toContain('ING conto');
  });

  it('Collega: changing country keeps the old list, dimmed, and the last country wins', async () => {
    const bank = (name: string) => ({ name, country: 'IT', maxConsentDays: null });
    const { fixture, page } = await open(LinkPage);
    calls
      .filter((c) => c.name === 'setupStatus')
      .forEach(() =>
        arrive('setupStatus', {
          configured: true,
          source: 'ENV',
          applicationId: 'app',
          redirectUrl: 'http://localhost/callback',
          redirectUrls: ['http://localhost/callback'],
        }),
      );
    arrive('banks', [bank('ING')]);
    await fixture.whenStable();
    expect(textOf(page.querySelector('table'))).toContain('ING');

    const select = page.querySelector('.filters select') as HTMLSelectElement;
    for (const country of ['ES', 'FR']) {
      select.value = country;
      select.dispatchEvent(new Event('change'));
    }
    await fixture.whenStable();
    expect(textOf(page.querySelector('table.loading'))).toContain('ING');

    arrive('banks', [bank('BNP')], 'last');
    arrive('banks', [bank('BBVA')]);
    await fixture.whenStable();
    expect(textOf(page.querySelector('table'))).toContain('BNP');
    expect(page.querySelector('table.loading')).toBeNull();
  });
});
