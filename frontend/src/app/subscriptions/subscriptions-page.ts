import { Component, OnInit, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { catchError, forkJoin, of } from 'rxjs';

import { Frequency, SubscriptionOverview, SubscriptionSuggestion } from '../api/models';
import { WalletApi } from '../api/wallet-api';
import { MoneyPipe } from '../privacy/money.pipe';
import { LocalDatePipe } from '../text/dates';
import { ReadablePipe, readable } from '../text/readable';
import { merchantSearch } from '../transactions/merchant-search';

export const FREQUENCY_LABELS: Record<Frequency, string> = {
  MONTHLY: $localize`al mese`,
  YEARLY: $localize`all'anno`,
};

/**
 * Gli abbonamenti: quelli confermati, con il costo totale, e i suggerimenti da confermare o ignorare.
 *
 * I suggerimenti li trova il backend (RecurringDetector): pagamenti allo stesso esercente, a intervalli
 * regolari, con importi simili. La decisione è sempre dell'utente.
 */
@Component({
  selector: 'app-subscriptions-page',
  imports: [LocalDatePipe, MoneyPipe, ReadablePipe, RouterLink],
  templateUrl: './subscriptions-page.html',
})
export class SubscriptionsPage implements OnInit {
  /** Le parole da cercare in Movimenti per i pagamenti di un abbonamento: quelle della chiave dell'esercente. */
  protected readonly search = merchantSearch;

  private readonly api = inject(WalletApi);

  protected readonly frequencyLabels = FREQUENCY_LABELS;
  protected readonly overview = signal<SubscriptionOverview | null>(null);
  protected readonly suggestions = signal<SubscriptionSuggestion[]>([]);
  protected readonly message = signal<string | null>(null);
  protected readonly error = signal<string | null>(null);

  ngOnInit(): void {
    this.load();
  }

  /** "Sì, è un abbonamento", con il nome scritto (o lasciato) dall'utente. */
  confirm(suggestion: SubscriptionSuggestion, name: string): void {
    const chosenName = name.trim() || readable(suggestion.name);
    this.api
      .confirmSubscription({
        merchantKey: suggestion.merchantKey,
        currency: suggestion.currency,
        name: chosenName.slice(0, 100),
        frequency: suggestion.frequency,
        expectedAmount: suggestion.typicalAmount,
      })
      .subscribe({
        next: () => this.done($localize`"${chosenName}:chosenName:" aggiunto agli abbonamenti.`),
        error: (response) => this.fail(response),
      });
  }

  /**
   * "No": questa serie non verrà più suggerita. Con l'importo: lo stesso esercente può avere un altro
   * abbonamento con un importo diverso (Fastweb: SIM e linea di casa), che resta suggeribile.
   */
  dismiss(suggestion: SubscriptionSuggestion): void {
    this.api
      .dismissSubscription(suggestion.merchantKey, suggestion.currency, suggestion.typicalAmount)
      .subscribe({
        next: () =>
          this.done($localize`"${readable(suggestion.name)}:name:" non verrà più suggerito.`),
        error: (response) => this.fail(response),
      });
  }

  /** Le frasi di conferma di {@link remove}, intere: così chi traduce le vede per quello che sono. */
  protected removedText(name: string): string {
    return $localize`${name}:name: tolto dagli abbonamenti: fatto.`;
  }

  protected suggestableAgainText(merchant: string): string {
    return $localize`${merchant}:merchant: potrà essere suggerito di nuovo: fatto.`;
  }

  /** Toglie un abbonamento dall'elenco, o annulla un "non suggerire più". */
  remove(id: number, doneText: string): void {
    this.api.deleteSubscription(id).subscribe({
      next: () => this.done(doneText),
      error: (response) => this.fail(response),
    });
  }

  private done(message: string): void {
    this.load(() => {
      this.message.set(message);
      this.error.set(null);
    });
  }

  private fail(response: { error?: { detail?: string } }): void {
    this.error.set(response.error?.detail ?? $localize`Operazione non riuscita.`);
  }

  /**
   * Gli abbonamenti e i suggerimenti, mostrati insieme: confermandone uno passa dai secondi ai primi, e in due tempi si
   * vedeva per un attimo in tutti e due gli elenchi (docs/caricamento-senza-scatti.md).
   *
   * @param together quello che va mostrato nello stesso momento: la conferma dell'azione
   */
  private load(together: () => void = () => undefined): void {
    forkJoin({
      overview: this.api.subscriptions(),
      // Senza suggerimenti la pagina serve lo stesso: restano quelli di prima.
      suggestions: this.api.subscriptionSuggestions().pipe(catchError(() => of(null))),
    }).subscribe({
      next: ({ overview, suggestions }) => {
        together();
        this.overview.set(overview);
        if (suggestions !== null) {
          this.suggestions.set(suggestions);
        }
      },
      error: () => {
        together();
        this.error.set($localize`Impossibile caricare gli abbonamenti: il backend è avviato?`);
      },
    });
  }
}
