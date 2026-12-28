import { HttpErrorResponse } from '@angular/common/http';
import { Component, OnInit, inject, signal } from '@angular/core';
import { NonNullableFormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';

import { ROLES, ROLE_LABELS } from '../api/labels';
import { Account, AccountOutcome, AccountRole } from '../api/models';
import { WalletApi } from '../api/wallet-api';
import { isTradeRepublic } from '../import/trade-republic';
import { MoneyPipe } from '../privacy/money.pipe';
import { LocalDatePipe } from '../text/dates';
import { plural } from '../text/plural';
import { AccountsStore, logoUrl } from './accounts-store';
import { BalanceForm } from './balance-form';
import { ConnectionsSection } from './connections-section';

/**
 * La pagina dei conti: elenco dei conti, con il ruolo modificabile da un menu a tendina.
 *
 * I conti sono di due tipi: quelli collegati a una banca (Enable Banking, si aggiornano da soli) e quelli
 * "manuali", per le banche che Enable Banking non copre: li crei qui e ci carichi i movimenti da un file
 * CSV o Excel (pagina Importa). Solo i conti manuali si possono eliminare da qui.
 *
 * Il saldo (docs/saldi.md): per un conto collegato lo dà la banca a ogni aggiornamento; per un conto manuale, o un
 * collegato di cui la banca non lo dà, lo scrivi tu una volta, dopo aver controllato l'ultimo movimento, e poi si
 * aggiorna con i movimenti che arrivano dopo.
 *
 * È un componente "standalone": non serve dichiararlo in un NgModule. Le cose che il template usa
 * (qui la pipe `date`) si elencano direttamente in `imports`.
 */
@Component({
  selector: 'app-accounts-page',
  imports: [
    BalanceForm,
    ConnectionsSection,
    LocalDatePipe,
    MoneyPipe,
    ReactiveFormsModule,
    RouterLink,
  ],
  templateUrl: './accounts-page.html',
})
export class AccountsPage implements OnInit {
  private readonly api = inject(WalletApi);
  private readonly fb = inject(NonNullableFormBuilder);
  private readonly store = inject(AccountsStore);

  protected readonly logoUrl = logoUrl;

  // Le costanti che il template deve vedere vanno esposte come proprietà del componente.
  protected readonly roles = ROLES;
  protected readonly isTradeRepublic = isTradeRepublic;
  protected readonly roleLabels = ROLE_LABELS;
  /** I testi che il template usa dentro un'espressione, dove non si possono marcare per la traduzione. */
  protected readonly noIban = $localize`Senza IBAN`;
  protected readonly creditLabel = $localize`:L'intestazione della colonna, per una carta di credito:Plafond`;
  protected readonly balanceLabel = $localize`:L'intestazione della colonna:Saldo`;

  // Lo stato della pagina, con i signals: quando un valore cambia (set/update), Angular aggiorna
  // da solo le parti del template che lo leggono. Nel template si leggono "chiamandoli": accounts().
  // I conti sono quelli condivisi (AccountsStore): si parte da quelli già noti, e intanto si chiedono quelli aggiornati: aprendo la pagina la tabella c'è
  // subito, e quello che le sta sotto non viene spinto giù.
  protected readonly accounts = this.store.accounts;
  protected readonly loading = signal(this.accounts().length === 0);
  protected readonly error = signal<string | null>(null);
  protected readonly message = signal<string | null>(null);
  protected readonly syncing = signal(false);
  /** Dopo "Aggiorna ora": una riga per conto, con quello che è arrivato (docs/aggiorna-ora.md). */
  protected readonly syncOutcomes = signal<string[]>([]);
  /** Dopo "Aggiorna ora": true se nessun conto letto ha portato niente, né nuovo né in attesa. */
  protected readonly nothingArrived = signal(false);
  protected readonly confirmingDelete = signal<number | null>(null);
  protected readonly renaming = signal<number | null>(null); // il conto di cui si sta cambiando il nome // il conto da eliminare, in attesa di conferma
  protected readonly editingBalance = signal<number | null>(null); // il conto di cui si scrive il saldo

  /**
   * Il modulo del conto manuale. Gli stessi controlli del backend (ManualAccountRequest): qui servono a
   * dire subito che cosa non va, là a proteggere i dati.
   */
  protected readonly form = this.fb.group({
    bankName: ['', [Validators.required, Validators.maxLength(100)]],
    name: ['', [Validators.required, Validators.maxLength(200)]],
    iban: ['', Validators.pattern(/^$|^[A-Za-z]{2}[0-9A-Za-z ]{13,40}$/)],
    currency: ['EUR', [Validators.required, Validators.pattern(/^[A-Za-z]{3}$/)]],
    role: ['UNASSIGNED' as AccountRole],
  });

  /** Eseguito una volta, quando il componente è pronto: come allora, è il posto dove caricare i dati. */
  ngOnInit(): void {
    this.loadAccounts();
  }

  /**
   * "Aggiorna ora": il backend legge subito tutti i conti, con gli header PSU (sei tu ad averlo chiesto,
   * quindi sei presente). Poi ricarichiamo i conti, per mostrare l'ora e gli eventuali errori.
   */
  syncNow(): void {
    this.syncing.set(true);
    this.message.set(null);
    this.error.set(null);
    this.syncOutcomes.set([]);
    this.nothingArrived.set(false);
    this.api.syncNow().subscribe({
      next: (round) => {
        const names = new Map(this.accounts().map((a) => [a.id, this.nameOf(a)]));
        const outcomes = round.accounts.map((o) =>
          outcomeLine(o, names.get(o.accountId) ?? $localize`Conto ${o.accountId}:accountId:`),
        );
        const read = round.accounts.filter((o) => o.error === null);
        const nothing = read.length > 0 && read.every((o) => o.inserted + o.pending === 0);
        const failed =
          round.failed > 0 ? $localize`, ${round.failed}:failed: con errori (vedi sotto)` : '';
        const updated = plural(round.updated, {
          one: $localize`Aggiornato 1 conto`,
          other: $localize`Aggiornati ${round.updated}:updated: conti`,
        });
        this.loadAccounts(() => {
          this.syncing.set(false);
          this.syncOutcomes.set(outcomes);
          this.nothingArrived.set(nothing);
          this.message.set(`${updated}${failed}.`);
        });
      },
      error: (error: unknown) => {
        this.syncing.set(false);
        this.error.set(syncErrorText(error));
      },
    });
  }

  /** Dopo la rimozione di un collegamento: lo stato dei conti cambia ("collegamento rimosso"). */
  protected reload(): void {
    this.loadAccounts();
  }

  /**
   * @param together quello che va mostrato nello stesso momento dei conti nuovi (la conferma di un'azione): in due tempi,
   *   la pagina si spostava due volte (docs/caricamento-senza-scatti.md)
   */
  private loadAccounts(together: () => void = () => undefined): void {
    this.api.accounts().subscribe({
      next: (accounts) => {
        together();
        this.accounts.set(accounts); // i loghi e i nomi accanto ai movimenti seguono (docs/loghi.md)
        this.loading.set(false);
      },
      error: () => {
        together();
        this.error.set($localize`Impossibile caricare i conti: il backend è avviato?`);
        this.loading.set(false);
      },
    });
  }

  /** L'utente ha scelto un nuovo ruolo dal menu a tendina di un conto. */
  onRoleChange(account: Account, event: Event): void {
    const role = (event.target as HTMLSelectElement).value as AccountRole;
    this.message.set(null);
    this.api.changeRole(account.id, role).subscribe({
      next: (updated) => {
        // Sostituiamo il conto aggiornato nella lista. update() riceve il valore attuale e restituisce
        // quello nuovo: creiamo un NUOVO array (map), non modifichiamo quello vecchio.
        this.accounts.update((list) => list.map((a) => (a.id === updated.id ? updated : a)));
        this.message.set(
          $localize`${this.nameOf(updated)}:name:: ruolo "${ROLE_LABELS[role]}:value:" salvato, movimenti riclassificati.`,
        );
      },
      error: () => this.error.set($localize`Il ruolo non è stato salvato.`),
    });
  }

  /** Crea il conto manuale descritto nel modulo. */
  addManual(): void {
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const { bankName, name, iban, currency, role } = this.form.getRawValue();
    this.message.set(null);
    this.error.set(null);
    this.api
      .createManualAccount({
        bankName: bankName.trim(),
        name: name.trim(),
        iban: iban.trim() === '' ? null : iban.trim(),
        currency: currency.toUpperCase(),
        role,
      })
      .subscribe({
        next: (account) => {
          this.loadAccounts(() => {
            this.message.set(
              $localize`Conto "${this.nameOf(account)}:name:" creato: ora puoi importare un file CSV.`,
            );
            this.form.reset();
          });
        },
        error: (response) =>
          this.error.set(response.error?.detail ?? $localize`Il conto non è stato creato.`),
      });
  }

  /** Elimina un conto manuale con tutti i suoi movimenti (dopo la conferma). */
  remove(account: Account): void {
    this.api.deleteAccount(account.id).subscribe({
      next: () => {
        this.loadAccounts(() => {
          this.confirmingDelete.set(null);
          this.message.set(
            $localize`Conto "${this.nameOf(account)}:name:" eliminato, con i suoi movimenti.`,
          );
          this.error.set(null);
        });
      },
      error: (response) => {
        this.confirmingDelete.set(null);
        this.error.set(response.error?.detail ?? $localize`Il conto non è stato eliminato.`);
      },
    });
  }

  /** Il campo va segnalato come sbagliato? Solo dopo che l'utente ci è passato (touched). */
  protected invalid(field: 'bankName' | 'name' | 'iban' | 'currency'): boolean {
    const control = this.form.controls[field];
    return control.invalid && control.touched;
  }

  protected nameOf(account: Account): string {
    return account.label;
  }

  /**
   * Salva il nome scelto per il conto. Vuoto lo toglie: torna l'etichetta automatica (banca e IBAN).
   * Uguale a prima: non fa niente.
   */
  rename(account: Account, value: string): void {
    const name = value.trim();
    if (name === (account.displayName ?? '')) {
      this.renaming.set(null);
      return;
    }
    this.api.renameAccount(account.id, name).subscribe({
      next: (updated) => {
        this.renaming.set(null);
        this.accounts.update((list) => list.map((a) => (a.id === updated.id ? updated : a)));
        this.message.set(
          name === ''
            ? $localize`Nome tolto: ora il conto si vede come "${updated.label}:label:".`
            : $localize`Conto rinominato in "${name}:name:".`,
        );
        this.error.set(null);
      },
      error: (response) =>
        this.error.set(response.error?.detail ?? $localize`Il nome non è stato salvato.`),
    });
  }

  /** Il saldo scritto a mano è stato salvato. */
  onBalanceSaved(updated: Account): void {
    this.editingBalance.set(null);
    this.accounts.update((list) => list.map((a) => (a.id === updated.id ? updated : a)));
    this.message.set(
      $localize`Saldo di "${updated.label}:label:" salvato: da qui si aggiorna con i movimenti che arriveranno.`,
    );
    this.error.set(null);
  }

  /** Il logo scelto per un conto manuale: si carica subito (docs/loghi.md, parte C). */
  uploadLogo(account: Account, event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = ''; // per poter scegliere di nuovo lo stesso file
    if (!file) {
      return;
    }
    if (file.size > MAX_LOGO_BYTES) {
      this.error.set(
        $localize`Il logo è troppo grande: al massimo 256 KB. Scegli un'immagine più piccola.`,
      );
      return;
    }
    this.api.uploadAccountLogo(account.id, file).subscribe({
      next: () => {
        this.loadAccounts(() => {
          this.message.set($localize`Logo di "${account.label}:label:" salvato.`);
          this.error.set(null);
        });
      },
      error: (response) =>
        this.error.set(response.error?.detail ?? $localize`Il logo non è stato salvato.`),
    });
  }

  removeLogo(account: Account): void {
    this.api.deleteAccountLogo(account.id).subscribe({
      next: () => {
        this.loadAccounts(() => {
          this.message.set($localize`Logo di "${account.label}:label:" tolto.`);
          this.error.set(null);
        });
      },
      error: (response) =>
        this.error.set(response.error?.detail ?? $localize`Il logo non è stato tolto.`),
    });
  }
}

/** Il limite del backend (LogoImage.MAX_BYTES): oltre, si dice subito senza mandare il file. */
const MAX_LOGO_BYTES = 256 * 1024;

/**
 * La riga di un conto dopo "Aggiorna ora": "Conto corrente: 2 movimenti nuovi, 1 in attesa", "nessun movimento
 * nuovo", o l'errore.
 */
export function outcomeLine(outcome: AccountOutcome, name: string): string {
  if (outcome.error !== null) {
    return $localize`${name}:name:: non aggiornato (${outcome.error.replace(/\.$/, '')}:replace:)`;
  }
  const parts = [];
  if (outcome.inserted > 0) {
    parts.push(
      plural(outcome.inserted, {
        one: $localize`1 movimento nuovo`,
        other: $localize`${outcome.inserted}:inserted: movimenti nuovi`,
      }),
    );
  }
  if (outcome.pending > 0) {
    parts.push($localize`${outcome.pending}:pending: in attesa`);
  }
  return `${name}: ${parts.length > 0 ? parts.join(', ') : $localize`nessun movimento nuovo`}`;
}

/**
 * Perché "Aggiorna ora" non ha avuto risposta. Prima c'era una frase sola, "il backend è avviato?", anche quando il
 * backend era acceso e stava solo aspettando una banca lenta: nginx smetteva di aspettare e la pagina pensava che il
 * backend fosse spento. Ora la frase dice che cosa è successo davvero.
 */
export function syncErrorText(error: unknown): string {
  if (!(error instanceof HttpErrorResponse)) {
    return $localize`L'aggiornamento non è riuscito.`;
  }
  if (error.status === 504) {
    // nginx ha smesso di aspettare: il backend è acceso e sta ancora parlando con le banche (una banca lenta).
    return $localize`Una banca sta impiegando troppo a rispondere. L'aggiornamento continua sul server: tra qualche minuto ricarica la pagina, e accanto a ogni conto vedrai com'è andata.`;
  }
  if (error.status === 502 || error.status === 503) {
    return $localize`Il backend non risponde: dal server, controlla con  docker compose ps`;
  }
  if (error.status === 0) {
    return $localize`Non riesco a raggiungere WalletTracker: controlla la connessione a internet (o Tailscale).`;
  }
  if (typeof error.error?.detail === 'string') {
    return error.error.detail;
  }
  return $localize`L'aggiornamento non è riuscito (codice ${error.status}:status:).`;
}
