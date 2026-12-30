# Le novità di WalletTracker

Una sezione per ogni versione, dalla più nuova. Quando si pubblica una versione (docs/50), il suo testo diventa la
descrizione della release su GitHub. La stessa cosa in inglese è in [CHANGELOG.md](CHANGELOG.md): le due hanno le
stesse sezioni, e una novità si scrive in tutte e due. I numeri seguono la regola MAGGIORE.MINORE.CORREZIONE: `1.0.1` corregge,
`1.1.0` aggiunge qualcosa, `2.0.0` cambia qualcosa di importante per chi lo usa.

## 1.3.6

- **Pagina Conti: il motivo vero quando una banca non si aggiorna.** Prima, per molti errori, si leggeva solo "La banca
  ha risposto con un errore (codice 408)", e per capire di più bisognava aprire il log del backend. Ora:
  - quando la banca non risponde in tempo (codice 408 o 504: Enable Banking la aspetta 60 secondi, poi rinuncia), la
    pagina lo dice in parole: è un rallentamento della banca, che di solito passa da solo;
  - per gli altri errori, accanto al codice c'è il motivo scritto da Enable Banking (per esempio
    `WRONG_TRANSACTIONS_PERIOD · Wrong transactions period requested`), in inglese, così come arriva.
- **Niente più scatti durante il caricamento, in tutta l'app.** Toccando qualcosa (una categoria in Analisi, le frecce
  dei mesi, "Accetta" su un suggerimento) la pagina cambiava in due o tre volte: le barre ripartivano da zero due volte
  di seguito, per un attimo si leggevano numeri sbagliati o "Nessun suggerimento", e le schede si spostavano sotto il
  dito. Ora il pulsante risponde subito, e il resto cambia una volta sola, tutto insieme, quando i dati sono arrivati. Gli
  avvisi del Riepilogo e i suggerimenti di Movimenti si aprono piano e, tornando sulla pagina, ci sono già. Toccando due
  cose di seguito vale sempre l'ultima.
- **Lo stesso esercente, una riga sola.** In Analisi "Conad City", "CONAD SUPERSTORE" e "Conad" erano tre esercenti, e
  così i vari testi di Amazon e di PayPal "Paga in 3 rate": la banca scrive lo stesso negozio in modi diversi. Ora:
  - le catene più comuni (Amazon, Conad, Carrefour, Esselunga, Lidl, McDonald's e altre) e le rate di PayPal si contano
    insieme, da sole, anche per i movimenti già arrivati;
  - per tutti gli altri c'è **"Unisci o separa esercenti"**, nella scheda di un movimento e nell'elenco di un esercente:
    scegli con chi contarlo, e vale anche per i movimenti futuri. Si annulla con un tocco, e si può separare quando vuoi;
  - toccando un esercente in Analisi si aprono esattamente i movimenti contati in quella riga (prima si cercava il nome,
    e potevano essere di più). Ognuno conserva il testo originale della banca, e le categorie non cambiano.
- **Librerie aggiornate per la sicurezza.** Alcune librerie avevano vulnerabilità note, corrette dai loro autori (Spring
  Boot, Tomcat, Guava, Angular). WalletTracker non usa le parti difettose, quindi i tuoi dati non risultano esposti:
  aggiornarle toglie comunque il dubbio.

## 1.3.5

- **"Aggiorna ora" con una banca lenta: il messaggio giusto.** Quando una banca non risponde (Enable Banking aspetta 60
  secondi per ogni conto, poi dice "timeout"), con più conti della stessa banca "Aggiorna ora" durava più di due minuti:
  il server web smetteva di aspettare e la pagina diceva "il backend è avviato?", anche se il backend era acceso e
  stava ancora lavorando. Ora il server web aspetta fino a dieci minuti e, se non basta, la pagina dice che una banca
  sta impiegando troppo e che l'aggiornamento continua sul server. Anche gli altri casi hanno la loro frase: backend
  spento, connessione assente, errore con il suo codice.

## 1.3.4

- **Il grafico della liquidità, pieno anche nei giorni in cui la banca non ha dato il saldo.** Con l'app sempre accesa
  alcuni giorni restavano tratteggiati ("stima"). Due motivi, tutti e due corretti:
  - il saldo della banca si leggeva "al massimo una volta in 20 ore", e con gli aggiornamenti ogni 6 ore la lettura
    cadeva ogni 26 ore, due ore più tardi ogni giorno: circa ogni 12 giorni un conto restava un giorno intero senza
    saldo. Ora si legge una volta per giorno di calendario, al primo aggiornamento dopo mezzanotte. Le letture restano
    una al giorno per conto;
  - un giorno senza saldo tra due saldi veri della banca ora si disegna pieno se i conti tornano: il saldo di prima più i
    movimenti di quei giorni dà esattamente il saldo dopo. Se non tornano (manca un movimento), resta tratteggiato, e
    il tratteggio dice dove cercare.

## 1.3.3

- **I backup su un disco di rete o USB, controllati.** Se all'accensione del server Docker parte prima che il disco dei
  backup (un NAS con NFS o SMB, un disco USB) sia collegato, l'app vedeva la cartella vuota del server: la pagina
  Impostazioni diceva "Ultimo backup: nessuno" e il backup della notte poteva finire sul disco del server invece che sul
  NAS. Ora la cartella ha un "segno": se manca, il backup non si fa e l'app avvisa in cima alla pagina, con il comando
  per sistemare. E su Linux lo script di installazione, quando la cartella è su un disco di rete, propone di far
  aspettare il disco a Docker all'avvio (una riga, con la password di sudo), e si ferma se il disco adesso non è
  collegato.

## 1.3.2

- **Riepilogo sul computer: la colonna di destra senza buchi.** Le schede di destra (spese per categoria, cose da
  sistemare, in arrivo, investito) stanno di nuovo una sotto l'altra. Da quando la liquidità ha il grafico e l'elenco
  dei conti la colonna di sinistra è più alta, e prima le schede di destra si allargavano su tutta la sua altezza con grandi
  spazi vuoti in mezzo.

## 1.3.1

- **Tailscale guidato, senza comandi**: avviando WalletTracker, lo script chiede se attivare Tailscale (serve per il
  telefono e per collegare le banche) e guida passo passo: apre la pagina per scaricarlo, aspetta che tu entri con il
  tuo account, poi prepara tutto da solo. Puoi rispondere "più tardi" o "non mi serve". Per farlo dopo, o su un PC
  nuovo, c'è il nuovo file da doppio clic **Attiva Tailscale**. Se qualcosa non va, lo script spiega cosa fare e l'app
  parte lo stesso.
- **Tailscale su un PC nuovo**: `installa -Tailscale` (o `--tailscale`) ora toglie dal `.env` i nomi Tailscale che
  non sono questo PC, per esempio quello di un computer sostituito. Prima restavano nell'elenco prima del nome nuovo, e
  dopo il consenso la banca rimandava a un indirizzo che non risponde più. Lo script dice quali ha tolto, da togliere
  anche su Enable Banking.
- **Revolut e i pagamenti in attesa**: per le banche che non danno il saldo contabile (come Revolut) l'app ora tiene
  conto dei pagamenti in attesa compresi nel saldo, e non li conta una seconda volta quando vengono contabilizzati:
  niente più avviso "i movimenti non tornano" ogni giorno, né pagamenti contati due volte. Il saldo comprende i
  pagamenti in attesa, come nell'app della banca e come le spese; nella pagina Conti, se ce ne sono, una riga mostra
  anche il saldo contabile. Lo stesso per un saldo scritto da te su un conto collegato.
- **Meno avvisi falsi dal controllo dei saldi**: quando una banca scala il saldo prima di mostrare il movimento, l'app
  ora lo riconosce, e non segnala una differenza che non c'è. Se la banca indica l'ultimo movimento compreso nel
  saldo, anche il saldo mostrato non lo conta due volte.
- **Regole sul codice della banca**: alcune banche mandano con il movimento un codice che dice che operazione è (per
  esempio ING "Accredito Stipendio/Pensione"). Ora una regola può guardare quel codice invece del testo: nel modulo
  delle Regole scegli "Cerca nel codice dell'operazione della banca". Il codice si vede nella scheda del movimento, in
  Dettagli, con "crea una regola". Nuove regole di partenza: lo stipendio va in *Stipendio e pensione*, il prelievo
  con la carta in *Contanti e prelievi*, i bonus della banca e i premi Revolut in *Rimborsi fiscali e bonus*, anche
  quando la causale non lo dice.
- **Interessi passivi**: gli interessi che paghi alla banca (uno scoperto, una linea di credito) vanno in *Costi
  bancari*. Prima restavano spese senza categoria.
- **Il grafico della liquidità, più leggibile e senza salti**: di partenza mostra gli ultimi 3 mesi, con i pulsanti 1M,
  3M e 1A (la scelta si ricorda); in un anno intero un giorno era largo meno di un pixel, e i primi giorni salvati non
  si vedevano. Il punto di oggi è più piccolo e non copre più la fine della linea. Toccando un conto, il grafico di prima
  resta finché non arriva il nuovo, che appare con una breve dissolvenza: la scheda non cambia altezza e la pagina non
  salta più (prima il grafico spariva per un momento e tutto quello che c'era sotto saliva e scendeva). Anche scorrendo
  il grafico di un conto il grafico resta fermo; sopra, il saldo del giorno scelto o quanto è cambiato nel periodo
  ("+1.250 € dal 22 ago").
- **La barra in basso non trema più scorrendo i grafici sul telefono**: l'etichetta del giorno, vicino al bordo, usciva
  dallo schermo di qualche pixel, e la barra si spostava a ogni giorno. Ora l'etichetta resta sempre dentro il grafico.
- **Meno salti in tutta l'app**: cambiando mese nel Riepilogo, la frase sotto la cifra non cambia più forma prima che
  arrivino i numeri del mese (passava da due righe a una e la pagina saliva, poi riscendeva). In Budget il modulo
  "Nuovo budget" compare insieme all'elenco, sotto di lui: prima compariva in cima e all'arrivo dei budget veniva spinto
  giù di colpo. Gli avvisi in cima alla pagina (una versione nuova, i backup…) si aprono con una breve animazione invece
  di spingere giù tutto di scatto.
- **Riepilogo: le cose da sistemare più in alto.** I riquadri "movimenti da verificare" e "categorie suggerite" vengono
  subito dopo le spese per categoria: sul telefono prima della liquidità, sul computer sopra gli investimenti. Prima
  erano in fondo alla pagina.
- **Trade Republic: aumenti di capitale riconosciuti.** L'esercizio dei diritti di un aumento di capitale ("Call on
  Intermediate Securities") ora è un **acquisto di titoli**: prima contava come una spesa senza categoria, nel Riepilogo
  e nei budget, e mancava in Investimenti. E quando Trade Republic restituisce la tassa sulle transazioni finanziarie (la
  "Tobin tax") addebitata per errore, il movimento "FTT incorrectly charged" va da solo in **Rimborsi fiscali e bonus**.
  Vale anche per i movimenti già presenti, al prossimo aggiornamento del conto; quelli corretti a mano restano come li
  hai lasciati.

## 1.3.0

- **WalletTracker anche in inglese**: in Impostazioni → Lingua l'app passa dall'italiano all'inglese e ritorno, quando
  vuoi. Vale per tutta l'installazione, il computer e il telefono. Date, numeri e importi seguono la lingua; le
  categorie di partenza che non hai rinominato prendono il nome inglese ("Groceries"). Resta com'è quello che arriva
  da fuori o da te: i testi dei movimenti mandati dalle banche, le regole di partenza, le categorie che hai
  rinominato, le tue note.
- **L'installazione chiede la lingua**: al primo avvio lo script chiede "Lingua / Language", e da lì in poi parla solo
  quella; l'app si apre nella stessa lingua. Nello ZIP c'è la cartella **English**, con le istruzioni in inglese e
  "Start / Update / Backup WalletTracker" da doppio clic. Anche la guida è in inglese: GUIDE.md.
- **Importa anche i file Excel**: il file che esporta la banca (per esempio "Esporta in excel" di Fineco) si carica così
  com'è, senza convertirlo. L'app trova da sola la tabella anche quando sopra ci sono delle righe di note.
- **Completa lo storico dei conti collegati**: quando colleghi un conto, la banca dà i movimenti solo degli ultimi mesi.
  Ora puoi caricare il file della banca anche in un conto collegato: l'app aggiunge **solo i movimenti più vecchi** di
  quelli arrivati dalla banca, e salta gli altri, così non nascono doppioni. Prima si poteva solo con Trade Republic.
- **Collegare un conto nuovo: l'app spiega che cosa fare.** La tua applicazione Enable Banking è in modalità ristretta
  e passa all'app solo i conti della sua lista: un conto aperto dopo va prima aggiunto lì ("Link accounts"). Ora
  Impostazioni e "Collega una banca" lo dicono con i passi, e se al ritorno dalla banca non arriva nessun conto la pagina
  spiega il motivo invece di scrivere "0 conti".
- **Due conti diversi non vengono mai confusi** al collegamento, anche se Enable Banking desse loro la stessa impronta.
- **Rimuovere un collegamento senza perdere la storia**: in Conti, la sezione "Collegamenti alle banche" mostra ogni
  banca collegata, anche quelle con il consenso scaduto o senza conti, con "Rimuovi collegamento". L'app chiude il
  consenso su Enable Banking e smette di leggere quei conti, ma **i conti e i movimenti restano**. Se un giorno ricolleghi
  la banca, ritrovi gli stessi conti, senza movimenti doppi. I collegamenti senza conti (i tentativi con una banca non
  ancora nella lista di Enable Banking) invece si cancellano.
- **Il file di Trade Republic si importa in qualunque conto**: la pagina Importa riconosce l'esportazione delle
  transazioni di Trade Republic e la legge da sola, senza scegliere le colonne. Le operazioni sui titoli (azioni
  trasferite, diritti di un aumento di capitale), che non muovono denaro, si saltano invece di dare "manca l'importo";
  gli importi sono quelli che vedi sul conto, con tasse e commissioni (gli interessi netti, il bollo con il suo importo).
  In un conto Trade Republic **collegato** completa anche controparte e causale dei movimenti arrivati dalla banca
  senza testo, come "Completa i movimenti": basta un caricamento.
- **Una pagina sola per i file: "Completa i movimenti" è dentro Importa.** Con l'esportazione di Trade Republic, Importa
  carica i movimenti non ancora presenti e, se il conto è collegato, completa con causale e controparte quelli ricevuti
  dalla banca. Le righe che non trovano corrispondenza sono elencate in "Da verificare". Il vecchio indirizzo porta a
  Importa.
- **Nessun movimento perso appena prima dello storico della banca**: con il file di Trade Republic, una riga dei 3 giorni
  prima del primo movimento arrivato dalla banca non si aggiungeva, anche quando la banca non l'aveva. Ora si aggiunge,
  e la stessa operazione con la data spostata si riconosce come prima, senza doppioni.
- **Gli avvisi si chiudono**: ogni avviso (Riepilogo, Investimenti, strisce in cima) ha una crocetta. Chiuso, resta
  chiuso su quel dispositivo finché la situazione non cambia: un budget superato in più, un altro conto, un altro
  problema dei backup lo fanno ricomparire.
- **Niente più avviso "si vedono solo i bonifici" per un dossier che riceve cedole o dividendi**: succedeva con un conto
  titoli in cui i titoli sono arrivati da un altro tuo conto, senza acquisti propri. Ora l'avviso compare solo per un
  conto di cui si vedono davvero soltanto i bonifici.
- **La pagina Importa dice che cosa farà**: scegliendo il conto (manuale o collegato) vedi subito se aggiungerà tutte
  le righe o solo i mesi più vecchi; caricato il file, quante righe si aggiungono e perché le altre no.
- **Il Riepilogo mostra anche quanto hai speso nell'anno**: accanto alla cifra del mese, in piccolo, il totale da inizio
  anno. Guardando un mese passato conta fino alla fine di quel mese ("Gen–mar 2025", "Tutto il 2025").
- **La guida di Trade Republic in Importa** è una scheda da aprire come quella di "Collega una banca", staccata dal
  riquadro sotto.
- **Cambiando mese, il grafico del Riepilogo si disegna una volta sola**: prima ripartiva due volte, la prima ancora con i
  numeri del mese lasciato.
- **Investimenti: le rendite di un mese solo.** Nella scheda "Cedole, dividendi e interessi", sopra gli elenchi "Per
  tipo" e "Da dove", un interruttore sceglie se mostrare le rendite di tutto il periodo (come prima) o solo quelle del
  mese della barra in evidenza. Toccando un'altra barra gli elenchi la seguono, e i collegamenti a Movimenti aprono
  quel mese.
- **Il grafico della liquidità**: nel Riepilogo, la scheda "Liquidità" mostra come sono cambiati i soldi sui conti,
  giorno per giorno, fino a un anno. Da ora l'app salva ogni giorno il saldo di ogni conto (linea piena); per i giorni
  prima lo stima togliendo i movimenti dal saldo vero successivo (linea tratteggiata, "stima"). Scorrendo il grafico, il
  totale mostra quel giorno. Con conti in più valute, dei pulsanti sopra il grafico scelgono quale tracciare (una alla
  volta, senza conversioni). Toccando un conto dell'elenco il grafico mostra solo quel conto, per confrontarlo con il
  suo estratto. A Conti si va con "Vedi i conti", in alto nella scheda.

- **Il saldo dei conti collegati è sempre aggiornato**: la banca dà il saldo al massimo una volta al giorno, i movimenti
  più spesso. Ora un movimento arrivato dopo l'ultimo saldo (per esempio una cedola) si aggiunge subito al saldo nella
  pagina Conti, nel Riepilogo e nel grafico della liquidità, invece di aspettare che la banca ridia il saldo.

- **Il controllo dei saldi**: ogni volta che la banca dà un saldo nuovo (o ne scrivi uno tu), l'app verifica che torni
  con il saldo di prima più i movimenti arrivati in mezzo. Se non torna, un avviso nel Riepilogo dice quale conto, in
  quale periodo e di quanto, con i movimenti da controllare: di solito manca un movimento, che si recupera caricando il
  file della banca in Importa. Quando arriva, l'avviso sparisce da solo.

Usi già WalletTracker? Non cambia niente: l'app e gli script restano in italiano finché non scegli tu.

## 1.2.7

- **Cedole e dividendi davvero netti, titolo per titolo**: le ritenute di Fineco ("Rit.ced.su", "Rit.div.su") non si
  abbinavano alla loro cedola o al loro dividendo, e finivano tutte nella riga "Ritenute non abbinate". Il totale era
  giusto, ma le righe "Cedole", "Dividendi" e i titoli erano lordi. Ora ogni ritenuta si toglie dalla sua rendita,
  anche quella degli interessi sulla liquidità, e l'abbinamento funziona anche con banche che scrivono i testi in altro
  modo (con il codice ISIN del titolo).
- **Il giro titoli tra i tuoi conti non è più una tassa**: le righe "Ritenuta Fiscale … Qta/Val.nom." che Fineco
  scrive quando sposti titoli da un tuo conto a un altro (un addebito su uno, lo stesso accredito sull'altro) ora sono
  trasferimenti interni. Non toccano più il netto delle rendite e non compaiono come costo, nemmeno quando l'app ha un
  lato solo.
- **Lo stesso titolo da due banche è una riga sola** in "Da dove" (per esempio "ENEL" di Fineco ed "Enel" di Trade
  Republic).
- **La nota sotto l'investito dice che cosa contengono le vendite**: sono come le registra la banca, e il capital gain
  che la banca paga a parte è in "Altre tasse".
- La riga che resta per le ritenute senza la loro cedola nel periodo si chiama "Ritenute senza la loro rendita nel
  periodo" e non porta più a un elenco sbagliato.

L'aggiornamento sistema da solo le righe che hai già, ma non quelle a cui hai scelto il tipo a mano.

## 1.2.6

- **Le ritenute hanno un tipo tutto loro, "Ritenute sulle rendite"**: prima erano una tassa con la categoria
  "Ritenute", e se rinominavi quella categoria Investimenti non le riconosceva più e mostrava le rendite più alte del
  vero. Ora il conto è giusto qualunque nome abbiano le tue categorie. Le altre tasse (bollo, capital gain, Tobin tax)
  si chiamano "Altre tasse investimenti".
- **Per vedere le ritenute pagate**: in Investimenti come prima (lordo, ritenute, netto), e in Movimenti con il filtro
  Tipo → "Ritenute sulle rendite".

L'aggiornamento sistema da solo le ritenute che hai già, anche quelle scelte a mano, e le regole; poi la categoria
"Ritenute" non serve più e sparisce (resta solo se ci avevi messo un budget).

## 1.2.5

(La 1.2.4 non è stata pubblicata: il rilascio si è fermato perché mancavano queste novità.)

- **Niente backup "vuoti"**: se il database non ha ancora le tabelle di WalletTracker (un'installazione appena creata),
  il backup non si fa, e l'app lo dice. Così un backup senza i tuoi dati non prende mai il posto di uno buono.
- **Sul telefono "Quest'anno" sta nel suo riquadro**: in Investimenti usciva dal pulsante, e sui telefoni più stretti
  anche "Settimana" in Analisi.

## 1.2.3

- **I backup non crescono più per sempre**: si tengono gli ultimi 14 automatici, 10 fatti a mano e 3 di prima di ogni
  aggiornamento o ripristino. In Impostazioni → Backup se ne vedono 5, con "Mostra tutti", e le date in colonna.

I backup in più si tolgono da soli, ognuno al primo backup nuovo del suo tipo dopo l'aggiornamento.

## 1.2.2

- **Riepilogo**: "Dove vanno" ora si chiama **"Spese per categoria"**; sul telefono la scheda sta subito sotto il
  grafico, e la liquidità dopo.

## 1.2.1

- **"Aggiorna" funziona anche quando il servizio di GitHub per le versioni non risponde**: lo script riprova da solo, e
  se serve legge l'ultima versione dalla pagina normale di GitHub. Lo ZIP si controlla con la sua impronta, come sempre.
- **Gli errori dicono il motivo**: il codice di GitHub e che cosa vuol dire, invece di "controlla la connessione".
- **Ritocchi di "Aggiorna"**: su Windows la domanda di conferma diceva "Aggiorno WalletTracker alla  Prima…", senza il
  numero della versione; e le novità si leggono senza i segni di formattazione (`**`).

Chi ha già scelto la cartella dei backup non si vede fare la domanda: lo script la chiede solo a chi non l'ha mai scelta.

## 1.2.0

- **Scegli dove salvare i backup**: al primo avvio lo script chiede la cartella (un disco esterno, o la cartella di
  Google Drive sul computer), e per cambiarla dopo c'è `installa.ps1 -CartellaBackup`
  (`./installa.sh --cartella-backup`). Niente più `.env` da modificare a mano.
- **L'app mostra dove sono i backup**: in Impostazioni → Backup, con il comando per cambiare cartella.
- **La guida**: come tenere i backup su Google Drive ("Esegui il mirroring dei file"), capitolo 8.

Hai già la 1.1.1? Doppio clic su **Aggiorna WalletTracker**: una volta sola ti chiederà dove salvare i backup
(Invio lascia quella di adesso, la cartella **backup**). Se ne scegli un'altra, i backup già fatti restano dove sono:
spostali tu.

## 1.1.1

- **Collegare le banche dallo ZIP funziona**: Enable Banking vuole un indirizzo https, e ora l'app usa quello di
  Tailscale anche quando la apri dal server (http://localhost:8000). Al ritorno dalla banca si apre l'indirizzo di
  Tailscale, l'app chiede il PIN e finisce il collegamento. Prima la banca rimandava a una pagina che non rispondeva.
- **Senza Tailscale l'app lo dice prima**: in "Collega una banca" e in Impostazioni, con che cosa fare, invece di
  fermarsi dopo il consenso alla banca.
- **Investimenti più compatti**: gli elenchi lunghi ("Da dove", con un titolo per riga) mostrano le prime 5 righe, con
  "Mostra tutti" e "Mostra meno"; la liquidità è sotto i bonifici, e la pagina non lascia più spazi vuoti.
- **La guida**: Tailscale prima delle banche, perché serve anche a collegarle.

Hai già la 1.1.0? Doppio clic su **Aggiorna WalletTracker**. Se avevi registrato su Enable Banking solo
`https://localhost:8443/callback`, aggiungi l'indirizzo di Tailscale che trovi in Impostazioni.

## 1.1.0

- **Aggiorna con un doppio clic** ("Aggiorna WalletTracker"): l'app passa all'ultima versione da sola, con un backup
  prima; se la versione nuova non parte, torna da sola a quella di prima, con i dati di prima.
- **L'app avvisa quando esce una versione nuova**: una striscia in alto, e le novità in Impostazioni → Informazioni.
- **Avvia, Aggiorna e Backup con un doppio clic**, su Windows e sul Mac: niente terminale e niente comandi.
- **Docker Desktop spento?** Lo script lo accende da solo, e alla fine dice se all'accensione del computer
  WalletTracker ripartirà da solo.
- **Ritocchi**: le maiuscole a inizio riga in tutta l'app ("Acquisto titoli", "Rinomina"…), niente riquadro dopo un
  clic su "Cambia il logo", le azioni che non vanno più a capo a metà; "crea una regola" in un movimento senza
  categoria è un collegamento.

**Da questa versione in poi** si aggiorna con "Aggiorna WalletTracker". Per arrivarci dalla 1.0.0, una volta sola,
scarica lo ZIP della 1.1.0 dalla pagina delle versioni (`docs/50`, parte S).

## 1.0.0

La prima versione pubblicata.

- **I tuoi conti**, letti dalle banche con Enable Banking o importati da file CSV (anche Trade Republic e Tinaba),
  classificati da regole, suggerimenti e, se vuoi, dall'intelligenza artificiale.
- **Riepilogo, Movimenti, Analisi, Budget, Abbonamenti e Investimenti**, pensati per il telefono.
- **Un PIN** per aprire l'app (facoltativo dal computer su cui è installata), con il codice di recupero.
- **Dal telefono**, ovunque, con Tailscale e un https vero; l'app si installa come un'app vera.
- **Backup** cifrati con una password tua, ogni notte da soli, e "Fai un backup adesso" dalle Impostazioni.
