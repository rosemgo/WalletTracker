# Sviluppare nel Dev Container

Fuori dalla numerazione, come `docs/sviluppo-comandi.md`. Un terzo modo di sviluppare, accanto al modo A (lo script) e
al modo B (backend e dashboard dal PC): tutto quello che serve (Java 21, Maven, Node.js 24, Angular CLI, un database)
sta in un **container**, e VS Code ci lavora dentro. Sul tuo computer non installi niente, a parte Docker e VS Code.

I file sono in `.devcontainer/`:

| File | Che cosa fa |
|---|---|
| `devcontainer.json` | lo legge VS Code: quale container, quali strumenti in più (le "feature"), estensioni, porte |
| `docker-compose.yml` | i due container: `app` (dove lavori) e `db` (PostgreSQL 18 solo per lo sviluppo) |
| `sviluppo.env` | le impostazioni di serie dell'istanza di sviluppo (sincronizzazione automatica spenta) |
| `post-create.sh` | al primo avvio scarica le dipendenze di Maven e npm, e installa Angular CLI |

Lo stesso `devcontainer.json` funziona **oggi sul PC** (Windows con WSL2) e **domani su un server Linux** raggiunto
con Remote-SSH: i container girano dove sta il codice, e VS Code porta le porte sul tuo PC.

---

## Parte A: che cosa resta separato dall'app installata

Il Dev Container è un'istanza **a parte**. Non tocca l'app installata (sul server o sul PC), e l'app installata non
tocca lui:

| | App installata (`docker-compose.yml`) | Dev Container (`.devcontainer/`) |
|---|---|---|
| Progetto Compose | `wallettracker` | `wallettracker-dev` |
| Database | volume `wallettracker_db-data` | volume `wallettracker-dev-db` (database `wallettracker_sviluppo`) |
| Chiave di cifratura | `.data/encryption.key` | nel volume `wallettracker-dev-dati` |
| Chiave di Enable Banking | `secrets/enable-banking.pem` | `~/.config/wallettracker-dev/enable-banking.pem` (parte C) |
| Porte sul PC | 8000 (http), 8001 | 8080 (backend), 8443 (dashboard) |
| Sincronizzazione automatica | accesa (ogni 6 ore) | **spenta**: solo "Aggiorna ora" (parte G) |

`docker compose ls` mostra i due gruppi separati. Queste protezioni sono scritte in `.devcontainer/docker-compose.yml`
come variabili d'ambiente, che contano più di qualsiasi `.env`: anche se nella cartella del progetto c'è un `.env`
(che il backend legge, `application.yml`), il Dev Container usa comunque il **suo** database e la **sua** chiave.

Il `docker-compose.dev.yml` della radice è un'altra cosa: apre la porta del database **dell'app installata**, per il
modo B (`docs/44`, parte E). Il Dev Container non lo usa.

## Parte B: che cosa serve

| Dove | Che cosa installare, una volta |
|---|---|
| **Windows** | Docker Desktop (con il motore WSL2, quello di serie), Ubuntu in WSL (`wsl --install`), VS Code con le estensioni **WSL** e **Dev Containers** |
| **Linux** (PC o server) | Docker Engine con il plugin Compose, almeno la 2.24 (`docker compose version`); l'utente nel gruppo `docker`; VS Code con **Dev Containers** (e **Remote - SSH** se il server è un altro) |
| **macOS** | Docker Desktop, VS Code con **Dev Containers** |

Java, Maven, Node.js e PostgreSQL **non** servono sul computer: sono nel container.

## Parte C: le credenziali di Enable Banking (una volta)

Il Dev Container usa la **banca vera**, con la tua applicazione di Enable Banking: la stessa dell'app installata.
Le credenziali non stanno nel progetto, ma in una cartella nella tua home, `~/.config/wallettracker-dev`, che il
container vede **in sola lettura**:

```
~/.config/wallettracker-dev/
├── banca.env              ENABLE_BANKING_APP_ID=... (una riga)
└── enable-banking.pem     la chiave privata dell'applicazione
```

Perché lì e non nel progetto: non può finire su GitHub per sbaglio, resta se cloni di nuovo il progetto, e sul server
(parte E) ha lo stesso percorso, quindi `devcontainer.json` è uno solo. E solo queste due cose: non tutto il `.env`
dell'app installata, che ha anche la password del database e quella dei backup, che qui non servono.

Dal terminale di Ubuntu (WSL), sul PC Windows. Il `.env` e `secrets/` dell'app installata li leggi dalla loro cartella
su `C:`, che da WSL si chiama `/mnt/c/...`: negli esempi `/mnt/c/Users/nome/Documenti/WalletTracker`, da sostituire
con la tua (tra virgolette, se ha degli spazi). La cartella:

```bash
mkdir -p ~/.config/wallettracker-dev
```

La riga dell'Application ID, presa dal `.env`:

```bash
grep '^ENABLE_BANKING_APP_ID=' "/mnt/c/Users/nome/Documenti/WalletTracker/.env" > ~/.config/wallettracker-dev/banca.env
```

La chiave privata (se nel tuo `.env` `ENABLE_BANKING_PRIVATE_KEY_PATH` dice un altro file, copia quello, ma con
questo nome):

```bash
cp "/mnt/c/Users/nome/Documenti/WalletTracker/secrets/enable-banking.pem" ~/.config/wallettracker-dev/enable-banking.pem
```

Leggibili solo da te:

```bash
chmod 700 ~/.config/wallettracker-dev && chmod 600 ~/.config/wallettracker-dev/*
```

**L'indirizzo di ritorno.** Nella tua applicazione sul sito di Enable Banking deve esserci
`https://localhost:8443/callback` (è lo stesso del modo B). Il Dev Container lo usa sempre, sul PC come dal server:
VS Code porta la porta 8443 sul tuo PC, e il browser torna lì.

**Senza credenziali** l'app parte lo stesso: tutto funziona, tranne il collegamento a una banca. Le credenziali si
possono anche caricare dalla pagina Impostazioni della dashboard di sviluppo: finiscono nel database di sviluppo
(cifrate con la sua chiave) e vincono su quelle della cartella (`EnableBankingCredentials`).

`banca.env` può cambiare anche le impostazioni di serie di `.devcontainer/sviluppo.env` (per esempio
`WALLETTRACKER_SYNC_ENABLED`, parte G), ma **non** il database, la chiave di cifratura o il percorso della chiave
della banca: quelli sono fissi in `docker-compose.yml`.

## Parte D: sul PC Windows

**0. Ubuntu in WSL e Docker, una volta.** Docker Desktop usa già WSL per sé (in `wsl -l -v` c'è `docker-desktop`), ma
quello è il suo motore, non un posto dove lavorare: serve una distribuzione Linux tua, Ubuntu. Da PowerShell come
amministratore:

```bash
wsl --install -d Ubuntu
```

Al primo avvio chiede un nome utente e una password per Linux (la password non si vede mentre la scrivi). Se dà
`Wsl/Service/E_UNEXPECTED` e continua a chiedere il nome utente: `Ctrl+C`, `wsl --update`, riavvia Windows,
`wsl --unregister Ubuntu` (l'Ubuntu appena installato e vuoto; **mai** `docker-desktop`, che ha i dati di Docker) e
di nuovo `wsl --install -d Ubuntu`.

Poi, in Docker Desktop: **Settings → Resources → WSL integration** → attiva **Ubuntu** → **Apply & restart**. Infine,
nel terminale di Ubuntu, il permesso di usare Docker:

```bash
sudo usermod -aG docker $USER
```

Vale da un nuovo avvio di Ubuntu: chiudilo, in PowerShell `wsl --shutdown`, riaprilo. `docker version` deve mostrare
sia **Client** sia **Server**.

**Aprire Ubuntu nel posto giusto.** Dal menu Start ("Ubuntu") parte nella tua home (`~`, cioè `/home/<utente>`). Da
PowerShell usa `wsl ~`: il semplice `wsl` parte dalla cartella di Windows in cui sei (`/mnt/c/...`), cioè dal disco
`C:`. Il prompt lo dice: `utente@pc:~$` è la home di Linux, `.../mnt/c/...` è Windows.

**1. Il codice dentro WSL, non su `C:`.** Docker gira in WSL: con il codice su `C:` ogni lettura passa da Windows a
Linux, e la build e `ng serve` diventano lentissimi. In più, se la cartella su `C:` è sincronizzata (Nextcloud,
OneDrive, Dropbox...), è meglio che non lo sia la cartella `.git`: con due copie aperte insieme a volte si rovina.
Il disco di WSL invece non è sincronizzato da niente: la copia sicura è GitHub, quindi `git push` spesso. Dal
terminale di Ubuntu, nella home:

```bash
mkdir -p ~/progetti && cd ~/progetti
```

```bash
git clone https://github.com/rosemgo/WalletTracker.git
```

```bash
cd WalletTracker && code .
```

La copia su `C:` resta com'è (con il suo `.env`): il Dev Container non la usa. Per i commit, il tuo nome e la tua
email vanno impostati una volta in Ubuntu (`git config --global user.name ...` e `user.email ...`): il Dev Container
li copia da lì.

**2. Reopen in Container.** VS Code si apre collegato a WSL (in basso a sinistra: `WSL: Ubuntu`). Se in alto c'è la
striscia "Restricted Mode", **Manage → Trust**: senza, le estensioni restano spente. Poi VS Code propone **Reopen in
Container**; se non lo propone: `F1` → **Dev Containers: Reopen in Container**.

La prima volta ci vogliono alcuni minuti: scarica le immagini, aggiunge Maven, Node e Docker, poi `post-create.sh`
scarica le dipendenze. Alla fine, in basso a sinistra, **Dev Container: WalletTracker (sviluppo)** e, nel terminale,
`Pronto.` e se ha trovato le credenziali della banca. Le volte dopo parte in pochi secondi: VS Code lo propone tra le
cartelle recenti, come "WalletTracker [Dev Container]".

**3. Le porte.** Nella scheda **Ports** di VS Code devono esserci `localhost:8080` e `localhost:8443`. Se ci sono altri
numeri (per esempio 59888 e 59889), Windows ha riservato quelle porte: parte I.

## Parte E: su un server Linux, con Remote-SSH

Per esempio `dev-host` (Debian 13 con Docker), raggiunto con Tailscale. I container girano sul server, VS Code e il
browser restano sul PC.

1. **Sul server**, una volta: Docker Engine con il plugin Compose (parte B), e il progetto clonato nella tua home (come
   al punto 1 della parte D, senza `code .`).
2. **Le credenziali**, dal PC al server. Sul server crea la cartella (`mkdir -p ~/.config/wallettracker-dev`), poi dal
   terminale di Ubuntu sul PC:

   ```bash
   scp ~/.config/wallettracker-dev/banca.env ~/.config/wallettracker-dev/enable-banking.pem dev-host:.config/wallettracker-dev/
   ```

   e sul server i permessi, come nella parte C (`chmod 700 ...`).
3. **In VS Code sul PC**: `F1` → **Remote-SSH: Connect to Host...** → `dev-host` (il nome di Tailscale) → **Open
   Folder** → la cartella del progetto → **Reopen in Container**.

Le porte (8080, 8443) VS Code le porta sul tuo PC attraverso SSH: apri **https://localhost:8443** sul PC, come se
tutto girasse lì. Per questo l'indirizzo di ritorno della banca resta `https://localhost:8443/callback`.

## Parte F: lavorare

Dal terminale di VS Code (è già dentro il container, nella cartella del progetto).

**Il backend**, su http://localhost:8080:

```bash
cd backend && ./mvnw spring-boot:run
```

**La dashboard**, in un secondo terminale (`+` nel pannello Terminale):

```bash
cd frontend && npm start
```

poi apri **https://localhost:8443** sul PC. Il browser avvisa che il certificato non è valido: è quello di prova di
`ng serve`, come nel modo B; prosegui. Le modifiche alla dashboard si vedono appena salvi il file; per il backend,
`Ctrl+C` e rilancia.

**I test**, come li lancia la CI:

```bash
cd backend && ./mvnw test
```

```bash
cd frontend && npm test -- --watch=false
```

I test del backend usano Testcontainers, che avvia un PostgreSQL usa e getta: nel Dev Container gira nel Docker
**interno** al container ("Docker in Docker"), quindi non vede i container del tuo computer né l'app installata. Non
usano la banca né le tue credenziali: hanno chiavi e un server della banca finti.

**Il database di sviluppo** dagli strumenti del PC (DBeaver, pgAdmin): VS Code lo porta sul PC (scheda **Porte**,
"PostgreSQL di sviluppo"), di solito su `localhost:5432` (se è occupata, ne sceglie un'altra e la scrive lì). Database
`wallettracker_sviluppo`, utente `wallettracker`, password `sviluppo`. La password è scritta nel codice perché il
database non ha porte aperte: lo raggiungono solo il container `app` e, se lo usi, l'inoltro di VS Code su `localhost`.

## Parte G: la banca vera mentre sviluppi

Il database di sviluppo parte **vuoto**: le tabelle le crea Flyway al primo avvio del backend. Poi colleghi la banca
dalla dashboard di sviluppo (pagina Conti → Collega una banca), come la prima volta nell'app installata: è un
**consenso nuovo**, a parte quello dell'app installata.

**La sincronizzazione automatica è spenta** (`WALLETTRACKER_SYNC_ENABLED=false` in `sviluppo.env`). I conti si
aggiornano solo quando premi **Aggiorna ora**: è una lettura che fai tu, e la banca non la conta tra le circa 4 al
giorno permesse in automatico (`docs/aggiorna-ora.md`). Così le letture automatiche restano tutte all'app installata.

Per riaccenderla, nel tuo `banca.env`: `WALLETTRACKER_SYNC_ENABLED=true`, poi **Rebuild Container**. Ma allora vale
"l'unica regola" di `docs/sviluppo-comandi.md`: due backend che leggono in automatico gli stessi conti consumano le
letture il doppio, e l'app installata può restare senza.

**I dati sono veri.** Il volume `wallettracker-dev-db` contiene i tuoi movimenti reali, e `wallettracker-dev-dati` la
chiave che cifra i segreti salvati nella dashboard di sviluppo: trattali come i dati dell'app installata. Non sono
nei backup notturni (quelli sono dell'app installata), e non serve: se li perdi, ricolleghi la banca.

**Chi contribuisce senza la tua banca** (`CONTRIBUTING.md`): senza `~/.config/wallettracker-dev` l'app funziona lo
stesso; i movimenti si caricano con un conto manuale e un file CSV (`docs/25`), oppure con la propria applicazione di
Enable Banking (anche in Sandbox, con banche finte).

## Parte H: comandi utili

Dalla tavolozza di VS Code (`F1`):

- **Dev Containers: Rebuild Container**: ricostruisce il container `app` (dopo una modifica a `.devcontainer/`). Il
  database e le dipendenze di Maven restano, sono in volumi.
- **Dev Containers: Reopen Folder in WSL** (o **Locally**): esci dal container. VS Code ferma i container
  `wallettracker-dev`; i dati restano.

Dal terminale del computer (non del container), per vedere i gruppi:

```bash
docker compose ls
```

**Ricominciare da zero** con il database di sviluppo (per esempio per provare le migrazioni Flyway da un database
vuoto): esci dal container, togli i container del gruppo **di sviluppo** (`-p wallettracker-dev`, senza `-v`: i volumi
restano tutti), poi cancella **solo** il volume del database di sviluppo, scritto per intero:

```bash
docker compose -p wallettracker-dev down
```

```bash
docker volume rm wallettracker-dev-db
```

Al prossimo Reopen in Container il database riparte vuoto, e la banca va ricollegata. Mai `docker compose down -v` o
`docker volume prune` per questo: sono comandi che cancellano volumi in blocco, e su un computer dove gira anche l'app
installata potrebbero portarsi via `wallettracker_db-data`, cioè i tuoi dati veri.

## Parte I: se qualcosa non va

| Sintomo | Causa e rimedio |
|---|---|
| All'avvio, un errore su `env_file` o su `required` | Compose più vecchio della 2.24 (`docker compose version`): aggiorna Docker (Desktop o Engine) |
| La banca, dopo il consenso, torna su una pagina che non risponde o su un'altra app | la 8443 sul PC era già occupata (per esempio da `npm start` del modo B) e VS Code ha usato un'altra porta: chiudi l'altro `ng serve`, poi nella scheda **Porte** fai ripartire l'inoltro della 8443 |
| "Collega una banca" dice che Enable Banking non è configurato | manca `banca.env` o `enable-banking.pem` in `~/.config/wallettracker-dev` (i nomi devono essere esatti): sistemali e fai **Rebuild Container** |
| Il backend non riesce a leggere `enable-banking.pem` (errore all'avvio o al collegamento) | i permessi: il file deve essere del tuo utente, non di root (`chmod 600`, parte C) |
| Tutto lentissimo su Windows | il codice è su `C:` invece che in WSL: parte D, punto 1 |
| "Reopen in Container" resta fermo su `docker version`, o `docker version` in Ubuntu non risponde | il collegamento tra Ubuntu e Docker Desktop si è inceppato (succede dopo un `wsl --shutdown`): **Quit Docker Desktop** dall'icona vicino all'orologio (chiudere la finestra non basta), riaprilo, aspetta "Engine running", poi `F1` → **Developer: Reload Window** e di nuovo **Reopen in Container** |
| `permission denied ... /var/run/docker.sock` in Ubuntu | manca il gruppo `docker`, o Ubuntu non è stato riavviato dopo: parte D, punto 0 |
| Nella scheda **Ports** le porte sono altre (59888, 59889...) invece di 8080 e 8443 | Windows le ha riservate per Hyper-V: `netsh interface ipv4 show excludedportrange protocol=tcp` mostra intervalli che le contengono. Succede quando le porte dinamiche partono troppo in basso (`netsh int ipv4 show dynamicport tcp` dice 1024): da PowerShell come amministratore `netsh int ipv4 set dynamic tcp start=49152 num=16384` e `netsh int ipv6 set dynamic tcp start=49152 num=16384` (il valore di serie di Windows), poi riavvia. Lo stesso blocco impedisce anche la 8000 dell'app installata |
| Il browser dà "connessione annullata" su https://localhost:8443, ma `curl -k https://localhost:8443` dentro il container risponde | `ss -ltnp \| grep 8443` dice `[::1]:8443`: `ng serve` ascolta solo su IPv6 e VS Code si collega a 127.0.0.1. `sviluppo.env` lo evita (`NODE_OPTIONS=--dns-result-order=ipv4first`): se il container è di prima, **Rebuild Container** |
| Il browser avvisa che il certificato non è valido | è quello di prova di `ng serve`: **Avanzate → Accetta il rischio e continua** (una volta) |
