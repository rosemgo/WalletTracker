import { Injectable, signal } from '@angular/core';

import { AiSuggestionsStatus, CategorySuggestion } from '../api/models';

/** Gli ultimi suggerimenti arrivati: tornando su Movimenti il pannello parte da questi (vedi LastAlerts). */
@Injectable({ providedIn: 'root' })
export class LastSuggestions {
  readonly suggestions = signal<CategorySuggestion[]>([]);
  readonly ai = signal<AiSuggestionsStatus | null>(null);
}
