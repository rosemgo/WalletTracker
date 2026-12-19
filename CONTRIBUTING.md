# Contribuire a WalletTracker

> **English.** Contributions are welcome. The quickest way to start is the Dev Container: install Docker and VS Code
> with the *Dev Containers* extension, fork and clone the repository, open it in VS Code and choose **Reopen in
> Container**. Java 21, Maven, Node.js 24, Angular CLI and a development PostgreSQL are set up for you; no bank
> credentials are needed (tests use fake keys and a fake bank server). Work on a branch, run `./mvnw test` in
> `backend/` and `npm test -- --watch=false` in `frontend/`, then open a pull request against `main`: CI must be
> green. New UI texts need their English translation (`npm run i18n`, checked by `npm run i18n:check`). Never commit
> `.env`, `secrets/`, keys or real banking data, and report vulnerabilities privately (see [SECURITY.md](SECURITY.md)).
> The full guide (in Italian) is [docs/sviluppo-dev-container.md](docs/sviluppo-dev-container.md).

Grazie per voler dare una mano. WalletTracker gestisce dati bancari: qui sotto quello che serve per partire, e le
poche regole che proteggono chi usa l'app.

## 1. Preparare l'ambiente: il Dev Container

Il modo più semplice, su Windows, Linux e macOS: tutto (Java 21, Maven, Node.js 24, Angular CLI, un PostgreSQL di
sviluppo) sta in un container, e sul tuo computer non installi altro.

1. Installa **Docker** (su Windows Docker Desktop, con il progetto dentro WSL2) e **VS Code** con l'estensione
   **Dev Containers**.
2. Fai un **fork** del repository su GitHub e clonalo.
3. Apri la cartella in VS Code e scegli **Reopen in Container**. La prima volta ci vuole qualche minuto: scarica le
   immagini e le dipendenze.

La guida completa, con Windows passo passo e i problemi più comuni, è in
[`docs/sviluppo-dev-container.md`](docs/sviluppo-dev-container.md). Se preferisci installare gli strumenti sul tuo
computer, i comandi sono nella sezione "Sviluppo" del [README](README.md).

## 2. La banca: non serve

Per sviluppare **non servono credenziali bancarie**, né quelle di chi mantiene il progetto (che non vengono mai
condivise):

- **i test** non chiamano nessuna banca: usano chiavi e un server di Enable Banking finti;
- **l'app** parte e funziona anche senza banca. Per avere dei movimenti su cui lavorare, crea un conto manuale e
  importa un file CSV ([`docs/25`](docs/25-fase-3-passo-6-import-csv.md));
- **se lavori proprio sul collegamento alla banca**, crea la tua applicazione su [Enable Banking](https://enablebanking.com)
  (anche nell'ambiente *Sandbox*, con banche finte, [`docs/02`](docs/02-fase-0-collegamento-banca.md)) e metti le tue
  credenziali in `~/.config/wallettracker-dev` (guida del Dev Container, parte C).

## 3. Proporre una modifica

1. **Prima di un lavoro grosso**, apri una issue per parlarne: si evita di lavorare su qualcosa che non entrerebbe.
2. Lavora su un **ramo** del tuo fork, partendo da `main` aggiornato.
3. **Prova** la modifica: i test, e l'app se la modifica si vede.

   ```bash
   cd backend && ./mvnw test
   ```

   ```bash
   cd frontend && npm test -- --watch=false
   ```

4. Apri una **pull request** verso `main`, spiegando che cosa cambia e perché. In `main` si entra solo con una pull
   request e con la CI verde (backend, frontend, installazione con Docker): la CI parte da sola sulla tua pull request.

## 4. Come è scritto il progetto

- **Italiano**: codice, commenti e documenti sono in italiano. I commenti spiegano il **perché** di una scelta, non
  solo che cosa fa il codice: il progetto è anche un percorso per imparare (ogni passo ha un documento in `docs/`).
  Una modifica importante porta con sé il suo documento, o aggiorna quello che c'è.
- **Due lingue nell'app**: ogni testo nuovo della dashboard ha la sua traduzione inglese in `frontend/src/locale`.
  `npm run i18n` aggiorna i file, `npm run i18n:check` (anche nella CI) controlla che non manchi niente
  ([`docs/lingue-2-inglese.md`](docs/lingue-2-inglese.md)).
- **Il database** cambia solo con una nuova migrazione Flyway (`backend/src/main/resources/db/migration`), mai
  modificando una migrazione già pubblicata: le installazioni esistenti l'hanno già applicata.
- **La formattazione** del frontend segue `frontend/.prettierrc`.

## 5. Sicurezza e dati

- **Mai su Git**: `.env`, la cartella `secrets/`, file `.pem` o altre chiavi, `.data/`, backup, ed esportazioni con
  dati bancari veri (anche nei test o negli screenshot delle pull request). Il `.gitignore` ne copre molti, ma
  controlla sempre che cosa stai aggiungendo (`git status`).
- **Una vulnerabilità non si segnala con una issue pubblica**: usa la segnalazione privata di GitHub, come spiegato in
  [`SECURITY.md`](SECURITY.md).
- Le scelte di sicurezza del progetto sono in [`docs/17-sicurezza.md`](docs/17-sicurezza.md): una modifica che le
  tocca va spiegata nella pull request.

## Licenza

Contribuendo accetti che il tuo codice sia distribuito con la stessa licenza del progetto, la [MIT](LICENSE).
