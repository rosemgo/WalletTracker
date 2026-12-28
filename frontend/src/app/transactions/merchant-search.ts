/** Quante parole accetta la ricerca dei movimenti: lo stesso limite del backend (TransactionSearch.MAX_WORDS). */
export const MAX_SEARCH_WORDS = 10;

/**
 * Le parole da cercare per i movimenti di un abbonamento o di un investimento: quelle della sua chiave, in minuscolo, al massimo
 * le prime 10 intere. Una chiave lunga ("bonifico istantaneo da voi disposto n a favore di …") ne ha di più, e la
 * ricerca rispondeva "Troppe parole da cercare" senza mostrare niente. Le prime 10 bastano: ogni parola deve esserci,
 * quindi più parole restringono soltanto.
 *
 * La usano Abbonamenti e Investimenti. Analisi, le categorie e la scheda di un movimento chiedono invece l'esercente
 * (`merchant`), cioè esattamente i movimenti contati (docs/esercenti-uniti.md).
 */
export function merchantSearch(key: string): string {
  return key.toLowerCase().split(/\s+/).filter(Boolean).slice(0, MAX_SEARCH_WORDS).join(' ');
}
