# Il caricamento senza scatti: il contenuto cambia una volta sola

Fuori dalla numerazione, come `docs/grafici-tocco.md`. Nasce da un video dell'utente: in Analisi, toccando "Shopping",
la pagina faceva uno **scatto** mentre caricava. La richiesta: capire il problema, correggerlo e controllare che non ci
sia in nessun'altra pagina.

## Che cosa si vedeva

Nel video, un fotogramma alla volta, dopo il tocco:

1. subito: l'elenco delle categorie, con i numeri **vecchi**, si rifà da capo e le barre ripartono da zero;
2. 0,14 secondi dopo: arrivano i dati nuovi, l'elenco si rifà **di nuovo** e le barre ripartono da zero un'altra volta.

Il motivo: la pagina leggeva insieme due cose che cambiano in momenti diversi. La **scelta** (quale categoria, "per
esercente") cambia al tocco; i **dati** arrivano dopo. Il template dipendeva da tutte e due, quindi si ridisegnava a ogni
passo: una volta con la scelta nuova e i dati vecchi, una volta (o due, con richieste separate) all'arrivo dei dati.

Lo stesso difetto, cercato nel resto dell'app, aveva altre tre facce:

- **numeri falsi per un attimo**: in Budget, tornando al mese prima, "Rispettati 1 su 4" con i numeri del mese lasciato;
  in Analisi "Entrate 0 € · Uscite 0 €" passando a Netto;
- **frasi false**: "Nessun suggerimento", "0 collegamenti", "il server non risponde" prima ancora della risposta;
- **pagine che si spostano**: gli avvisi in cima al Riepilogo arrivavano dopo e spingevano tutto giù di 284 pixel; la
  conferma di un'azione compariva prima dell'elenco aggiornato, e la pagina si muoveva due volte.

## La regola

> I pulsanti rispondono subito. Il contenuto cambia **una volta sola, tutto insieme**, quando i dati sono arrivati.
> Se si tocca due volte, conta solo l'ultima.

Nel codice diventa:

| Che cosa | Come | Esempio |
|---|---|---|
| Il contenuto segue i dati mostrati, non la scelta | un signal con i dati **e** le scelte con cui sono stati chiesti | `ExplorePage.view`, `BudgetPage.shownMonth`, `OverviewPage.shownMonth`, `TransactionsPage.shownText` |
| Più richieste, un solo aggiornamento | `forkJoin`; quella di contorno ha un `catchError`, così non blocca le altre | `SubscriptionsPage.load`, `TransactionDetail.load` |
| La conferma insieme all'elenco nuovo | `load(together)`: la funzione passata gira nel momento in cui i dati si mostrano (anche se il caricamento non riesce) | `CategoriesPage.done`, `RulesPage.save`, `AccountsPage` |
| Conta solo l'ultima richiesta | un numero che cresce, `lastRequest`: le risposte delle richieste superate si ignorano | tutte le pagine con frecce, barre o menu |
| Prima della risposta non si dice niente | "Caricamento...", non "Nessun…" | `RulesPage.loaded`, `ConnectionsSection.loaded` |
| Un riquadro in cima che può arrivare tardi | `<app-late-panel>`: si apre in 0,28 secondi. I dati restano in un servizio, così tornando sulla pagina c'è già | `AlertsPanel`, `SuggestionsPanel` |

Due aggiunte:

- in Analisi, cambiando categoria i periodi delle barre non cambiano: elenco e serie si chiedono **insieme**
  (`expectedBar`), così l'attesa non raddoppia;
- una barra orizzontale che resta sullo schermo e cambia valore ci arriva piano (`transition: width`): la crescita da
  zero è solo per le barre nuove.

L'attesa si vede come prima: dopo 0,3 secondi il contenuto si attenua (`docs/grafici-tocco.md`).

## La prova

**I test** (`frontend/src/app/loading.spec.ts`): un backend finto che non risponde da solo. Il test fa arrivare le
risposte una alla volta, anche nell'ordine sbagliato, e controlla che il contenuto resti fermo finché non c'è tutto. Con
le risposte immediate degli altri test questi difetti non si vedono. Una pagina nuova che carica dati merita qui il suo
caso.

**Nel browser**, con dati inventati e le risposte rallentate a 0,2 secondi (di più quelle di contorno), a misura di
telefono e di PC: a ogni fotogramma si leggono il testo della pagina, le animazioni partite e gli spostamenti. Quante
volte cambia il contenuto dopo il tocco, sul telefono:

| Azione | Prima | Dopo |
|---|---|---|
| Analisi: tocco su una categoria | 4 (barre da zero 2 volte) | 1 (barre da zero 1 volta) |
| Analisi: Netto, Entrate | 3 | 1 |
| Budget: mese prima | 2, con frasi false | il titolo, poi 1 |
| Dettaglio: cambio categoria | 4 | la chiusura del foglio, poi 1 |
| Abbonamenti: conferma | 3 | 1 |
| Suggerimenti: Accetta; Categorie: rinomina; Regole: salva | 2 | 1 |
