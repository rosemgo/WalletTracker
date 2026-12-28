# Lo stesso esercente, una riga sola

Fuori dalla numerazione, come `docs/caricamento-senza-scatti.md`. Nasce da due schermate dell'utente: in Analisi, "per
esercente", Conad, Amazon e PayPal "Paga in 3 rate" erano divisi in più righe, come se fossero negozi diversi. La
richiesta: capire se è sensato, e se si può fare meglio.

| Parte | Contenuto |
|---|---|
| A | perché erano divisi |
| B | due domande diverse, due chiavi diverse |
| C | il nome comune: la regola |
| D | "Unisci o separa esercenti": le unioni a mano |
| E | dal numero ai suoi movimenti |
| F | le API e il codice |
| G | le prove |
| H | cambiare le cose, ed esercizi |

(Gli esempi sono inventati.)

## Parte A: perché erano divisi

La banca non dice "questo è Conad": manda un testo, e ogni negozio ci scrive quello che vuole.

| Testo della banca | Chiave precisa (`MerchantKey`) |
|---|---|
| `Conad City` | `CONAD CITY` |
| `CONAD SUPERMERCATO CON` | `CONAD SUPERMERCATO CON` |
| `Pagamento carta presso CONAD` | `PAGAMENTO CARTA PRESSO CONAD` |
| `Amazon.it` | `AMAZON IT` |
| `AMAZON* BT9YM4924` | `AMAZON` |
| `WWW.AMAZON.* BI8YV16R4` | `WWW AMAZON` |

`MerchantKey` (`docs/22`, `docs/26` sezione 6) toglie codici e numeri, poi confronta il resto **per intero**: basta una
parola in più ed è un altro esercente. Non è un errore: è una scelta prudente, fatta per i suggerimenti.

## Parte B: due domande diverse, due chiavi diverse

- "Posso dare a questi movimenti la **stessa categoria**?" Sbagliare costa: si spostano movimenti giusti. Serve la chiave
  **precisa**.
- "Quanto ho speso **da Conad**?" Sbagliare costa poco, e dividere troppo rende il numero inutile. Serve un **nome
  comune**.

> Più un'azione pesa, più il confronto deve essere prudente.

| Usa la chiave precisa | Usa il nome comune |
|---|---|
| suggerimenti di categoria, dalla storia e dall'IA | Analisi, per esercente |
| "Sposta anche quelli", nella scheda | la pagina di una categoria ("Dove") |
| il consiglio "Crea una regola" | il riepilogo "Lo stesso esercente" della scheda |
| abbonamenti | l'elenco dei movimenti di un esercente |

Per questo unire due esercenti **non cambia nessuna categoria**.

## Parte C: il nome comune: la regola

`CommonMerchant.of(chiave precisa)`, tutto in memoria:

1. via le parole tecniche: quelle del pagamento all'inizio ("PAGAMENTO CARTA PRESSO"), `WWW`, e in fondo la fine di un
   indirizzo (`COM`, `IT`) o il Paese (`ITA`, `LUX`);
2. se quello che resta **comincia con una catena nota**, è quella. Davanti può esserci chi fa da tramite ("PAYPAL
   AMAZON") o il tipo di negozio ("SUPERMERCATO CONAD");
3. altrimenti restano tutte le parole: "FARMACIA ROSSI" non diventa "FARMACIA".

**Perché un elenco di catene, e non "la prima parola"?** Perché la prima parola sbaglia: "BAR SPORT" e "BAR DA GINO"
diventerebbero un unico bar. Nell'elenco ci sono solo nomi che non vogliono dire altro. Coop non c'è (è anche l'inizio
delle cooperative), e nemmeno MD, Sigma e Tigre: per quelli c'è l'unione a mano.

**PayPal "Paga in 3 rate"** diventa una riga sola. Il negozio vero non si può sapere: nel testo della banca non c'è.

Il nome comune non è salvato da nessuna parte: si ricalcola ogni volta. Vale quindi subito anche per i movimenti vecchi, e
per aggiungere una catena non serve una migrazione.

## Parte D: "Unisci o separa esercenti": le unioni a mano

Il pulsante sta nella scheda di un movimento ("Lo stesso esercente") e in Movimenti, quando si guarda un esercente. Il
foglio mostra gli esercenti già uniti (con "Separa"), poi i **nomi che si somigliano** (hanno in comune una parola di
almeno tre lettere), poi tutti gli altri. Il gruppo prende il nome di quello scelto.

Le unioni stanno in `merchant_link` (migrazione V49), una riga per "questo si conta con quello":

```
CHIOSCO GINO → BAR DA GINO        (prima unione)
BAR DA GINO  → BAR SPORT          (seconda: tutto il gruppo dentro un altro)
```

È un **albero**: per sapere il gruppo di un esercente si seguono le frecce fino in fondo (`MerchantGroups.root`).
"Annulla" e "Separa" cancellano **una riga**: togliendo la seconda, la prima è ancora al suo posto. Se invece avessimo
scritto il gruppo finale su ogni esercente, annullare avrebbe dovuto ricordare com'era prima. Un cerchio (A → B → A) non
si può creare: due esercenti già insieme non si uniscono di nuovo.

Il nome salvato è senza le parole con cifre del testo della banca: potrebbero essere una data o un numero di carta.

## Parte E: dal numero ai suoi movimenti

Prima, toccando "Conad · 6 movimenti", la pagina Movimenti **cercava** la parola "conad", e ne trovava anche altri: un
bonifico con "conad" nella nota, per esempio. Ora chiede proprio quell'esercente:

```
/movimenti?from=2026-10-01&to=2026-10-31&type=EXPENSE&merchant=CONAD&merchantName=Conad
```

I movimenti sono **esattamente quelli contati**, ognuno con il testo originale della banca. In Analisi, se era scelta
anche una categoria, l'indirizzo ora porta anche quella. `merchantName` serve solo a scrivere la pillola ("Conad ✕").

## Parte F: le API e il codice

| Richiesta | Che cosa fa |
|---|---|
| `GET /api/merchants` | gli esercenti di tutta la storia (spese ed entrate) e le unioni fatte |
| `POST /api/merchants/unions` `{key, intoKey}` | unisce; risponde con il gruppo e l'`id` per annullare |
| `DELETE /api/merchants/unions/{id}` | separa; ripeterlo non è un errore |
| `GET /api/transactions?merchant=CONAD` | i movimenti di un esercente, insieme agli altri filtri |

- Backend, pacchetto `it.wallettracker.merchant`: `CommonMerchant` (la regola), `MerchantGroups` (la regola più le unioni,
  per una richiesta), `MerchantService`, `MerchantController`.
- Frontend: `merchants/merchant-union.ts`, il pulsante con il suo foglio. Avvisa la pagina con `changed`, e la pagina
  mostra i dati nuovi e la conferma nello stesso momento (`docs/caricamento-senza-scatti.md`).
- Scheda ed elenco, aperti insieme sul PC, si parlano con `TransactionsChanged.notify(renamed)`: se l'elenco guarda
  l'esercente appena unito, ne prende il nome nuovo.

La chiave di un gruppo si calcola in Java, non in SQL: per il filtro `merchant` il backend legge i testi dei movimenti (id
e due colonne), trova quelli del gruppo, e ne chiede la pagina. Con le migliaia di movimenti di una persona basta.

## Parte G: le prove

- `CommonMerchantTest`: i testi che si uniscono, quelli che **non** devono unirsi, e che ripassare la regola sul suo
  risultato non lo cambi.
- `MerchantGroupsTest`: catene di unioni, il nome del gruppo, le unioni salvate con una regola più vecchia.
- `MerchantControllerTest`, con PostgreSQL vero: il conto di Analisi e l'elenco danno lo stesso numero; unire, annullare,
  separare; i suggerimenti che non seguono le unioni; le unioni impossibili.
- Frontend: `merchant-union.spec.ts`, i casi nuovi in `transactions-page.spec.ts`, `transaction-detail.spec.ts` e
  `loading.spec.ts`.
- Nel browser, a misura di telefono e di PC, con dati inventati: ogni riga di Analisi apre lo stesso numero di movimenti;
  unire, annullare e separare dalle due pagine.

## Parte H: cambiare le cose, ed esercizi

**Aggiungere una catena**: una riga in `CommonMerchant.CHAINS` e un caso in `CommonMerchantTest`. Prima chiediti: questo
nome può essere l'inizio di qualcos'altro?

**Cambiare `MerchantKey`**: le chiavi salvate negli abbonamenti e nei suggerimenti vogliono una migrazione (`docs/40`).
Controlla anche `merchant_link`.

1. Aggiungi una catena della tua zona, con il suo test.
2. Unisci A con B e poi B con C. Quante righe ci sono in `merchant_link`? Separa B: con chi si conta A?
3. Perché `aChainCanJoinAnotherNameAndTheSuggestionsStayOnTheExactText` è importante? Che cosa succederebbe ai
   suggerimenti se usassero il nome comune?
