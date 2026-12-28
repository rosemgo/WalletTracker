import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';

import { Alert, BalanceMismatch } from '../api/models';
import { WalletApi } from '../api/wallet-api';
import { MoneyPipe } from '../privacy/money.pipe';
import { LocalDatePipe } from '../text/dates';
import { plural } from '../text/plural';
import { CloseButton } from '../ui/close-button';
import { DismissedNotices } from '../ui/dismissed-notices';
import { LatePanel } from '../ui/late-panel';
import { LastAlerts } from './last-alerts';

/**
 * La chiave di un avviso, per ricordarlo chiuso (DismissedNotices): descrive la situazione, così un avviso chiuso
 * ricompare quando la situazione cambia.
 * - consenso in scadenza: la banca, la scadenza e la "fase" (gli ultimi 3 giorni sono una fase nuova: un promemoria
 *   chiuso due settimane prima ricompare a ridosso della scadenza);
 * - consenso scaduto: la banca e la scadenza (ricollegata, la scadenza cambia);
 * - aggiornamento non riuscito: il conto e il motivo;
 * - budget superati: il mese e le categorie (una categoria in più, o il mese dopo, è un avviso nuovo);
 * - saldi che non tornano: il conto, il periodo e la differenza (un'altra differenza è un avviso nuovo).
 */
export function alertKey(alert: Alert, today: Date = new Date()): string {
  switch (alert.kind) {
    case 'CONSENT_EXPIRING': {
      const phase = alert.daysLeft !== null && alert.daysLeft <= 3 ? 'last-days' : 'soon';
      return `alert:CONSENT_EXPIRING:${alert.bank}:${alert.date}:${phase}`;
    }
    case 'CONSENT_EXPIRED':
      return `alert:CONSENT_EXPIRED:${alert.bank}:${alert.date}`;
    case 'SYNC_FAILED':
      return `alert:SYNC_FAILED:${alert.account}:${alert.message}`;
    case 'BUDGET_OVER': {
      const month = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
      return `alert:BUDGET_OVER:${month}:${[...alert.items].sort().join(',')}`;
    }
    case 'BALANCE_MISMATCH': {
      const m = alert.mismatch;
      return `alert:BALANCE_MISMATCH:${m?.accountId}:${m?.from}:${m?.to}:${m?.difference}`;
    }
    default:
      return `alert:${JSON.stringify(alert)}`;
  }
}

/**
 * Il pannello degli avvisi, in cima al Riepilogo. Se non c'è niente da segnalare, non mostra niente.
 *
 * Ogni avviso si può chiudere con la crocetta: resta chiuso finché la situazione non cambia (alertKey).
 *
 * Ogni avviso ha un'azione: un link alla pagina dove si risolve il problema. Per un consenso scaduto o in
 * scadenza, il link apre "Collega una banca" con la banca già scelta (/collega?bank=ING&country=IT).
 */
@Component({
  selector: 'app-alerts-panel',
  imports: [CloseButton, LatePanel, LocalDatePipe, MoneyPipe, RouterLink],
  templateUrl: './alerts-panel.html',
})
export class AlertsPanel implements OnInit {
  private readonly api = inject(WalletApi);
  private readonly dismissed = inject(DismissedNotices);

  protected readonly alertKey = alertKey;

  private readonly all = inject(LastAlerts).alerts;
  /** Gli avvisi sono arrivati a pagina già aperta: il pannello si apre piano (LatePanel). */
  protected readonly late = signal(false);
  /** Gli avvisi da mostrare: tutti tranne quelli chiusi con la crocetta. */
  protected readonly alerts = computed(() =>
    this.all().filter((alert) => !this.dismissed.isDismissed(alertKey(alert))),
  );

  ngOnInit(): void {
    // Se gli avvisi non arrivano non mostriamo un errore: il resto della pagina segnala già se il backend
    // non risponde.
    this.api.alerts().subscribe({
      next: (alerts) => {
        this.late.set(this.alerts().length === 0);
        this.all.set(alerts);
      },
    });
  }

  protected close(alert: Alert): void {
    this.dismissed.dismiss(alertKey(alert));
  }

  /** La differenza senza segno: il verso ("in più", "in meno") lo dice la frase. */
  protected mismatchAmount(m: BalanceMismatch): number {
    return Math.abs(m.difference);
  }

  /** I movimenti del conto nel periodo dei due saldi, per Movimenti. */
  protected mismatchQuery(alert: Alert): Record<string, string> {
    const m = alert.mismatch;
    return m ? { accountId: String(m.accountId), from: m.from, to: m.to } : {};
  }

  /** "tra 5 giorni", "domani", "oggi". */
  protected when(daysLeft: number | null): string {
    if (daysLeft === null || daysLeft <= 0) {
      return $localize`oggi`;
    }
    return plural(daysLeft, {
      one: $localize`domani`,
      other: $localize`tra ${daysLeft}:daysLeft: giorni`,
    });
  }
}
