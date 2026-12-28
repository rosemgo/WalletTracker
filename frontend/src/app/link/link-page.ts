import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';

import { BrowserLocation } from '../api/browser-location';
import { GUIDE_URL, isDevServer, returnAddressFor } from '../api/return-address';
import { SetupStore } from '../api/setup-store';
import { LinkedAccountsSteps } from './linked-accounts-steps';
import { AuthStore } from '../auth/auth-store';
import { Bank } from '../api/models';
import { WalletApi } from '../api/wallet-api';

/** I paesi proposti nel menu: quelli dove si trovano più spesso i conti degli utenti italiani. */
const COUNTRIES = [
  { code: 'IT', name: $localize`Italia` },
  { code: 'DE', name: $localize`Germania` },
  { code: 'ES', name: $localize`Spagna` },
  { code: 'FR', name: $localize`Francia` },
  { code: 'NL', name: $localize`Paesi Bassi` },
  { code: 'BE', name: $localize`Belgio` },
  { code: 'AT', name: $localize`Austria` },
  { code: 'IE', name: $localize`Irlanda` },
  { code: 'LT', name: $localize`Lituania` },
  { code: 'LU', name: $localize`Lussemburgo` },
  { code: 'PT', name: $localize`Portogallo` },
];

/**
 * "Collega una banca": l'utente sceglie paese e banca, e il browser va sulla pagina di login della banca.
 * Al ritorno, la banca manda il browser alla pagina /callback (vedi CallbackPage).
 */
@Component({
  selector: 'app-link-page',
  imports: [LinkedAccountsSteps, RouterLink],
  templateUrl: './link-page.html',
})
export class LinkPage implements OnInit {
  private readonly api = inject(WalletApi);
  private readonly location = inject(BrowserLocation);
  private readonly route = inject(ActivatedRoute);
  private readonly setup = inject(SetupStore);
  private readonly auth = inject(AuthStore);

  protected readonly guideUrl = GUIDE_URL;

  /**
   * Dove tornerà la banca, partendo da questa pagina (docs/47, parte Q): null se non c'è un indirizzo che risponda
   * (serve Tailscale), undefined finché il backend non ha detto quali indirizzi ci sono.
   */
  protected readonly returnAddress = computed(() => {
    const status = this.setup.status();
    return status ? returnAddressFor(this.location.origin(), status.redirectUrls) : undefined;
  });

  /**
   * Sviluppo con ng serve, ma la banca tornerebbe all'indirizzo di Tailscale: lì risponde l'app in Docker, non il
   * backend di ./mvnw che avvia il collegamento, e il collegamento non si completerebbe (docs/sviluppo-comandi.md).
   */
  protected readonly devReturnElsewhere = computed(
    () => this.returnAddress()?.samePage === false && isDevServer(this.location.origin()),
  );

  /** Si torna da un altro indirizzo (quello di Tailscale), dove l'app chiede il PIN: e il PIN non c'è ancora. */
  protected readonly needsPin = computed(
    () => this.returnAddress()?.samePage === false && this.auth.status()?.pinSet === false,
  );

  protected readonly countries = COUNTRIES;
  protected readonly country = signal('IT');
  protected readonly banks = signal<Bank[]>([]);
  protected readonly search = signal('');
  protected readonly loading = signal(true);
  /** Il numero dell'ultima richiesta: cambiando due paesi di fila conta solo la risposta dell'ultimo. */
  private lastRequest = 0;
  protected readonly starting = signal<string | null>(null); // la banca che si sta collegando
  protected readonly error = signal<string | null>(null);
  /** La banca da ricollegare, se si arriva da un avviso di consenso in scadenza (/collega?bank=ING&country=IT). */
  protected readonly renewing = signal<string | null>(null);

  /** Le banche che contengono il testo cercato: si ricalcola da solo quando cambiano banks() o search(). */
  protected readonly filteredBanks = computed(() => {
    const text = this.search().trim().toLowerCase();
    return this.banks().filter((bank) => bank.name.toLowerCase().includes(text));
  });

  ngOnInit(): void {
    // Dall'avviso "consenso in scadenza": paese e banca già scelti. Il paese lo accettiamo solo se è
    // nel nostro elenco; il nome della banca diventa solo il testo della ricerca (vedi docs/19 sui
    // parametri dell'indirizzo, che chiunque può scrivere).
    const params = this.route.snapshot.queryParamMap;
    const country = params.get('country');
    const bank = params.get('bank')?.trim().slice(0, 100);
    if (country && COUNTRIES.some((c) => c.code === country)) {
      this.country.set(country);
    }
    if (bank) {
      this.search.set(bank);
      this.renewing.set(bank);
    }
    // Gli indirizzi di ritorno possono essere cambiati da poco (installa -Tailscale): li richiediamo.
    this.setup.refresh();
    this.loadBanks();
  }

  onCountry(event: Event): void {
    this.country.set((event.target as HTMLSelectElement).value);
    this.loadBanks();
  }

  onSearch(event: Event): void {
    this.search.set((event.target as HTMLInputElement).value);
  }

  /** "Collega": chiediamo al backend l'indirizzo del login e ci mandiamo il browser. */
  connect(bank: Bank): void {
    this.starting.set(bank.name);
    this.error.set(null);
    this.api.startLink(bank.name, bank.country).subscribe({
      next: ({ url }) => this.location.go(url),
      error: (response) => {
        this.starting.set(null);
        // Il backend spiega il motivo nel campo "detail" (Problem Details, vedi docs/09).
        this.error.set(
          response.error?.detail ?? $localize`Non è stato possibile avviare il collegamento.`,
        );
      },
    });
  }

  private loadBanks(): void {
    this.loading.set(true);
    this.error.set(null);
    const request = ++this.lastRequest;
    this.api.banks(this.country()).subscribe({
      next: (banks) => {
        if (request !== this.lastRequest) {
          return;
        }
        this.banks.set(banks);
        this.loading.set(false);
      },
      error: (response) => {
        if (request !== this.lastRequest) {
          return;
        }
        this.banks.set([]);
        this.loading.set(false);
        this.error.set(
          response.error?.detail ??
            $localize`Impossibile caricare le banche: il backend è avviato?`,
        );
      },
    });
  }
}
