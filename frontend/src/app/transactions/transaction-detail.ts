import {
  Component,
  ElementRef,
  OnInit,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Observable, catchError, defer, forkJoin, map, of, shareReplay } from 'rxjs';

import { WITHOUT_CATEGORY, categoryGroups, kindOf, needsCategory } from '../api/category-groups';
import { TYPES, TYPE_LABELS } from '../api/labels';
import {
  Account,
  Category,
  CategoryChange,
  Transaction,
  TransactionDetail as Detail,
  TransactionOrigin,
  TransactionType,
  UsedCategories,
} from '../api/models';
import { WalletApi } from '../api/wallet-api';
import { MerchantChange, MerchantUnion } from '../merchants/merchant-union';
import { MoneyPipe } from '../privacy/money.pipe';
import { nameOf } from './day-groups';
import { Renamed, TransactionsChanged } from './transactions-changed';
import { AccountsStore, shortAccountName } from '../accounts/accounts-store';
import { Avatar } from './avatar';
import { LocalDatePipe } from '../text/dates';
import { readable } from '../text/readable';
import { UpperFirstPipe } from '../text/upper-first.pipe';

/** Che effetto ha ogni tipo sui totali: la riga sotto il nome, nel foglio "Conta come". */
export const TYPE_HINTS: Record<TransactionType, string> = {
  EXPENSE: $localize`Conta nelle spese e nella sua categoria`,
  INCOME: $localize`Conta nelle entrate`,
  INTERNAL_TRANSFER: $localize`Soldi tra due tuoi conti: né spesa né entrata`,
  CARD_SETTLEMENT: $localize`L'addebito del saldo della carta: le spese sono già contate una per una`,
  INVESTMENT_DEPOSIT: $localize`Verso un tuo conto di investimento: tenuto a parte`,
  INVESTMENT_WITHDRAWAL: $localize`Da un tuo conto di investimento: tenuto a parte`,
  SECURITIES_BUY: $localize`Investimenti: tenuto a parte`,
  SECURITIES_SELL: $localize`Investimenti: tenuto a parte`,
  INVESTMENT_INCOME: $localize`Rendite degli investimenti: tenute a parte`,
  WITHHOLDING_TAX: $localize`Trattenuta su una cedola o un dividendo: si toglie dalla rendita`,
  INVESTMENT_TAX: $localize`Bollo, capital gain, Tobin tax: tenute a parte`,
  IGNORED: $localize`Resta nell'elenco, fuori da tutti i totali`,
  TO_REVIEW: $localize`Fuori dai totali finché non lo classifichi`,
};

const ORIGINS: Record<TransactionOrigin, string> = {
  BANK: $localize`dalla banca, con la sincronizzazione`,
  CSV: $localize`da un file CSV`,
  TRADE_REPUBLIC_FILE: $localize`dal file di Trade Republic`,
};

/** La proposta dopo un cambio di categoria: gli altri movimenti dell'esercente che avevano la vecchia. */
interface SimilarProposal {
  from: string; // il nome della vecchia categoria
  to: string;
  categoryId: number | null;
  movements: Transaction[];
}

/** Una correzione fatta, con quello che serve per annullarla. */
interface Done {
  text: string;
  undo: Observable<unknown> | null; // null: niente da annullare con un tocco
  changes: CategoryChange[]; // le categorie di prima, per aggiungerci quelle dei simili
  renamed?: Renamed; // annullando un'unione: l'esercente che torna quello di prima
}

/**
 * Il dettaglio di un movimento (docs/37): tutti i suoi dati, la categoria (e perché ha quella), "conta come",
 * l'esercente con i suoi movimenti, la nota. Cambiando la categoria propone di spostare anche gli altri movimenti
 * dello stesso esercente che avevano la vecchia, e ogni correzione si può annullare.
 */
@Component({
  selector: 'app-transaction-detail',
  imports: [Avatar, LocalDatePipe, MerchantUnion, MoneyPipe, RouterLink, UpperFirstPipe],
  templateUrl: './transaction-detail.html',
})
export class TransactionDetail implements OnInit {
  private readonly api = inject(WalletApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly changed = inject(TransactionsChanged);

  protected readonly types = TYPES;
  protected readonly typeLabels = TYPE_LABELS;
  protected readonly typeHints = TYPE_HINTS;
  protected readonly origins = ORIGINS;
  protected readonly nameOf = nameOf;
  protected readonly maxNoteLength = 300;
  /** I testi che il template usa dentro un'espressione, dove non si possono marcare per la traduzione. */
  protected readonly noCategory = $localize`Nessuna categoria`;
  protected readonly uncategorized = $localize`Senza categoria`;
  protected readonly toReview = $localize`:Un movimento senza tipo:Da verificare`;
  protected readonly countsAs = $localize`Conta come`;
  protected readonly chooseACategory = $localize`Scegli una categoria`;
  /** Dentro "Categoria cambiata in «quella delle regole»." */
  protected readonly ofTheRules = $localize`quella delle regole`;

  protected readonly detail = signal<Detail | null>(null);
  protected readonly error = signal<string | null>(null);
  /** Si parte dai conti già noti, poi si aggiornano: il nome del conto c'è dal primo momento. */
  protected readonly accounts = signal<Account[]>(inject(AccountsStore).accounts());
  /** I conti si sanno (o non si sono potuti leggere)? Prima, i movimenti comparirebbero senza il nome del loro conto. */
  protected readonly accountsReady = signal(this.accounts().length > 0);
  protected readonly categories = signal<Category[]>([]);

  /** Il foglio aperto: la scelta della categoria o del tipo; null = nessuno. */
  protected readonly sheet = signal<'category' | 'type' | null>(null);
  protected readonly categorySearch = signal('');
  protected readonly used = signal<UsedCategories | null>(null);

  protected readonly proposal = signal<SimilarProposal | null>(null);
  protected readonly done = signal<Done | null>(null);
  protected readonly showRaw = signal(false);
  protected readonly editingNote = signal(false);

  /** Il movimento dell'indirizzo: durante il caricamento, `detail` è ancora quello di prima. */
  private currentId = 0;
  /** Il numero dell'ultima richiesta: conta solo la sua risposta. */
  private lastRequest = 0;
  /** Le categorie già usate per l'esercente, chieste insieme al movimento: aprendo il foglio ci sono già. */
  private used$: Observable<UsedCategories | null> = of(null);

  private readonly dialog = viewChild<ElementRef<HTMLDialogElement>>('sheetDialog');

  protected readonly transaction = computed(() => this.detail()?.transaction ?? null);

  protected readonly accountName = computed(() => {
    const t = this.transaction();
    const account = t === null ? undefined : this.accounts().find((a) => a.id === t.accountId);
    return account ? shortAccountName(account, this.accounts()) : '';
  });

  /**
   * La categoria non serve (docs/categorie-e-tipi.md): un acquisto di titoli, un giroconto... senza categoria. Al
   * posto di "Nessuna categoria", che sembrerebbe un buco da riempire, la scheda dice perché non serve; chi la vuole
   * la può aggiungere lo stesso.
   */
  protected readonly categoryNotNeeded = computed(() => {
    const t = this.transaction();
    return t !== null && t.category === null && !needsCategory(t.type);
  });

  /** "Per un acquisto di titoli non serve una categoria: il tipo dice già che cos'è." */
  protected readonly notNeededText = computed(() => {
    const type = this.transaction()?.type;
    const what = (type && WITHOUT_CATEGORY[type]) ?? $localize`questo tipo di movimento`;
    return $localize`Per ${what}:what: non serve una categoria: il tipo dice già che cos'è.`;
  });

  /** La frase di un movimento senza categoria che ne vuole una: nella pagina, "crea una regola" è un link. */
  protected readonly noCategoryText = $localize`Nessuna categoria: sceglila tu, o crea una regola.`;

  /** Perché ha questa categoria, in una frase. */
  protected readonly categoryWhy = computed(() => {
    const d = this.detail();
    if (d === null) {
      return '';
    }
    switch (d.categoryOrigin) {
      case 'MANUAL':
        return $localize`Scelta da te: le regole non la cambiano.`;
      case 'RULE':
        return d.ruleName
          ? $localize`Messa dalla regola «${d.ruleName}:ruleName:».`
          : $localize`Messa da una regola.`;
      default:
        if (d.transaction.type === null || d.transaction.type === 'TO_REVIEW') {
          return $localize`Nessuna categoria: prima scegli il tipo, in «Conta come».`;
        }
        return needsCategory(d.transaction.type)
          ? this.noCategoryText
          : $localize`Nessuna categoria.`;
    }
  });

  /** I dati originali, rientrati per leggerli; com'erano se non sono JSON. */
  protected readonly rawText = computed(() => {
    const raw = this.detail()?.rawJson ?? '';
    try {
      return JSON.stringify(JSON.parse(raw), null, 2);
    } catch {
      return raw;
    }
  });

  /** Le categorie del foglio: quelle già usate per l'esercente in cima, poi i gruppi; filtrate dalla ricerca. */
  protected readonly categorySections = computed(() => {
    const t = this.transaction();
    const search = this.categorySearch().trim().toLowerCase();
    const matches = (name: string) => search === '' || name.toLowerCase().includes(search);
    const sections: { title: string; items: { id: number; name: string }[] }[] = [];
    const used = this.used();
    if (used && used.categories.length > 0 && search === '') {
      sections.push({
        title: $localize`Già usate per «${used.word}:word:…»`,
        items: used.categories.map((u) => ({ id: u.categoryId, name: u.category })),
      });
    }
    if (t !== null) {
      for (const group of categoryGroups(this.categories(), kindOf(t.type))) {
        const items = group.categories.filter((c) => matches(c.name));
        if (items.length > 0) {
          sections.push({
            title: group.label,
            items: items.map((c) => ({ id: c.id, name: c.name })),
          });
        }
      }
    }
    return sections;
  });

  /** "Crea una regola" ha senso solo se i movimenti dell'esercente stanno in una categoria sola. */
  protected readonly ruleAdvice = computed<'link' | 'mixed' | null>(() => {
    const d = this.detail();
    if (d === null || (d.categoryOrigin !== 'MANUAL' && d.transaction.manualType === null)) {
      return null;
    }
    return d.merchant !== null && d.merchant.categories > 1 ? 'mixed' : 'link';
  });

  constructor() {
    // Il foglio è un <dialog>: showModal() lo apre sopra la pagina (con lo sfondo scuro, il tasto Esc, il focus
    // dentro), close() lo chiude. Lo apriamo e chiudiamo seguendo il signal `sheet`.
    effect(() => {
      const dialog = this.dialog()?.nativeElement;
      if (!dialog) {
        return;
      }
      if (this.sheet() !== null && !dialog.open) {
        dialog.showModal?.();
      } else if (this.sheet() === null && dialog.open) {
        dialog.close();
      }
    });
  }

  ngOnInit(): void {
    this.api.accounts().subscribe({
      next: (accounts) => {
        this.accounts.set(accounts);
        this.accountsReady.set(true);
      },
      error: () => this.accountsReady.set(true),
    });
    this.api.categories().subscribe({ next: (categories) => this.categories.set(categories) });
    // paramMap è un Observable: passando da un movimento all'altro (/movimenti/41 → /movimenti/42) la pagina
    // resta la stessa e cambia solo l'id.
    this.route.paramMap.subscribe((params) => {
      this.currentId = Number(params.get('id'));
      this.load(
        of(() => {
          this.proposal.set(null);
          this.done.set(null);
          this.showRaw.set(false);
          this.editingNote.set(false);
        }),
      );
    });
  }

  /**
   * Carica il movimento e lo mostra una volta sola, con tutto quello che cambia insieme a lui: la conferma di una
   * correzione, la proposta per i movimenti simili... Una cosa alla volta, la scheda si spostava tre volte di seguito
   * (docs/caricamento-senza-scatti.md).
   *
   * @param together$ dà la funzione da eseguire nel momento in cui il movimento si mostra
   */
  private load(together$: Observable<() => void> = of(() => undefined)): void {
    const id = this.currentId;
    const request = ++this.lastRequest;
    this.error.set(null);
    forkJoin({
      together: together$,
      loaded: this.api.transaction(id).pipe(
        map((detail) => ({ detail, error: null as string | null })),
        catchError((response) =>
          of({
            detail: null,
            error:
              response.status === 404
                ? $localize`Questo movimento non esiste più.`
                : $localize`Impossibile caricare il movimento: il backend è avviato?`,
          }),
        ),
      ),
    }).subscribe(({ together, loaded }) => {
      if (request !== this.lastRequest) {
        return;
      }
      together();
      this.error.set(loaded.error);
      if (loaded.detail !== null) {
        this.detail.set(loaded.detail);
        this.used$ = this.api.usedCategories(id).pipe(
          catchError(() => of(null)),
          shareReplay(1),
        );
        this.used$.subscribe();
      }
    });
  }

  /** Dopo una correzione: ricarica il dettaglio (vedi {@link load}) e avvisa l'elenco. */
  private refresh(together$?: Observable<() => void>, renamed: Renamed | null = null): void {
    this.load(together$);
    this.changed.notify(renamed);
  }

  openCategories(): void {
    const t = this.transaction();
    if (t === null) {
      return;
    }
    // Di solito la risposta c'è già, e il foglio si apre subito. Aprendolo prima di averla, il gruppo "Già usate"
    // compariva in cima un attimo dopo e spingeva giù le categorie, anche sotto il dito.
    this.used$.subscribe((used) => {
      this.categorySearch.set('');
      this.used.set(used);
      this.sheet.set('category');
    });
  }

  /**
   * La categoria scelta nel foglio. Poi: se lo stesso esercente ha altri movimenti con la vecchia categoria, li
   * propone; altrimenti dice che è fatto. In entrambi i casi si può annullare.
   */
  chooseCategory(categoryId: number | null, name: string): void {
    const t = this.transaction();
    this.sheet.set(null);
    if (t === null || categoryId === t.categoryId) {
      return;
    }
    const undo: CategoryChange[] = [{ id: t.id, categoryId: t.manualCategoryId }];
    const before = { id: t.categoryId, name: t.category ?? $localize`senza categoria` };
    this.api.correctCategory(t.id, categoryId).subscribe({
      next: () => {
        // I simili sono un di più: se non arrivano, la categoria è comunque cambiata.
        const similar$: Observable<Transaction[]> = this.detail()?.merchant
          ? this.api.similarTransactions(t.id, before.id).pipe(catchError(() => of([])))
          : of([]);
        this.refresh(
          similar$.pipe(
            map((movements) => () => {
              this.done.set(
                this.categoriesDone($localize`Categoria cambiata in «${name}:name:».`, undo),
              );
              this.proposal.set(
                movements.length > 0
                  ? { from: before.name, to: name, categoryId, movements }
                  : null,
              );
            }),
          ),
        );
      },
      error: (response) =>
        this.error.set(response.error?.detail ?? $localize`La categoria non è stata salvata.`),
    });
  }

  /** "Sposta anche quelli". */
  moveSimilar(): void {
    const p = this.proposal();
    const previous = this.done()?.changes ?? [];
    if (p === null) {
      return;
    }
    const changes = p.movements.map((m) => ({ id: m.id, categoryId: p.categoryId }));
    this.api.changeCategories(changes).subscribe({
      next: (before) => {
        const n = changes.length + 1;
        this.refresh(
          of(() => {
            this.proposal.set(null);
            this.done.set(
              this.categoriesDone($localize`Spostati ${n}:n: movimenti in «${p.to}:to:».`, [
                ...before,
                ...previous,
              ]),
            );
          }),
        );
      },
      error: (response) =>
        this.error.set(response.error?.detail ?? $localize`I movimenti non sono stati spostati.`),
    });
  }

  /** "Solo questo". */
  onlyThis(): void {
    this.proposal.set(null);
    const d = this.done();
    if (d !== null) {
      this.done.set({ ...d, text: $localize`Spostato solo questo movimento.` });
    }
  }

  private categoriesDone(text: string, changes: CategoryChange[]): Done {
    return { text, changes, undo: defer(() => this.api.changeCategories(changes)) };
  }

  /** L'esercente è stato unito a un altro, o separato: il riepilogo nuovo e la conferma arrivano insieme. */
  onUnited(change: MerchantChange): void {
    const before = this.detail()?.merchant;
    if (!before) {
      return;
    }
    const back: Renamed = {
      from: change.merchant.key,
      to: { key: before.key, name: before.name },
    };
    this.refresh(
      of(() => {
        this.proposal.set(null);
        this.done.set({ text: change.text, undo: change.undo, changes: [], renamed: back });
      }),
      { from: before.key, to: change.merchant },
    );
  }

  /** "Annulla": rimette le scelte di prima, a tutti i movimenti toccati; o separa gli esercenti appena uniti. */
  undo(): void {
    const done = this.done();
    if (!done?.undo) {
      return;
    }
    done.undo.subscribe({
      next: () => {
        this.refresh(
          of(() => {
            this.done.set(null);
            this.proposal.set(null);
          }),
          done.renamed,
        );
      },
      error: () => this.error.set($localize`Non è stato possibile annullare.`),
    });
  }

  /** Il tipo scelto nel foglio "Conta come"; null = torna a deciderlo l'app. */
  chooseType(type: TransactionType | null): void {
    const t = this.transaction();
    this.sheet.set(null);
    if (t === null) {
      return;
    }
    this.api.correctType(t.id, type).subscribe({
      next: () => this.refresh(),
      error: () => this.error.set($localize`La correzione non è stata salvata.`),
    });
  }

  acceptSuggestion(): void {
    const s = this.detail()?.suggestion;
    if (s) {
      this.api.acceptCategorySuggestion(s.merchantKey, s.categoryId).subscribe({
        next: () => this.refresh(),
        error: () => this.error.set($localize`Il suggerimento non è stato accettato.`),
      });
    }
  }

  dismissSuggestion(): void {
    const s = this.detail()?.suggestion;
    if (s) {
      this.api.dismissCategorySuggestion(s.merchantKey, s.categoryId).subscribe({
        next: () => this.refresh(),
      });
    }
  }

  saveNote(note: string): void {
    const t = this.transaction();
    if (t === null) {
      return;
    }
    this.api.changeNote(t.id, note.trim() === '' ? null : note).subscribe({
      next: () => {
        this.refresh(of(() => this.editingNote.set(false)));
      },
      error: (response) =>
        this.error.set(response.error?.detail ?? $localize`La nota non è stata salvata.`),
    });
  }

  /** "Tutti i movimenti di questo esercente": l'elenco mostra il suo gruppo, senza altri filtri. */
  showMerchant(): void {
    const merchant = this.detail()?.merchant;
    if (merchant) {
      this.changed.showMerchant({ key: merchant.key, name: merchant.name });
      this.router.navigate(['/movimenti'], {
        queryParams: { merchant: merchant.key, merchantName: merchant.name.slice(0, 100) },
      });
    }
  }

  /** Il nome del gruppo, quando non è già quello scritto in cima alla scheda: "Amazon" per "Amazon* AI9hx0y25". */
  protected readonly groupName = computed(() => {
    const d = this.detail();
    const name = readable(d?.merchant?.name ?? '');
    return d === null || name === nameOf(d.transaction) ? '' : name;
  });

  /** Il foglio si è chiuso da solo (Esc, o un clic fuori): il signal si allinea. */
  onSheetClosed(): void {
    this.sheet.set(null);
  }

  /** Un clic sullo sfondo scuro (fuori dal contenuto del foglio) lo chiude. */
  onSheetClick(event: MouseEvent): void {
    if (event.target === this.dialog()?.nativeElement) {
      this.sheet.set(null);
    }
  }

  /**
   * I dati per "crea una regola da questa correzione": la pagina Regole li legge dall'indirizzo e compila il modulo.
   * Come testo proponiamo la controparte o, se manca, la causale: l'utente può accorciarlo.
   */
  protected ruleParams(t: Transaction): Record<string, string> {
    return {
      pattern: (t.counterparty || t.description || '').replace(/\s+/g, ' ').trim().slice(0, 200),
      resultType: t.type ?? 'EXPENSE',
      amountSign: t.amount < 0 ? 'NEGATIVE' : 'POSITIVE',
      categoryId: t.categoryId !== null ? String(t.categoryId) : '',
    };
  }

  /** Come ruleParams, ma la regola guarda il codice dell'operazione mandato dalla banca invece del testo. */
  protected bankCodeRuleParams(t: Transaction, bankCode: string): Record<string, string> {
    return { ...this.ruleParams(t), pattern: bankCode.slice(0, 200), matchField: 'BANK_CODE' };
  }

  /** Il nome di un tipo; per un'entrata, "Spesa" vuol dire rimborso di una spesa. */
  protected typeLabel(t: Transaction, type: TransactionType): string {
    return type === 'EXPENSE' && t.amount > 0
      ? $localize`Rimborso di una spesa`
      : this.typeLabels[type];
  }
}
