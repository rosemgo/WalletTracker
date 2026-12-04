#!/usr/bin/env bash
# Installa e avvia WalletTracker su macOS e Linux (Fase 4, passo 2: docs/45).
# Su Windows c'è lo stesso script in PowerShell: installa.ps1.
#
#   ./installa.sh                        primo avvio, e tutte le volte dopo: prepara ciò che manca e avvia
#   ./installa.sh --aiuto                l'elenco delle opzioni (in inglese: --help; i due nomi di ogni opzione sono
#                                        nella funzione "aiuto", qui sotto)
#
# Si può rilanciare quante volte si vuole: quello che c'è già (il .env, la chiave, i dati) non viene toccato.
#
# Che cosa fa, in ordine:
#   1. controlla che Docker sia avviato;
#   2. se manca il .env, lo crea da .env.example con una password del database generata a caso;
#   3. crea la cartella .data (la chiave di cifratura) come tuo utente;
#   4. se richiesto, cambia la password del database, azzera il PIN, prepara Tailscale o la password dei backup;
#   5. docker compose up -d --build, e aspetta che il backend sia pronto;
#   6. se richiesto, aggiorna all'ultima versione, fa un backup o un ripristino;
#   7. apre l'app nel browser.
#
# Le lingue (docs/lingue-3-installazione.md): lo script parla italiano o inglese. Ogni frase è scritta due volte, una
# accanto all'altra, prima in italiano e poi in inglese: chi ne cambia una vede subito l'altra da cambiare.

# -e: se un comando fallisce, lo script si ferma (invece di andare avanti facendo danni).
# -u: usare una variabile mai assegnata è un errore (di solito è un nome scritto male).
set -eu

# Tutti i percorsi partono dalla cartella dello script, da qualunque cartella lo si lanci.
cd "$(dirname "$0")"

# Il valore di una variabile in un file di righe NOME=valore (l'ultima riga NOME=..., come fa Docker Compose); vuoto se
# manca. tr -d '\r': se il file è stato salvato su Windows, le righe finiscono con un \r da togliere.
valore_in() {
  grep -E "^$2=" "$1" 2>/dev/null | tail -n 1 | cut -d= -f2- | tr -d '\r' || true
}
# Lo stesso, per il .env.
valore_env() { valore_in .env "$1"; }

# --- La lingua dello script ---------------------------------------------------------------------------------
# È WALLETTRACKER_LANGUAGE nel .env (it o en). In ordine:
#   - il .env c'è: quella scritta lì; se la riga manca è un'installazione di prima delle lingue, quindi italiano;
#   - il .env non c'è ancora (la prima installazione): lo script la CHIEDE, una volta sola, prima di ogni altra cosa
#     (chiedi_lingua, più sotto), e da lì in poi parla solo quella. Senza un terminale vero (la CI, o la risposta che
#     arriva da un altro programma) non può chiedere: italiano, come è sempre stato;
#   - --lingua it|en la sceglie senza domanda, o la cambia dopo, e la scrive nel .env.
# La lingua dell'APP è un'altra cosa (Impostazioni -> Lingua): in un'installazione nuova parte da questa.
lingua_valida() { [ "$1" = it ] || [ "$1" = en ]; }
LINGUA=$(valore_env WALLETTRACKER_LANGUAGE)
lingua_valida "$LINGUA" || LINGUA=it

# t ITALIANO INGLESE: la frase nella lingua dello script.
t() { if [ "$LINGUA" = en ]; then printf '%s' "$2"; else printf '%s' "$1"; fi; }
# dici: una riga; passo: il titolo di una fase; errore: il motivo, e lo script si ferma.
dici() { printf '%s\n' "$(t "$1" "$2")"; }
passo() { printf '\n==> %s\n' "$(t "$1" "$2")"; }
errore() {
  printf '\n%s: %s\n' "$(t ERRORE ERROR)" "$(t "$1" "$2")" >&2
  exit 1
}

aiuto() {
  if [ "$LINGUA" = en ]; then
    cat <<'FINE'
Installs and starts WalletTracker on macOS and Linux. On Windows: installa.ps1.

  ./installa.sh                        first start, and every time after: prepares what is missing and starts
  ./installa.sh --ai                   as above, with Ollama too (the local AI)
  ./installa.sh --change-db-password   generates a new database password and puts it where it is needed
  ./installa.sh --reset-pin            PIN and recovery code lost: deletes them, and you choose again from this computer
  ./installa.sh --tailscale            opens the app to your devices with Tailscale (a normal start offers it too)
  ./installa.sh --backup               a backup now (the first time it asks for the backup password)
  ./installa.sh --restore FILE         REPLACES the current data with the data of the backup FILE (asks to confirm)
  ./installa.sh --backup-folder        chooses (or changes) the backup folder: an external disk, Google Drive...
  ./installa.sh --update               moves to the latest published version, with a backup first
  ./installa.sh --language it|en       the language of this script (the app's one is in Settings -> Language)
  ./installa.sh --no-browser           does not open the browser at the end

You can run it as many times as you like: what is already there (the .env, the key, the data) is not touched.
The Italian names of the options work too (./installa.sh --lingua it --aiuto).
FINE
  else
    cat <<'FINE'
Installa e avvia WalletTracker su macOS e Linux. Su Windows: installa.ps1.

  ./installa.sh                        primo avvio, e tutte le volte dopo: prepara ciò che manca e avvia
  ./installa.sh --ia                   come sopra, con anche Ollama (l'IA locale)
  ./installa.sh --cambia-password-db   genera una password nuova per il database e la mette dove serve
  ./installa.sh --reimposta-pin        PIN e codice di recupero persi: li cancella, e dal PC si sceglie di nuovo
  ./installa.sh --tailscale            apre l'app ai tuoi dispositivi con Tailscale (lo propone anche l'avvio normale)
  ./installa.sh --backup               un backup adesso (la prima volta chiede la password dei backup: docs/48)
  ./installa.sh --ripristina FILE      SOSTITUISCE i dati di adesso con quelli del backup FILE (chiede conferma)
  ./installa.sh --cartella-backup      sceglie (o cambia) la cartella dei backup: un disco esterno, Google Drive...
  ./installa.sh --aggiorna             passa all'ultima versione pubblicata, con un backup prima (docs/50, parte I)
  ./installa.sh --lingua it|en         la lingua di questo script (quella dell'app è in Impostazioni -> Lingua)
  ./installa.sh --senza-browser        non apre il browser alla fine (per la CI)

Si può rilanciare quante volte si vuole: quello che c'è già (il .env, la chiave, i dati) non viene toccato.
Valgono anche i nomi inglesi delle opzioni (./installa.sh --language en --help).
FINE
  fi
}

CON_IA=false
CAMBIA_PASSWORD=false
REIMPOSTA_PIN=false
CON_TAILSCALE=false
FARE_BACKUP=false
FILE_RIPRISTINO=""
AGGIORNA=false
CARTELLA_BACKUP_DA_SCEGLIERE=false
APRI_BROWSER=true
LINGUA_SCELTA=""
MOSTRA_AIUTO=false
# Un'opzione alla volta: "shift" toglie quella appena letta. --ripristina e --lingua sono le uniche con un valore, che
# si prende con un "shift" in più. Ogni opzione ha due nomi, quello italiano e quello inglese: valgono tutti e due,
# in qualsiasi lingua (i file da doppio clic e chi ha già l'abitudine usano quelli italiani).
while [ $# -gt 0 ]; do
  case "$1" in
    --ia | --ai) CON_IA=true ;;
    --cambia-password-db | --change-db-password) CAMBIA_PASSWORD=true ;;
    --reimposta-pin | --reset-pin) REIMPOSTA_PIN=true ;;
    --tailscale) CON_TAILSCALE=true ;;
    --backup) FARE_BACKUP=true ;;
    --ripristina | --restore)
      [ $# -ge 2 ] ||
        errore "--ripristina vuole il file del backup, per esempio:  ./installa.sh --ripristina backup/wallettracker-manuale-20261031-101500.backup" \
          "--restore needs the backup file, for example:  ./installa.sh --restore backup/wallettracker-manuale-20261031-101500.backup"
      FILE_RIPRISTINO=$2
      shift
      ;;
    --aggiorna | --update) AGGIORNA=true ;;
    --cartella-backup | --backup-folder) CARTELLA_BACKUP_DA_SCEGLIERE=true ;;
    --senza-browser | --no-browser) APRI_BROWSER=false ;;
    --lingua | --language)
      if [ $# -lt 2 ] || ! lingua_valida "$2"; then
        errore "--lingua vuole it (italiano) oppure en (inglese), per esempio:  ./installa.sh --lingua en" \
          "--language needs it (Italian) or en (English), for example:  ./installa.sh --language it"
      fi
      LINGUA_SCELTA=$2
      LINGUA=$2
      shift
      ;;
    -h | --aiuto) MOSTRA_AIUTO=true ;;
    --help)
      MOSTRA_AIUTO=true
      # Prima dell'installazione non c'è ancora una lingua: chi scrive --help, in inglese, legge l'aiuto in inglese.
      [ -f .env ] || [ -n "$LINGUA_SCELTA" ] || LINGUA=en
      ;;
    *)
      errore "Opzione sconosciuta: $1 (le opzioni sono in ./installa.sh --aiuto)" \
        "Unknown option: $1 (the options are in ./installa.sh --help)"
      ;;
  esac
  shift
done
if [ "$MOSTRA_AIUTO" = true ]; then
  aiuto
  exit 0
fi

# La domanda sulla lingua: solo alla prima installazione (il .env non c'è ancora), solo se non è già stata scelta con
# --lingua, e solo da un terminale vero. È l'unico punto in cui lo script scrive nelle due lingue insieme: non sa
# ancora quale capisci. Invio da solo sceglie quella proposta, che è quella del sistema operativo (LANG: it_IT...).
chiedi_lingua() {
  local proposta=2 risposta
  case "${LC_ALL:-${LC_MESSAGES:-${LANG:-}}}" in it*) proposta=1 ;; esac
  echo
  echo "Lingua / Language"
  echo "  1) Italiano"
  echo "  2) English"
  while true; do
    read -r -p "Scrivi 1 o 2 e premi Invio / Type 1 or 2 and press Enter [$proposta]: " risposta || risposta=""
    case "$(printf '%s' "${risposta:-$proposta}" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]')" in
      1 | i | it | italiano) LINGUA=it; return ;;
      2 | e | en | english | inglese) LINGUA=en; return ;;
    esac
  done
}
if [ ! -f .env ] && [ -z "$LINGUA_SCELTA" ] && [ -t 0 ]; then
  chiedi_lingua
  LINGUA_SCELTA=$LINGUA
fi

# Una password di 32 lettere e cifre, dal generatore casuale del sistema operativo (/dev/urandom). Solo lettere e
# cifre: niente caratteri che nel .env, in un URL o in SQL vanno protetti con le virgolette. 32 caratteri da 62
# possibili sono circa 190 bit: impossibile da indovinare.
# LC_ALL=C: tr lavora sui byte, senza farsi confondere dalla lingua del sistema (su macOS servirebbe).
genera_password() {
  LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 32
}

# Scrive NOME=valore nel .env: sostituisce la riga se c'è, la aggiunge in fondo se manca. Scrive prima un file
# temporaneo e poi lo mette al posto del .env: se qualcosa si interrompe a metà, il .env vecchio resta intero.
scrivi_env() {
  awk -v nome="$1" -v valore="$2" '
    BEGIN { fatto = 0 }
    index($0, nome "=") == 1 { print nome "=" valore; fatto = 1; next }
    { print }
    END { if (!fatto) print nome "=" valore }
  ' .env >.env.nuovo
  chmod 600 .env.nuovo
  mv .env.nuovo .env
}

# Aspetta che il controllo di salute di un servizio (es. backend, il container wallettracker-backend) dica "healthy" (al massimo $2 secondi).
aspetta_salute() {
  local servizio="$1" massimo="$2" container="wallettracker-$1" stato="" secondi=0
  while [ "$secondi" -lt "$massimo" ]; do
    stato=$(docker inspect --format '{{.State.Health.Status}}' "$container" 2>/dev/null || true)
    [ "$stato" = "healthy" ] && return 0
    sleep 3
    secondi=$((secondi + 3))
  done
  errore "$servizio non è pronto dopo $massimo secondi (stato: ${stato:-sconosciuto}). Guarda i log con:  docker compose logs $servizio" \
    "$servizio is not ready after $massimo seconds (state: ${stato:-unknown}). Look at the logs with:  docker compose logs $servizio"
}

# --- 0. Da dove arrivano le immagini (docs/50, parte C) ----------------------------------------------------
# Due casi, e lo script li riconosce da solo:
#   - una VERSIONE SCARICATA (lo ZIP di una release di GitHub): c'è il file VERSION (es. 1.0.0) e non c'è il codice.
#     Le immagini sono già pronte su GitHub Container Registry: si scaricano;
#   - il CODICE SORGENTE (il progetto clonato con Git, per chi sviluppa): c'è backend/pom.xml. Le immagini si
#     costruiscono dal codice (docker-compose.build.yml), con la versione "sviluppo".
# WALLETTRACKER_VERSION va esportata: docker-compose.yml la usa nel nome delle immagini (…:1.0.0, …:sviluppo).
if [ -f backend/pom.xml ]; then
  DAL_CODICE=true
  WALLETTRACKER_VERSION=sviluppo
else
  DAL_CODICE=false
  WALLETTRACKER_VERSION=$(tr -d ' \r\n' <VERSION 2>/dev/null || true)
  [ -n "$WALLETTRACKER_VERSION" ] ||
    errore "Manca il file VERSION: scarica WalletTracker dalla pagina delle versioni su GitHub (docs/50) e lancia lo script dalla sua cartella." \
      "The VERSION file is missing: download WalletTracker from the releases page on GitHub and run the script from its folder."
fi
export WALLETTRACKER_VERSION

if [ "$AGGIORNA" = true ]; then
  # Dal codice si aggiorna con Git, non con le versioni pubblicate: lo script non tocca il tuo lavoro.
  if [ "$DAL_CODICE" = true ]; then
    dici "Questa è la cartella del CODICE SORGENTE (c'è backend/pom.xml): --aggiorna serve alle versioni scaricate." \
      "This is the SOURCE CODE folder (there is backend/pom.xml): --update is for the downloaded versions."
    dici "Per avere le novità dal codice:  git switch main   poi   git pull   e rilancia  ./installa.sh" \
      "To get what is new from the code:  git switch main   then   git pull   and run  ./installa.sh  again"
    exit 0
  fi
  if [ "$FARE_BACKUP" = true ] || [ -n "$FILE_RIPRISTINO" ] || [ "$CAMBIA_PASSWORD" = true ] ||
    [ "$REIMPOSTA_PIN" = true ] || [ "$CON_TAILSCALE" = true ]; then
    errore "--aggiorna va lanciato da solo (al massimo con --ia): le altre operazioni falle prima o dopo." \
      "--update must be run on its own (at most with --ai): do the other operations before or after."
  fi
fi

# --- 1. Docker ---------------------------------------------------------------------------------------------
passo "Controllo Docker" "Checking Docker"
command -v docker >/dev/null 2>&1 ||
  errore "Docker non è installato: installa Docker Desktop (docs/45, parte B)." \
    "Docker is not installed: install Docker Desktop (the guide, chapter 2)."
# Docker spento (docs/50, parte O): sul Mac lo accendo io e aspetto che risponda; su Linux Docker di solito è un
# servizio del sistema, e accenderlo vuole la password di amministratore: lo spiego e basta.
if ! docker info >/dev/null 2>&1; then
  if [ "$(uname -s)" = "Darwin" ] && open -a Docker >/dev/null 2>&1; then
    dici "Docker Desktop era spento: lo sto accendendo (al massimo 3 minuti)..." \
      "Docker Desktop was off: I am starting it (3 minutes at most)..."
    secondi=0
    until docker info >/dev/null 2>&1; do
      [ "$secondi" -ge 180 ] &&
        errore "Docker Desktop non risponde dopo 3 minuti: aprilo tu, aspetta che dica \"Engine running\" e riprova." \
          "Docker Desktop does not answer after 3 minutes: open it yourself, wait until it says \"Engine running\" and try again."
      sleep 3
      secondi=$((secondi + 3))
    done
  elif [ "$(uname -s)" = "Darwin" ]; then
    errore "Docker non risponde, e non trovo Docker Desktop: installalo (docs/45, parte B) e riprova." \
      "Docker does not answer, and I cannot find Docker Desktop: install it (the guide, chapter 2) and try again."
  else
    errore "Docker non risponde: avvialo (di solito  sudo systemctl start docker , oppure apri Docker Desktop) e riprova." \
      "Docker does not answer: start it (usually  sudo systemctl start docker , or open Docker Desktop) and try again."
  fi
fi
docker compose version >/dev/null 2>&1 ||
  errore "Manca Docker Compose v2 (il comando \"docker compose\"): aggiorna Docker Desktop." \
    "Docker Compose v2 is missing (the \"docker compose\" command): update Docker Desktop."
dici "Docker è avviato." "Docker is running."

# --- 2. Il file .env ---------------------------------------------------------------------------------------
passo "Configurazione (.env)" "Configuration (.env)"
ENV_ESISTEVA=true
if [ ! -f .env ]; then
  ENV_ESISTEVA=false
  [ -f .env.example ] ||
    errore "Manca .env.example: lo script va lanciato dalla cartella del progetto scaricato." \
      ".env.example is missing: the script must be run from the folder of the downloaded project."
  # Il .env manca, ma il database di un'installazione precedente c'è ancora (il volume resta anche se si cancella la
  # cartella del progetto). Ha la SUA password, scritta nel vecchio .env: con una nuova il backend non entrerebbe.
  if docker volume inspect wallettracker_db-data >/dev/null 2>&1; then
    errore "Manca il file .env, ma c'è già il database di un'installazione precedente, con la sua password. Rimetti qui il vecchio .env (dal backup) e rilancia lo script. Se invece vuoi ripartire da zero, CANCELLANDO tutti i dati di prima, i comandi sono in docs/45, parte M." \
      "The .env file is missing, but the database of a previous installation is already there, with its own password. Put the old .env back here (from your copy) and run the script again. If you want to start from scratch instead, DELETING all the previous data, the commands are in docs/45, part M."
  fi
  cp .env.example .env
  # 600 = leggibile e scrivibile solo dal tuo utente: dentro c'è la password del database.
  chmod 600 .env
  scrivi_env POSTGRES_PASSWORD "$(genera_password)"
  dici "Creato il file .env, con una password del database generata a caso." \
    "Created the .env file, with a randomly generated database password."
else
  dici "Il file .env c'è già: lo uso così com'è." "The .env file is already there: I use it as it is."
  password_attuale=$(valore_env POSTGRES_PASSWORD)
  if [ -z "$password_attuale" ]; then
    # Un .env copiato a mano da .env.example, con la password vuota: la generiamo. Il database non può esistere
    # già con una password vuota, perché senza password Compose non lo avrebbe mai avviato.
    scrivi_env POSTGRES_PASSWORD "$(genera_password)"
    dici "Mancava la password del database: ne ho generata una a caso." \
      "The database password was missing: I generated a random one."
  elif [ "$password_attuale" = "cambia-questa-password" ] || [ "${#password_attuale}" -lt 16 ]; then
    if [ "$CAMBIA_PASSWORD" = false ]; then
      dici "ATTENZIONE: la password del database è quella d'esempio, o è più corta di 16 caratteri." \
        "WARNING: the database password is the example one, or is shorter than 16 characters."
      dici "            Per sostituirla con una generata a caso:  ./installa.sh --cambia-password-db" \
        "         To replace it with a randomly generated one:  ./installa.sh --change-db-password"
    fi
  fi
fi

# La lingua scelta (con la domanda o con --lingua) si scrive nel .env, ora che c'è di sicuro: da qui la leggono i
# prossimi avvii, il container dei backup e, in un'installazione nuova, il backend (è la lingua in cui si apre l'app).
# L'app già in uso non cambia da qui: lo si dice a chi cambia lingua dopo, con --lingua.
if [ -n "$LINGUA_SCELTA" ] && [ "$(valore_env WALLETTRACKER_LANGUAGE)" != "$LINGUA_SCELTA" ]; then
  scrivi_env WALLETTRACKER_LANGUAGE "$LINGUA_SCELTA"
  if [ "$ENV_ESISTEVA" = true ]; then
    dici "Da adesso questo script parla italiano (WALLETTRACKER_LANGUAGE nel .env). La lingua dell'app si cambia dall'app: Impostazioni -> Lingua." \
      "From now on this script speaks English (WALLETTRACKER_LANGUAGE in the .env). The language of the app is changed from the app: Settings -> Language."
  fi
fi

# --- 2b. La cartella dei backup (una volta sola, o con --cartella-backup: docs/48, parte F) -----------------
# Dove vanno i backup: di serie la cartella "backup" qui accanto. Meglio un'altra: un disco esterno, o una cartella che
# Google Drive / OneDrive / Dropbox tengono sul disco e copiano nel cloud (i backup sono cifrati: lì sono illeggibili).
# La si sceglie qui, senza aprire il .env: lo script la scrive come BACKUP_DIR, e all'avvio (parte 5) Docker ricrea i
# container che la usano. Dall'app no, apposta: cambiarla vuol dire comandare Docker (docs/17, riga 47).
chiedi_cartella_backup() {
  local attuale risposta
  attuale=$(valore_env BACKUP_DIR)
  dici "Dove salvo i backup? Meglio fuori da questo disco: un disco esterno, o la cartella di Google Drive, OneDrive o" \
    "Where do I save the backups? Better outside this disk: an external disk, or the Google Drive, OneDrive or"
  dici "Dropbox sul computer (con Google Drive per desktop: \"Esegui il mirroring dei file\"). I backup sono cifrati." \
    "Dropbox folder on the computer (with Google Drive for desktop: \"Mirror files\"). The backups are encrypted."
  dici "Adesso: ${attuale:-la cartella \"backup\" qui accanto}. Potrai cambiarla quando vuoi con --cartella-backup." \
    "Now: ${attuale:-the \"backup\" folder next to this script}. You can change it whenever you like with --backup-folder."
  read -r -p "$(t "Scrivi (o incolla) il percorso di una cartella, oppure premi Invio per lasciarla com'è: " \
    "Type (or paste) the path of a folder, or press Enter to leave it as it is: ")" risposta || risposta=""
  # Gli spazi all'inizio e alla fine, e le virgolette che il terminale aggiunge incollando un percorso con gli spazi.
  risposta=$(printf '%s' "$risposta" | sed -e 's/^[[:space:]"'"'"']*//' -e 's/[[:space:]"'"'"']*$//')
  if [ -z "$risposta" ]; then
    # Scritta anche quella di serie: così la domanda non torna a ogni avvio.
    [ -n "$attuale" ] || scrivi_env BACKUP_DIR ./backup
    dici "La cartella dei backup resta ${attuale:-backup, qui accanto}." \
      "The backup folder stays ${attuale:-backup, next to this script}."
    return
  fi
  # ~ all'inizio vuol dire la tua cartella personale; nel .env le barre sono sempre "/" (anche i percorsi di Windows).
  case "$risposta" in "~"*) risposta="$HOME${risposta#\~}" ;; esac
  risposta=$(printf '%s' "$risposta" | tr '\\' '/')
  case "$risposta" in
    *[\$\#\`]*) errore "Il percorso non può contenere \$, # o \`: scegli un'altra cartella." \
      "The path cannot contain \$, # or \`: choose another folder." ;;
  esac
  mkdir -p "$risposta" 2>/dev/null ||
    errore "Non riesco a creare la cartella $risposta: controlla il percorso, o che il disco sia collegato." \
      "I cannot create the folder $risposta: check the path, or that the disk is connected."
  # Un percorso relativo (es. ../backup) diventa completo: Compose lo leggerebbe a partire da questa cartella.
  risposta=$(cd "$risposta" && pwd)
  [ -w "$risposta" ] || [ "$(id -u)" = 0 ] || [ "$(uname -s)" = Linux ] ||
    errore "Non posso scrivere nella cartella $risposta: scegline un'altra." \
      "I cannot write in the folder $risposta: choose another one."
  scrivi_env BACKUP_DIR "$risposta"
  dici "I backup andranno in $risposta (BACKUP_DIR nel .env). Quelli vecchi restano dove sono: spostali tu, se vuoi." \
    "The backups will go to $risposta (BACKUP_DIR in the .env). The old ones stay where they are: move them yourself, if you like."
}

if [ "$CARTELLA_BACKUP_DA_SCEGLIERE" = true ]; then
  passo "La cartella dei backup" "The backup folder"
  chiedi_cartella_backup
elif [ -z "$(valore_env BACKUP_DIR)" ] && [ -z "$FILE_RIPRISTINO" ] && [ -t 0 ]; then
  # Nel .env non c'è ancora BACKUP_DIR: la prima installazione, o chi viene da una versione di prima. Si chiede una
  # volta, a qualunque avvio (anche il doppio clic su "Avvia"), e solo da un terminale vero: nella CI, o con la
  # risposta che arriva da un altro programma, no.
  passo "La cartella dei backup" "The backup folder"
  chiedi_cartella_backup
fi

# --- 3. Le cartelle ----------------------------------------------------------------------------------------
# Il backend e il backup, nei container, sono l'utente con id 1000 (backend/Dockerfile, docker/backup/Dockerfile):
# in .data c'è la chiave di cifratura, nella cartella dei backup vanno i backup. Su macOS Docker Desktop traduce i
# permessi da solo; su Linux conta il numero del proprietario.
cartella_backup=$(valore_env BACKUP_DIR)
cartella_backup=${cartella_backup:-./backup}
mkdir -p .data secrets "$cartella_backup"

# La cartella $1 deve appartenere all'utente 1000 (solo su Linux).
cartella_per_i_container() {
  [ "$(uname -s)" = "Linux" ] || return 0
  local proprietario
  proprietario=$(stat -c '%u' "$1")
  [ "$proprietario" = "1000" ] && return 0
  if [ "$(id -u)" = "0" ]; then
    # Lanciato come root (o con sudo): la cartella è di root, e l'utente 1000 non potrebbe scriverci.
    chown 1000:1000 "$1"
    dici "La cartella $1 ora appartiene all'utente 1000, quello dei container." \
      "The folder $1 now belongs to user 1000, the one of the containers."
  else
    errore "La cartella $1 è dell'utente $proprietario, ma nei container il programma è l'utente 1000 e non potrebbe scriverci. Sistemala con:  sudo chown 1000:1000 $1   e rilancia lo script (docs/45, parte F)." \
      "The folder $1 belongs to user $proprietario, but in the containers the program is user 1000 and could not write there. Fix it with:  sudo chown 1000:1000 $1   and run the script again (docs/45, part F)."
  fi
}
cartella_per_i_container .data
cartella_per_i_container "$cartella_backup"

# La cartella dei backup su un disco di rete (NFS, SMB) o su un altro disco montato (docs/48, parte F4). Docker collega
# la cartella ai container quando li crea: se all'accensione del server Docker parte PRIMA che il disco sia montato,
# i container vedono la cartella vuota che sta "sotto", sul disco del server, e i backup finiscono lì. Il rimedio è
# dire a Docker di aspettare il disco (RequiresMountsFor). Solo su Linux con Docker Engine (il servizio "docker"):
# Docker Desktop, su Windows, Mac e Linux, parte quando entri, con i dischi già collegati.
disco_della_cartella_backup() {
  [ "$(uname -s)" = Linux ] || return 0
  command -v findmnt >/dev/null 2>&1 && command -v systemctl >/dev/null 2>&1 || return 0
  systemctl cat docker >/dev/null 2>&1 || return 0
  local cartella monta tipo voce attesi
  cartella=$(cd "$1" && pwd)

  # 1. Un disco di rete del file /etc/fstab che dovrebbe contenere la cartella, ma adesso non è montato: i backup
  #    andrebbero sul disco del server. Meglio fermarsi subito.
  while IFS= read -r voce; do
    [ -n "$voce" ] || continue
    case "$cartella/" in
      "$voce"/*)
        mountpoint -q "$voce" ||
          errore "La cartella dei backup ($cartella) è sul disco di rete $voce, che adesso non è collegato: i backup finirebbero sul disco di questo computer. Collegalo (per esempio  sudo mount $voce ) e rilancia lo script (docs/48, parte F4)." \
            "The backup folder ($cartella) is on the network disk $voce, which is not connected now: the backups would end up on this computer's disk. Connect it (for example  sudo mount $voce ) and run the script again."
        ;;
    esac
  done < <(findmnt -s -n -o TARGET -t nfs,nfs4,cifs,smb3,smbfs 2>/dev/null)

  # 2. Il disco su cui è adesso. Sul disco del sistema ("/") non serve niente.
  monta=$(findmnt -n -o TARGET -T "$cartella" 2>/dev/null | head -n 1)
  tipo=$(findmnt -n -o FSTYPE -T "$cartella" 2>/dev/null | head -n 1)
  [ -n "$monta" ] && [ "$monta" != / ] || return 0
  case "$monta" in
    /media/* | /run/media/*)
      # Un disco USB montato dal desktop quando entri: Docker non può aspettarlo. Va montato da /etc/fstab.
      dici "ATTENZIONE: la cartella dei backup è sul disco $monta, che il desktop collega solo quando entri. All'accensione Docker parte prima, e i backup finirebbero sul disco di questo computer: monta il disco da /etc/fstab (docs/48, parte F4)." \
        "WARNING: the backup folder is on the disk $monta, which the desktop connects only when you sign in. At start-up Docker starts first, and the backups would end up on this computer's disk: mount the disk from /etc/fstab."
      return 0
      ;;
  esac
  case "$tipo" in
    nfs | nfs4 | cifs | smb3 | smbfs | autofs | fuse.sshfs | glusterfs | ceph | davfs | 9p) ;;
    *) return 0 ;; # un altro disco locale: lo monta Linux prima di Docker
  esac

  # 3. Docker aspetta già quel disco?
  attesi=" $(systemctl show docker -p RequiresMountsFor --value 2>/dev/null) "
  case "$attesi" in *" $monta "*) return 0 ;; esac
  dici "La cartella dei backup è sul disco di rete $monta. All'accensione del server Docker potrebbe partire prima che il disco" \
    "The backup folder is on the network disk $monta. When the server is turned on Docker could start before the disk is"
  dici "sia collegato, e allora i backup finirebbero sul disco di questo computer. Si sistema dicendo a Docker di aspettarlo." \
    "connected, and then the backups would end up on this computer's disk. It is fixed by telling Docker to wait for it."
  local file=/etc/systemd/system/docker.service.d/wallettracker-backup.conf risposta=n
  if [ -t 0 ]; then
    read -r -p "$(t "Lo sistemo io? Serve la password di sudo. [S/n] " "Shall I fix it? The sudo password is needed. [Y/n] ")" risposta || risposta=n
    risposta=${risposta:-s}
  fi
  case "$risposta" in
    [sSyY]*)
      if sudo mkdir -p "$(dirname "$file")" &&
        printf '[Unit]\nRequiresMountsFor=%s\nAfter=remote-fs.target\n' "$monta" | sudo tee "$file" >/dev/null &&
        sudo systemctl daemon-reload; then
        dici "Fatto: da ora Docker parte solo dopo che $monta è collegato ($file)." \
          "Done: from now on Docker starts only after $monta is connected ($file)."
        return 0
      fi
      ;;
  esac
  dici "Per farlo a mano:" "To do it by hand:"
  echo "  sudo mkdir -p $(dirname "$file")"
  echo "  printf '[Unit]\\nRequiresMountsFor=$monta\\nAfter=remote-fs.target\\n' | sudo tee $file"
  echo "  sudo systemctl daemon-reload"
}
disco_della_cartella_backup "$cartella_backup"

# --- 4. Cambiare la password del database (solo con --cambia-password-db) --------------------------------
if [ "$CAMBIA_PASSWORD" = true ]; then
  passo "Cambio della password del database" "Changing the database password"
  utente=$(valore_env POSTGRES_USER)
  database=$(valore_env POSTGRES_DB)
  [ -n "$utente" ] && [ -n "$database" ] ||
    errore "Nel .env mancano POSTGRES_USER o POSTGRES_DB." "POSTGRES_USER or POSTGRES_DB is missing in the .env."
  # La password vive in DUE posti (docs/44, parte E2): dentro il database (la "serratura") e nel .env (la
  # "chiave" che Compose dà al backend). Cambiare solo il .env non basta: il database, già creato, terrebbe la
  # vecchia. Quindi: prima la si cambia nel database, poi nel .env. Se il primo passo fallisce, il .env resta
  # com'era e tutto continua a funzionare.
  docker compose up -d db >/dev/null
  aspetta_salute db 60
  nuova=$(genera_password)
  # psql dentro il container del database. Lì si entra senza password: i collegamenti "locali" (dall'interno del
  # container) sono fidati, solo quelli dalla rete chiedono la password.
  # La password è fatta solo di lettere e cifre, quindi tra apici in SQL è sicura.
  docker compose exec -T db psql -q -v ON_ERROR_STOP=1 -U "$utente" -d "$database" \
    -c "ALTER USER \"$utente\" PASSWORD '$nuova'" ||
    errore "Il database non ha accettato la password nuova: niente è cambiato." \
      "The database did not accept the new password: nothing has changed."
  scrivi_env POSTGRES_PASSWORD "$nuova"
  dici "Password cambiata nel database e salvata nel .env. Il backend la riceve al riavvio, qui sotto." \
    "Password changed in the database and saved in the .env. The backend receives it at the restart, below."
fi

# --- 4b. Azzerare il PIN (solo con --reimposta-pin) -------------------------------------------------------
# Il PIN dimenticato, e perso anche il codice di recupero: il PIN non si legge (nel database c'è solo il suo hash,
# docs/46), si cancella. Alla prossima apertura dal PC l'app chiede di nuovo: con un PIN o senza. Si fa solo da qui, dal PC: chi non ha il PC non può farlo.
if [ "$REIMPOSTA_PIN" = true ]; then
  passo "Azzero il PIN" "Resetting the PIN"
  utente=$(valore_env POSTGRES_USER)
  database=$(valore_env POSTGRES_DB)
  docker compose up -d db >/dev/null
  aspetta_salute db 60
  docker compose exec -T db psql -q -v ON_ERROR_STOP=1 -U "$utente" -d "$database" -c "DELETE FROM app_pin" ||
    errore "Non sono riuscito ad azzerare il PIN (l'app è già stata avviata almeno una volta?)." \
      "I could not reset the PIN (has the app been started at least once?)."
  dici "PIN azzerato. Apri l'app da qui, dal server (http://localhost:8000): sceglierai di nuovo, con un PIN nuovo o senza." \
    "PIN reset. Open the app from here, from the server (http://localhost:8000): you will choose again, with a new PIN or without."
fi

# --- 4c. Tailscale (con --tailscale, o se l'utente dice "sì" alla domanda) -------------------------------------
# Tailscale si installa e si collega a mano, sul PC e sul telefono (docs/47, parti C e D): a un avvio normale lo
# script lo propone e guida passo passo (chiedi_tailscale, più sotto). Poi fa le tre cose che restano, sempre uguali:
#   - chiede a Tailscale di ricevere i tuoi dispositivi in https e di passarli alla porta "remota" di nginx
#     (tailscale serve, docs/47 parte E): la porta del PC (8000) a Tailscale non la diamo mai;
#   - aggiunge il nome del PC nella rete Tailscale ai nomi consentiti dal backend (WALLETTRACKER_ALLOWED_HOSTS);
#   - aggiunge l'indirizzo di ritorno di Enable Banking per quel nome (docs/47, parte I).
# Si può rilanciare: se è già tutto pronto, non cambia niente.

# Mette il nome Tailscale di QUESTO PC in una variabile del .env fatta di valori separati da virgole, e toglie gli
# altri nomi *.ts.net. Quelli vecchi (un PC sostituito, un dispositivo rinominato) non rispondono più, ma restando
# prima nell'elenco verrebbero scelti come indirizzo di ritorno di Enable Banking, e il collegamento finirebbe in una
# pagina di errore. Gli altri valori (localhost, https://localhost:8443/callback...) restano com'erano.
# Dopo: TS_AGGIUNTA=true se il nome è stato aggiunto; TS_TOLTE i valori tolti, uno per riga.
metti_ts_in_elenco() {
  local nome="$1" nuovo="$2" predefinito="$3" attuale voce restano="" c_e=false
  TS_AGGIUNTA=false
  TS_TOLTE=""
  attuale=$(valore_env "$nome")
  [ -z "$attuale" ] && attuale="$predefinito"
  local vecchio_ifs="$IFS"
  IFS=','
  for voce in $attuale; do
    voce=$(printf '%s' "$voce" | sed 's/^[[:space:]]*//; s/[[:space:]]*$//')
    [ -z "$voce" ] && continue
    if [ "$voce" = "$nuovo" ]; then
      c_e=true
    elif printf '%s' "$voce" | grep -Eq '\.ts\.net(:[0-9]+)?(/|$)'; then
      # Un nome Tailscale, da solo (nomi consentiti) o dentro un indirizzo (https://nome.ts.net/callback).
      TS_TOLTE="${TS_TOLTE:+$TS_TOLTE
}$voce"
      continue
    fi
    restano="${restano:+$restano,}$voce"
  done
  IFS="$vecchio_ifs"
  if [ "$c_e" = false ]; then
    TS_AGGIUNTA=true
    restano="${restano:+$restano,}$nuovo"
  fi
  if [ "$TS_AGGIUNTA" = true ] || [ -n "$TS_TOLTE" ]; then
    scrivi_env "$nome" "$restano"
  fi
}

# Il passo Tailscale. Con --tailscale un problema ferma lo script, come per le altre opzioni. Quando invece l'utente ha
# detto "sì" alla domanda qui sotto (guidato), un problema non deve impedire di avviare l'app: lo spiego, dico come
# riprovare, e lo script va avanti. attiva_tailscale finisce con 0 se Tailscale è pronto.
problema_ts() {
  [ "$1" = true ] || errore "$2" "$3"
  printf '\n'
  dici "Non ho potuto attivare Tailscale:" "I could not turn on Tailscale:"
  dici "$2" "$3"
  dici "L'app parte lo stesso. Quando hai sistemato, fai doppio clic su \"Attiva Tailscale\" (o:  ./installa.sh --tailscale)." \
    "The app starts anyway. When it is fixed, double-click \"Enable Tailscale\" (or:  ./installa.sh --tailscale)."
}

# Dove sta il comando tailscale: di solito è nel PATH; su macOS, con l'app dell'App Store, è dentro l'app.
trova_tailscale() {
  if command -v tailscale >/dev/null 2>&1; then
    echo tailscale
  elif [ -x /Applications/Tailscale.app/Contents/MacOS/Tailscale ]; then
    echo /Applications/Tailscale.app/Contents/MacOS/Tailscale
  fi
}

# Collegato? tailscale status --json: "BackendState" vale "Running" quando è collegato.
tailscale_collegato() {
  "$1" status --json 2>/dev/null | grep -q '"BackendState": *"Running"'
}

nome_ts=""
attiva_tailscale() {
  local guidato="$1" tailscale_cmd stato_ts porta_remota ritorno_di_serie
  passo "Tailscale" "Tailscale"
  tailscale_cmd=$(trova_tailscale)
  [ -n "$tailscale_cmd" ] || {
    problema_ts "$guidato" "Non trovo Tailscale: installalo e accedi con il tuo account (docs/47, parte C)." \
      "I cannot find Tailscale: install it and sign in with your account (the guide, chapter 6)."
    return 1
  }

  # Il nome del PC nella rete è "DNSName", dentro "Self" (questo PC), con un punto finale da togliere.
  stato_ts=$("$tailscale_cmd" status --json 2>/dev/null) || {
    problema_ts "$guidato" "Tailscale non risponde: aprilo e accedi con il tuo account (docs/47, parte C)." \
      "Tailscale does not answer: open it and sign in with your account (the guide, chapter 6)."
    return 1
  }
  echo "$stato_ts" | grep -q '"BackendState": *"Running"' || {
    problema_ts "$guidato" "Tailscale è installato ma non collegato: aprilo e accedi con il tuo account." \
      "Tailscale is installed but not connected: open it and sign in with your account."
    return 1
  }
  nome_ts=$(echo "$stato_ts" | awk '/"Self":/ { dentro = 1 } dentro && /"DNSName":/ { sub(/.*"DNSName": *"/, ""); sub(/\.?".*/, ""); print; exit }')
  case "$nome_ts" in
    *.ts.net) ;;
    *)
      problema_ts "$guidato" "Non trovo il nome di questo PC nella rete Tailscale: accendi MagicDNS nella console di Tailscale (docs/47, parte E1)." \
        "I cannot find the name of this PC in the Tailscale network: turn on MagicDNS in the Tailscale console (the guide, chapter 6)."
      return 1
      ;;
  esac
  dici "Il nome di questo server nella rete Tailscale è: $nome_ts" \
    "The name of this server in the Tailscale network is: $nome_ts"

  # Funnel pubblica su Internet: per WalletTracker mai (docs/47, parte F5).
  if "$tailscale_cmd" serve status --json 2>/dev/null | tr -d ' \n' | grep -q '"AllowFunnel":{[^}]*:true'; then
    problema_ts "$guidato" "Tailscale Funnel è acceso e renderebbe l'app raggiungibile da Internet. Spegnilo con:  $tailscale_cmd funnel --https=443 off" \
      "Tailscale Funnel is on and would make the app reachable from the Internet. Turn it off with:  $tailscale_cmd funnel --https=443 off"
    return 1
  fi

  # La porta "remota" di nginx sul PC (docker-compose.yml): 8001, se non l'hai cambiata nel .env.
  porta_remota=$(valore_env REMOTE_PORT)
  porta_remota=${porta_remota:-8001}
  dici "Chiedo a Tailscale di ricevere i tuoi dispositivi su https://$nome_ts e di passarli a 127.0.0.1:$porta_remota." \
    "I ask Tailscale to receive your devices on https://$nome_ts and to pass them to 127.0.0.1:$porta_remota."
  dici "(Se è la prima volta, Tailscale può chiederti di attivare HTTPS per la tua rete: apri il link che scrive," \
    "(If it is the first time, Tailscale may ask you to enable HTTPS for your network: open the link it prints,"
  dici " conferma, e lo script prosegue da solo.)" " confirm, and the script goes on by itself.)"
  # --bg: resta acceso da solo, anche dopo un riavvio del PC. --https=443: la porta normale di https, così
  # l'indirizzo non ha bisogno di ":numero".
  "$tailscale_cmd" serve --bg --https=443 "http://127.0.0.1:$porta_remota" || {
    problema_ts "$guidato" "tailscale serve non è riuscito (messaggio qui sopra). Su Linux può servire il permesso:  sudo tailscale set --operator=\$USER   (docs/47, parte P)." \
      "tailscale serve failed (message above). On Linux the permission may be needed:  sudo tailscale set --operator=\$USER   (the guide, chapter 6)."
    return 1
  }

  metti_ts_in_elenco WALLETTRACKER_ALLOWED_HOSTS "$nome_ts" "localhost,127.0.0.1"
  if [ "$TS_AGGIUNTA" = true ]; then
    dici "Aggiunto $nome_ts ai nomi consentiti dal backend (WALLETTRACKER_ALLOWED_HOSTS nel .env)." \
      "Added $nome_ts to the names allowed by the backend (WALLETTRACKER_ALLOWED_HOSTS in the .env)."
  fi
  printf '%s\n' "$TS_TOLTE" | while IFS= read -r vecchio; do
    [ -z "$vecchio" ] || dici "Tolto $vecchio dai nomi consentiti: è un nome Tailscale che non è questo PC." \
      "Removed $vecchio from the allowed names: it is a Tailscale name that is not this PC."
  done
  # Il valore di serie, se nel .env non ce n'è ancora uno: dal codice (sviluppo) quello di ng serve, che serve a
  # npm start; da una versione scaricata nessuno, perché lì l'unico https che risponde è Tailscale (docs/47, parte Q).
  ritorno_di_serie=""
  [ "$DAL_CODICE" = true ] && ritorno_di_serie="https://localhost:8443/callback"
  metti_ts_in_elenco ENABLE_BANKING_REDIRECT_URL "https://$nome_ts/callback" "$ritorno_di_serie"
  if [ "$TS_AGGIUNTA" = true ]; then
    dici "Aggiunto https://$nome_ts/callback agli indirizzi di ritorno di Enable Banking (nel .env)." \
      "Added https://$nome_ts/callback to the Enable Banking redirect URLs (in the .env)."
  fi
  printf '%s\n' "$TS_TOLTE" | while IFS= read -r vecchio; do
    [ -z "$vecchio" ] || dici "Tolto $vecchio dagli indirizzi di ritorno: puoi toglierlo anche da Enable Banking." \
      "Removed $vecchio from the redirect URLs: you can remove it from Enable Banking too."
  done
  scrivi_env WALLETTRACKER_TAILSCALE si
  return 0
}

# La domanda guidata (docs/47): chi avvia l'app con il doppio clic non deve sapere che esiste --tailscale. Si chiede
# solo da un terminale vero, solo a un avvio "normale" (senza altre opzioni), e solo finché Tailscale non è pronto
# (nessun nome *.ts.net nel .env) e l'utente non ha risposto "no, non mi serve" (WALLETTRACKER_TAILSCALE=no).
apri_pagina() {
  if [ "$(uname -s)" = Darwin ]; then
    open "$1" >/dev/null 2>&1 || true
  elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$1" >/dev/null 2>&1 || true
  fi
}

chiedi_tailscale() {
  local risposta cmd pagina pagina_aperta=false
  passo "Il telefono e le banche (Tailscale)" "Your phone and your banks (Tailscale)"
  dici "Tailscale è un programma gratuito che collega tra loro i tuoi dispositivi in una rete privata. Serve a due cose:" \
    "Tailscale is a free program that connects your devices in a private network. It is needed for two things:"
  dici "  - aprire WalletTracker dal telefono, o da un altro computer, anche fuori casa;" \
    "  - opening WalletTracker from your phone, or another computer, even away from home;"
  dici "  - collegare le banche: dopo il consenso, la banca ti rimanda a un indirizzo https, e quello lo dà Tailscale." \
    "  - connecting your banks: after the consent, the bank sends you back to an https address, and Tailscale gives it."
  dici "L'app NON diventa visibile su Internet: la vedono solo i dispositivi in cui entri con il tuo account Tailscale." \
    "The app does NOT become visible on the Internet: only the devices where you sign in with your Tailscale account see it."
  printf '\n'
  dici "  1) Sì, attivalo adesso (ti guido io, ci vogliono pochi minuti)" "  1) Yes, turn it on now (I guide you, it takes a few minutes)"
  dici "  2) Più tardi (te lo richiedo al prossimo avvio)" "  2) Later (I will ask again at the next start)"
  dici "  3) No, non mi serve (non te lo chiedo più)" "  3) No, I do not need it (I will not ask again)"
  while true; do
    read -r -p "$(t "Scrivi 1, 2 o 3 e premi Invio [1]: " "Type 1, 2 or 3 and press Enter [1]: ")" risposta || return 1
    case "$risposta" in
      "" | 1) break ;;
      2)
        dici "Va bene: te lo richiedo al prossimo avvio." "All right: I will ask again at the next start."
        return 1
        ;;
      3)
        scrivi_env WALLETTRACKER_TAILSCALE no
        dici "Va bene, non te lo chiedo più. Se cambi idea, fai doppio clic su \"Attiva Tailscale\"." \
          "All right, I will not ask again. If you change your mind, double-click \"Enable Tailscale\"."
        return 1
        ;;
    esac
  done

  # Passo per passo, finché Tailscale non è installato e collegato: a ogni Invio ricontrollo; "salta" rimanda.
  if [ "$(uname -s)" = Darwin ]; then pagina="https://tailscale.com/download/mac"; else pagina="https://tailscale.com/download/linux"; fi
  while true; do
    cmd=$(trova_tailscale)
    if [ -n "$cmd" ] && tailscale_collegato "$cmd"; then
      dici "Tailscale è installato e collegato." "Tailscale is installed and connected."
      dici "Sul telefono: installa l'app Tailscale (App Store o Play Store) ed entra con lo STESSO account." \
        "On your phone: install the Tailscale app (App Store or Play Store) and sign in with the SAME account."
      return 0
    fi
    printf '\n'
    if [ -z "$cmd" ]; then
      dici "Passo 1 di 2: installa Tailscale su questo computer." "Step 1 of 2: install Tailscale on this computer."
      if [ "$pagina_aperta" = false ]; then
        dici "Ti apro la pagina per scaricarlo ($pagina): segui le istruzioni per il tuo sistema." \
          "I open the download page for you ($pagina): follow the instructions for your system."
        apri_pagina "$pagina"
        pagina_aperta=true
      else
        dici "Non lo trovo ancora. La pagina è $pagina" "I cannot find it yet. The page is $pagina"
      fi
    elif [ "$(uname -s)" = Darwin ]; then
      dici "Passo 2 di 2: entra in Tailscale con un tuo account." "Step 2 of 2: sign in to Tailscale with an account of yours."
      dici "Apri Tailscale (l'icona in alto, nella barra dei menu), scegli \"Log in\" ed entra con Google, Microsoft o Apple:" \
        "Open Tailscale (the icon at the top, in the menu bar), choose \"Log in\" and sign in with Google, Microsoft or Apple:"
      dici "lo stesso account che userai sul telefono." "the same account you will use on your phone."
    else
      dici "Passo 2 di 2: entra in Tailscale con un tuo account." "Step 2 of 2: sign in to Tailscale with an account of yours."
      dici "In un altro terminale scrivi  sudo tailscale up  e apri il link che compare: entra con lo stesso account che" \
        "In another terminal type  sudo tailscale up  and open the link it shows: sign in with the same account you"
      dici "userai sul telefono." "will use on your phone."
    fi
    read -r -p "$(t "Quando hai fatto premi Invio (oppure scrivi salta per farlo un'altra volta): " \
      "When done press Enter (or type skip to do it another time): ")" risposta || return 1
    case "$risposta" in
      salta | skip | SALTA | SKIP)
        dici "Va bene: te lo richiedo al prossimo avvio." "All right: I will ask again at the next start."
        return 1
        ;;
    esac
  done
}

TAILSCALE_GUIDATO=false
if [ "$CON_TAILSCALE" = false ] && [ "$FARE_BACKUP" = false ] && [ -z "$FILE_RIPRISTINO" ] &&
  [ "$CAMBIA_PASSWORD" = false ] && [ "$REIMPOSTA_PIN" = false ] && [ "$AGGIORNA" = false ] &&
  [ "$CARTELLA_BACKUP_DA_SCEGLIERE" = false ] && [ -t 0 ] &&
  [ "$(valore_env WALLETTRACKER_TAILSCALE)" != no ]; then
  case "$(valore_env WALLETTRACKER_ALLOWED_HOSTS)" in
    *.ts.net*) ;; # Tailscale è già pronto
    *)
      if chiedi_tailscale; then
        CON_TAILSCALE=true
        TAILSCALE_GUIDATO=true
      fi
      ;;
  esac
fi
TAILSCALE_ATTIVO=false
if [ "$CON_TAILSCALE" = true ] && attiva_tailscale "$TAILSCALE_GUIDATO"; then
  TAILSCALE_ATTIVO=true
fi

# --- 4d. La password dei backup (con --backup, se manca) --------------------------------------------------
# I backup sono cifrati con una password scelta da te (docs/48, parte D). Sta nel .env, perché il backup automatico
# di ogni notte la deve usare; ma va anche scritta in un posto sicuro FUORI da questo computer: senza, un backup
# portato altrove (o il computer rotto) non si apre più.

# Una password va bene se è lunga almeno 12 caratteri e non ha i caratteri che nel .env darebbero problemi.
password_backup_valida() {
  [ ${#1} -ge 12 ] || return 1
  case "$1" in
    *[\'\"\$\\\`\#]* | " "* | *" ") return 1 ;;
  esac
}

chiedi_password_backup() {
  local prima seconda
  [ -t 0 ] ||
    errore "Manca la password dei backup: lancia ./installa.sh --backup da un terminale (la chiede), o scrivila nel .env come WALLETTRACKER_BACKUP_PASSWORD (docs/48)." \
      "The backup password is missing: run ./installa.sh --backup from a terminal (it asks for it), or write it in the .env as WALLETTRACKER_BACKUP_PASSWORD."
  dici "Scegli la password dei backup. Ogni backup sarà cifrato con lei: chi trova il file senza la password non" \
    "Choose the backup password. Every backup will be encrypted with it: whoever finds the file without the password"
  dici "legge niente. Almeno 12 caratteri; niente virgolette, apostrofi, \$, \\, \` e #, né spazi all'inizio o alla fine." \
    "reads nothing. At least 12 characters; no quotes, apostrophes, \$, \\, \` or #, and no spaces at the start or the end."
  dici "SCRIVILA ANCHE IN UN POSTO SICURO, FUORI DA QUESTO COMPUTER (un gestore di password): senza, i backup non si aprono." \
    "WRITE IT DOWN IN A SAFE PLACE TOO, OUTSIDE THIS COMPUTER (a password manager): without it, the backups cannot be opened."
  while true; do
    # -s: quello che scrivi non si vede.
    read -rs -p "$(t "Password dei backup: " "Backup password: ")" prima
    echo
    read -rs -p "$(t "Ripetila: " "Repeat it: ")" seconda
    echo
    if ! password_backup_valida "$prima"; then
      dici "Non va bene: almeno 12 caratteri, e senza i caratteri qui sopra. Riprova." \
        "Not good: at least 12 characters, and without the characters above. Try again."
    elif [ "$prima" != "$seconda" ]; then
      dici "Le due password non sono uguali. Riprova." "The two passwords are not the same. Try again."
    else
      break
    fi
  done
  scrivi_env WALLETTRACKER_BACKUP_PASSWORD "$prima"
  dici "Password salvata nel .env: da stanotte parte anche il backup automatico (alle ${BACKUP_TIME:-03:15})." \
    "Password saved in the .env: from tonight the automatic backup starts too (at ${BACKUP_TIME:-03:15})."
}

password_backup=$(valore_env WALLETTRACKER_BACKUP_PASSWORD)
if [ "$FARE_BACKUP" = true ] && [ -z "$password_backup" ]; then
  passo "La password dei backup" "The backup password"
  chiedi_password_backup
  password_backup=$(valore_env WALLETTRACKER_BACKUP_PASSWORD)
fi

# --- 5. Avvio ----------------------------------------------------------------------------------------------
profilo=""
[ "$CON_IA" = true ] && profilo="--profile ia"
# $profilo senza virgolette, di proposito: vuoto non aggiunge niente, altrimenti diventa le due parole "--profile ia".
if [ "$DAL_CODICE" = true ]; then
  passo "Avvio di WalletTracker dal codice (la prima volta ci vuole qualche minuto: si compilano le immagini)" \
    "Starting WalletTracker from the code (the first time it takes a few minutes: the images are built)"
  # shellcheck disable=SC2086
  docker compose -f docker-compose.yml -f docker-compose.build.yml $profilo up -d --build ||
    errore "docker compose non è riuscito ad avviare l'app: leggi il messaggio qui sopra." \
      "docker compose could not start the app: read the message above."
else
  passo "Avvio di WalletTracker $WALLETTRACKER_VERSION (la prima volta si scaricano le immagini, qualche centinaio di MB)" \
    "Starting WalletTracker $WALLETTRACKER_VERSION (the first time the images are downloaded, a few hundred MB)"
  # pull: scarica le immagini della versione. Senza rete, se ci sono già tutte (le ha scaricate un avvio precedente),
  # si va avanti con quelle: l'app non ha bisogno di Internet per partire.
  # shellcheck disable=SC2086
  if ! docker compose $profilo pull; then
    for immagine in backend web backup; do
      docker image inspect "ghcr.io/rosemgo/wallettracker-$immagine:$WALLETTRACKER_VERSION" >/dev/null 2>&1 ||
        errore "Non riesco a scaricare le immagini della versione $WALLETTRACKER_VERSION (controlla la connessione a Internet) e sul computer non ci sono ancora." \
          "I cannot download the images of version $WALLETTRACKER_VERSION (check the Internet connection) and they are not on the computer yet."
    done
    dici "ATTENZIONE: non ho potuto controllare le immagini su Internet; uso quelle già scaricate." \
      "WARNING: I could not check the images on the Internet; I use the ones already downloaded."
  fi
  # shellcheck disable=SC2086
  docker compose $profilo up -d ||
    errore "docker compose non è riuscito ad avviare l'app: leggi il messaggio qui sopra." \
      "docker compose could not start the app: read the message above."
fi

# Dopo aver azzerato il PIN, il backend si riavvia: le sessioni aperte (anche su dispositivi persi) si chiudono.
if [ "$REIMPOSTA_PIN" = true ]; then
  docker compose restart backend >/dev/null
fi

passo "Aspetto che il backend sia pronto" "Waiting for the backend to be ready"
aspetta_salute backend "${WALLETTRACKER_ATTESA_BACKEND:-240}"
dici "Il backend è pronto." "The backend is ready."

# --- 5b. Aggiornare all'ultima versione (solo con --aggiorna: docs/50, parte I) ---------------------------
# In ordine: chiedo a GitHub l'ultima versione; se è più nuova, scarico lo ZIP e ne controllo l'impronta; mostro le
# novità e chiedo conferma; faccio un backup; metto da parte i file di adesso e metto al loro posto quelli nuovi
# (MAI .env, .data, i backup, secrets); lancio lo script NUOVO, che scarica le immagini e riavvia l'app. Se l'app
# nuova non parte, torno da solo alla versione di prima: i file di prima e i dati del backup appena fatto.
if [ "$AGGIORNA" = true ]; then
  # L'indirizzo si può cambiare solo per le prove (la CI usa un finto GitHub sul computer stesso).
  indirizzo_versioni=${WALLETTRACKER_RELEASES_URL:-https://api.github.com/repos/rosemgo/WalletTracker/releases/latest}
  # La seconda strada, se il servizio API di GitHub non risponde: la pagina normale delle versioni, che rinvia a quella
  # dell'ultima (…/releases/tag/v1.2.0). Anche questa si cambia solo per le prove.
  pagina_versioni=${WALLETTRACKER_RELEASES_PAGE:-https://github.com/rosemgo/WalletTracker/releases/latest}
  agg=.aggiornamento
  # -f: un errore HTTP (404, 500) è un errore anche per lo script; -sS: niente barra di avanzamento, ma gli errori sì.
  # --retry: fino a 3 tentativi in più, 5 secondi tra l'uno e l'altro, se l'errore è passeggero (nessuna risposta, 5xx,
  # 429): un 503 di GitHub dura di solito pochi secondi o minuti.
  scarica() { curl -fsSL --retry 3 --retry-delay 5 --max-time "$1" -o "$2" "$3"; }
  impronta() {
    if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi
  }
  # 0 se la versione $1 è più nuova della $2 (MAGGIORE.MINORE.CORREZIONE, confrontati come numeri: 1.10.0 > 1.9.0).
  piu_nuova() {
    local a1 a2 a3 b1 b2 b3
    IFS=. read -r a1 a2 a3 <<<"$1"
    IFS=. read -r b1 b2 b3 <<<"$2"
    if [ "$a1" -ne "$b1" ]; then [ "$a1" -gt "$b1" ]; return; fi
    if [ "$a2" -ne "$b2" ]; then [ "$a2" -gt "$b2" ]; return; fi
    [ "$a3" -gt "$b3" ]
  }

  passo "Cerco una versione nuova" "Looking for a new version"
  command -v curl >/dev/null 2>&1 ||
    errore "Manca il programma curl: installalo (per esempio  sudo apt install curl) e riprova." \
      "The curl program is missing: install it (for example  sudo apt install curl) and try again."
  command -v unzip >/dev/null 2>&1 ||
    errore "Manca il programma unzip: installalo (per esempio  sudo apt install unzip) e riprova." \
      "The unzip program is missing: install it (for example  sudo apt install unzip) and try again."
  rm -rf "$agg/nuova"
  mkdir -p "$agg/nuova"
  # Dal JSON di GitHub servono il nome del tag e gli indirizzi dei file: li leggo con sed, senza programmi in più.
  campo() { tr ',' '\n' <"$agg/nuova/ultima.json" | sed -n "s/^[[:space:]{]*\"$1\"[[:space:]]*:[[:space:]]*\"\([^\"]*\)\".*/\1/p"; }
  # Prima strada: il servizio API (api.github.com). Il motivo di un errore lo scrive curl nella riga qui sopra.
  if scarica 30 "$agg/nuova/ultima.json" "$indirizzo_versioni"; then
    tag=$(campo tag_name | head -n 1)
    dalla_pagina=false
  else
    # Seconda strada: la pagina normale rinvia a quella dell'ultima versione, e il numero è in fondo all'indirizzo.
    # Gli indirizzi dei due file si ricavano dal numero: sono sempre .../releases/download/vX.Y.Z/<file>.
    dici "Il servizio di GitHub per le versioni non risponde: provo dalla pagina delle versioni." \
      "The GitHub service for the versions does not answer: I try from the releases page."
    arrivo=$(curl -fsSL --retry 3 --retry-delay 5 --max-time 30 -o /dev/null -w '%{url_effective}' "$pagina_versioni") ||
      errore "Non riesco a chiedere a GitHub l'ultima versione, né dal servizio API né dalla pagina delle versioni: il motivo è nelle righe di curl qui sopra. Con 403 o 429 è il limite di richieste di GitHub senza account, che si azzera entro un'ora; con 5xx GitHub non risponde in questo momento: riprova più tardi. Altrimenti controlla la connessione a Internet (e, se c'è, la VPN o il proxy). Non è cambiato niente." \
        "I cannot ask GitHub for the latest version, neither from the API service nor from the releases page: the reason is in the curl lines above. With 403 or 429 it is the GitHub limit of requests without an account, which resets within an hour; with 5xx GitHub is not answering right now: try again later. Otherwise check the Internet connection (and the VPN or the proxy, if there is one). Nothing has changed."
    tag=${arrivo##*/releases/tag/}
    [ "$tag" != "$arrivo" ] || tag=""
    dalla_pagina=true
  fi
  [[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] ||
    errore "GitHub ha risposto qualcosa che non capisco (versione: \"$tag\"). Non è cambiato niente." \
      "GitHub answered something I do not understand (version: \"$tag\"). Nothing has changed."
  nuova=${tag#v}
  [[ "$WALLETTRACKER_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] ||
    errore "Il file VERSION non contiene una versione valida (\"$WALLETTRACKER_VERSION\"). Non è cambiato niente." \
      "The VERSION file does not contain a valid version (\"$WALLETTRACKER_VERSION\"). Nothing has changed."
  if ! piu_nuova "$nuova" "$WALLETTRACKER_VERSION"; then
    rm -rf "$agg/nuova"
    passo "Hai già l'ultima versione: WalletTracker $WALLETTRACKER_VERSION" \
      "You already have the latest version: WalletTracker $WALLETTRACKER_VERSION"
    exit 0
  fi
  dici "C'è una versione nuova: $nuova (adesso hai la $WALLETTRACKER_VERSION)." \
    "There is a new version: $nuova (you now have $WALLETTRACKER_VERSION)."

  nome_zip="WalletTracker-$nuova.zip"
  # Gli indirizzi dei due file. Da GitHub vero, solo dalla pagina delle versioni di WalletTracker.
  if [ "$dalla_pagina" = true ]; then
    base_download="${pagina_versioni%/latest}/download/$tag"
    url_zip="$base_download/$nome_zip"
    url_impronte="$base_download/SHA256SUMS"
  else
    url_zip=$(campo browser_download_url | grep -F "/$nome_zip" | head -n 1 || true)
    url_impronte=$(campo browser_download_url | grep -E '/SHA256SUMS$' | head -n 1 || true)
  fi
  [ -n "$url_zip" ] && [ -n "$url_impronte" ] ||
    errore "La versione $nuova non ha lo ZIP ($nome_zip) o SHA256SUMS. Non è cambiato niente." \
      "Version $nuova does not have the ZIP ($nome_zip) or SHA256SUMS. Nothing has changed."
  if [ -z "${WALLETTRACKER_RELEASES_URL:-}" ] && [ -z "${WALLETTRACKER_RELEASES_PAGE:-}" ]; then
    origine="https://github.com/rosemgo/WalletTracker/releases/download/$tag/"
    case "$url_zip$url_impronte" in
      "$origine"*"$origine"*) ;;
      *) errore "Gli indirizzi dei file non sono quelli della pagina delle versioni di WalletTracker. Non è cambiato niente." \
        "The addresses of the files are not the ones of the WalletTracker releases page. Nothing has changed." ;;
    esac
  fi

  passo "Scarico WalletTracker $nuova e controllo che sia integro" \
    "Downloading WalletTracker $nuova and checking that it is intact"
  zip="$agg/nuova/$nome_zip"
  scarica 600 "$zip" "$url_zip" && scarica 60 "$agg/nuova/SHA256SUMS" "$url_impronte" ||
    errore "Lo scaricamento non è riuscito (controlla la connessione a Internet). Non è cambiato niente." \
      "The download failed (check the Internet connection). Nothing has changed."
  # L'impronta SHA-256 dello ZIP deve essere quella scritta in SHA256SUMS: uno ZIP rovinato o diverso non si usa.
  attesa=$(awk -v f="$nome_zip" '$2 == f || $2 == "*" f { print $1 }' "$agg/nuova/SHA256SUMS")
  [ -n "$attesa" ] && [ "$(impronta "$zip")" = "$attesa" ] ||
    errore "Lo ZIP scaricato NON corrisponde alla sua impronta (SHA256SUMS): è rovinato o non è quello pubblicato. Non l'ho usato; non è cambiato niente." \
      "The downloaded ZIP does NOT match its checksum (SHA256SUMS): it is damaged or it is not the published one. I did not use it; nothing has changed."
  unzip -q "$zip" -d "$agg/nuova"
  sorgente="$agg/nuova/WalletTracker-$nuova"
  [ -f "$sorgente/installa.sh" ] && [ -f "$sorgente/docker-compose.yml" ] &&
    [ "$(tr -d ' \r\n' <"$sorgente/VERSION" 2>/dev/null || true)" = "$nuova" ] ||
    errore "Lo ZIP non contiene la versione $nuova come me l'aspetto. Non è cambiato niente." \
      "The ZIP does not contain version $nuova as I expect it. Nothing has changed."
  dici "Lo ZIP è integro." "The ZIP is intact."

  passo "Le novità dalla $WALLETTRACKER_VERSION alla $nuova" "What is new from $WALLETTRACKER_VERSION to $nuova"
  # Le novità: NOVITA.md in italiano, CHANGELOG.md in inglese (nello ZIP ci sono tutti e due). Hanno una sezione
  # "## X.Y.Z" per versione, dalla più nuova: stampo fino a quella che hai adesso.
  # Nel terminale il grassetto (**) e il codice (`) di Markdown non si vedono come tali: si tolgono i segni.
  novita="$sorgente/$(t NOVITA.md CHANGELOG.md)"
  [ -f "$novita" ] || novita="$sorgente/NOVITA.md"
  awk -v adesso="## $WALLETTRACKER_VERSION" '$0 == adesso { exit } /^## / { dentro = 1 } dentro' "$novita" |
    sed -e 's/\*\*//g' -e 's/`//g' || true
  echo
  read -r -p "$(t "Aggiorno WalletTracker alla $nuova? Prima faccio un backup dei dati. [s/N] " \
    "Do I update WalletTracker to $nuova? First I make a backup of the data. [y/N] ")" risposta || risposta=""
  # "s" e "y" valgono in tutte e due le lingue: chi ha l'abitudine dell'altra non si trova l'aggiornamento annullato.
  case "$risposta" in
    s | S | si | Si | SI | sì | Sì | y | Y | yes | Yes | YES) ;;
    *)
      dici "Aggiornamento annullato: non è cambiato niente." "Update cancelled: nothing has changed."
      exit 0
      ;;
  esac

  passo "Backup prima dell'aggiornamento" "Backup before the update"
  # Senza password dei backup non si aggiorna: il backup è quello che permette di tornare indietro.
  if ! password_backup_valida "$password_backup"; then
    chiedi_password_backup
    password_backup=$(valore_env WALLETTRACKER_BACKUP_PASSWORD)
  fi
  docker compose run --rm -T backup crea prima-dell-aggiornamento </dev/null >"$agg/backup.log" 2>&1 || {
    cat "$agg/backup.log"
    errore "Il backup non è riuscito: aggiornamento annullato, non è cambiato niente." \
      "The backup failed: update cancelled, nothing has changed."
  }
  cat "$agg/backup.log"
  # Il nome del backup appena fatto, dalle righe del container. Non si cerca una frase (cambia con la lingua) ma il
  # nome del file: contiene data e ora, quindi in ordine alfabetico l'ultimo è il più nuovo, cioè questo (gli altri
  # nomi che il container può scrivere sono quelli dei backup vecchi che ha tolto).
  nome_backup=$(grep -o 'wallettracker-prima-dell-aggiornamento-[0-9-]*\.backup' "$agg/backup.log" | sort | tail -n 1 || true)
  [ -n "$nome_backup" ] ||
    errore "Non trovo il nome del backup appena fatto: aggiornamento annullato, non è cambiato niente." \
      "I cannot find the name of the backup just made: update cancelled, nothing has changed."

  passo "Sostituisco i file dell'app (la $WALLETTRACKER_VERSION la metto da parte in $agg/precedente)" \
    "Replacing the files of the app (I put $WALLETTRACKER_VERSION aside in $agg/precedente)"
  precedente="$agg/precedente"
  rm -rf "$precedente"
  mkdir -p "$precedente"
  (cd "$sorgente" && find . -type f | sed 's|^\./||') >"$agg/file-nuovi.txt"
  # 1. La copia di quelli di adesso (e l'elenco di quelli che prima non c'erano, da togliere se si torna indietro).
  while IFS= read -r f; do
    case "$f" in .env | .data/* | backup/* | secrets/* | .aggiornamento/*) continue ;; esac
    if [ -e "$f" ]; then
      mkdir -p "$precedente/$(dirname "$f")"
      cp -p "$f" "$precedente/$f"
    else
      echo "$f" >>"$precedente/.aggiunti"
    fi
  done <"$agg/file-nuovi.txt"
  # 2. Quelli nuovi al loro posto: prima con un nome provvisorio, poi RINOMINATI. Rinominare è istantaneo, e lo
  #    script che sta girando (questo) continua a leggere la sua copia vecchia, senza confondersi.
  metti_al_posto() { # $1 = da dove, $2 = dove
    mkdir -p "$(dirname "$2")"
    cp -p "$1" "$2.nuovo"
    mv -f "$2.nuovo" "$2"
  }
  while IFS= read -r f; do
    case "$f" in .env | .data/* | backup/* | secrets/* | .aggiornamento/*) continue ;; esac
    metti_al_posto "$sorgente/$f" "$f"
  done <"$agg/file-nuovi.txt"
  chmod +x installa.sh ./*.command ./English/*.command 2>/dev/null || true

  passo "Avvio di WalletTracker $nuova (con lo script nuovo)" "Starting WalletTracker $nuova (with the new script)"
  # Le opzioni con i nomi italiani: sono quelli che lo script di ogni versione, anche futura, deve capire.
  opzioni=(--senza-browser)
  [ "$CON_IA" = true ] && opzioni+=(--ia)
  codice=0
  ./installa.sh "${opzioni[@]}" || codice=$?
  # Il controllo finale: il backend acceso deve essere proprio quello della versione nuova.
  avviata=$(docker inspect --format '{{index .Config.Labels "org.opencontainers.image.version"}}' wallettracker-backend 2>/dev/null || true)
  if [ "$codice" = 0 ] && [ "$avviata" = "$nuova" ]; then
    rm -rf "$agg/nuova"
    passo "Aggiornamento completato: WalletTracker $nuova è avviato" "Update completed: WalletTracker $nuova is running"
    dici "Il backup di prima dell'aggiornamento è $nome_backup (nella cartella dei backup)." \
      "The backup made before the update is $nome_backup (in the backup folder)."
    dici "I file della $WALLETTRACKER_VERSION restano in $agg/precedente fino al prossimo aggiornamento." \
      "The files of $WALLETTRACKER_VERSION stay in $agg/precedente until the next update."
    if [ "$APRI_BROWSER" = true ]; then
      porta=$(valore_env WEB_PORT)
      if command -v open >/dev/null 2>&1; then
        open "http://localhost:${porta:-8000}"
      elif command -v xdg-open >/dev/null 2>&1; then
        xdg-open "http://localhost:${porta:-8000}" >/dev/null 2>&1 || true
      fi
    fi
    exit 0
  fi

  # --- Non è andata: si torna alla versione di prima, da soli ---
  passo "L'aggiornamento non è riuscito: torno alla versione $WALLETTRACKER_VERSION" \
    "The update failed: going back to version $WALLETTRACKER_VERSION"
  # 1. I file di prima (e via quelli che prima non c'erano).
  if [ -f "$precedente/.aggiunti" ]; then
    while IFS= read -r f; do rm -f "$f"; done <"$precedente/.aggiunti"
  fi
  (cd "$precedente" && find . -type f ! -name .aggiunti | sed 's|^\./||') | while IFS= read -r f; do
    metti_al_posto "$precedente/$f" "$f"
  done
  chmod +x installa.sh
  # 2. I dati di prima: il backend nuovo potrebbe aver già cambiato il database (le migrazioni di Flyway), e quello
  #    vecchio non lo riconoscerebbe. Si ripristina il backup appena fatto, con i container della versione di prima.
  # shellcheck disable=SC2086
  docker compose $profilo up -d db >/dev/null 2>&1 || true
  docker compose stop backend backup >/dev/null 2>&1 || true
  docker compose run --rm -T backup ripristina "$nome_backup" </dev/null ||
    errore "Non sono riuscito a rimettere i dati di prima. I file della $WALLETTRACKER_VERSION sono di nuovo al loro posto; per i dati:  ./installa.sh --ripristina $cartella_backup/$nome_backup   (docs/50, parte I)." \
      "I could not put the previous data back. The files of $WALLETTRACKER_VERSION are in their place again; for the data:  ./installa.sh --restore $cartella_backup/$nome_backup   (docs/50, part I)."
  # shellcheck disable=SC2086
  docker compose $profilo up -d ||
    errore "Non riesco a riavviare la versione $WALLETTRACKER_VERSION: leggi il messaggio qui sopra (docs/50, parte I)." \
      "I cannot restart version $WALLETTRACKER_VERSION: read the message above (docs/50, part I)."
  aspetta_salute backend "${WALLETTRACKER_ATTESA_BACKEND:-240}"
  errore "Sono tornato a WalletTracker $WALLETTRACKER_VERSION, con i dati di prima dell'aggiornamento: è tutto com'era. Il motivo è nei messaggi qui sopra; lo ZIP della $nuova è rimasto in $agg/nuova (docs/50, parte I)." \
    "I went back to WalletTracker $WALLETTRACKER_VERSION, with the data from before the update: everything is as it was. The reason is in the messages above; the ZIP of $nuova is still in $agg/nuova (docs/50, part I)."
fi

# --- 6. Backup e ripristino (solo con --backup o --ripristina) ---------------------------------------------
# Il lavoro vero lo fa il container "backup" (docker/backup/wallettracker-backup.sh), uguale su Windows, macOS e
# Linux. "docker compose run --rm" crea un container usa-e-getta dal servizio backup, con il comando scritto dopo.
# -T e </dev/null: il container non deve leggere niente dalla tastiera (e non deve "mangiarsi" quello che arriva
# allo script, per esempio la conferma del ripristino).
if [ "$FARE_BACKUP" = true ]; then
  passo "Backup" "Backup"
  docker compose run --rm -T backup crea manuale </dev/null ||
    errore "Il backup non è riuscito: leggi il messaggio qui sopra." "The backup failed: read the message above."
  dici "Il backup è nella cartella $cartella_backup. Copialo anche FUORI da questo computer (docs/48, parte F)." \
    "The backup is in the folder $cartella_backup. Copy it OUTSIDE this computer too (the guide, chapter 8)."
fi

if [ -n "$FILE_RIPRISTINO" ]; then
  passo "Ripristino da $FILE_RIPRISTINO" "Restoring from $FILE_RIPRISTINO"
  [ -f "$FILE_RIPRISTINO" ] || errore "Non trovo il file $FILE_RIPRISTINO." "I cannot find the file $FILE_RIPRISTINO."
  # Il container vede solo la cartella dei backup: se il file è altrove, lo copio lì (con lo stesso nome).
  nome_backup=$(basename "$FILE_RIPRISTINO")
  if [ ! "$FILE_RIPRISTINO" -ef "$cartella_backup/$nome_backup" ]; then
    if [ -e "$cartella_backup/$nome_backup" ] && ! cmp -s "$FILE_RIPRISTINO" "$cartella_backup/$nome_backup"; then
      errore "Nella cartella dei backup c'è già un file diverso di nome $nome_backup: rinomina quello da ripristinare." \
        "In the backup folder there is already a different file named $nome_backup: rename the one to restore."
    fi
    cp "$FILE_RIPRISTINO" "$cartella_backup/$nome_backup"
    dici "Copiato $nome_backup nella cartella dei backup ($cartella_backup)." \
      "Copied $nome_backup to the backup folder ($cartella_backup)."
  fi

  echo
  dici "ATTENZIONE: il ripristino SOSTITUISCE tutti i dati di adesso (conti, movimenti, regole, impostazioni, PIN)" \
    "WARNING: the restore REPLACES all the current data (accounts, transactions, rules, settings, PIN)"
  dici "con quelli del backup. Prima ne faccio una copia di sicurezza, se nel .env c'è la password dei backup." \
    "with the data of the backup. First I make a safety copy of it, if the backup password is in the .env."
  # La parola da scrivere è nella lingua dello script: RIPRISTINA in italiano, RESTORE in inglese.
  parola=$(t RIPRISTINA RESTORE)
  read -r -p "$(t "Per continuare scrivi $parola: " "To continue type $parola: ")" risposta || risposta=""
  [ "$risposta" = "$parola" ] ||
    errore "Ripristino annullato: non è cambiato niente." "Restore cancelled: nothing has changed."

  # 1. La copia di sicurezza di adesso, con la password del .env (non con un'altra che arrivasse da fuori).
  if password_backup_valida "$password_backup"; then
    codice=0
    WALLETTRACKER_BACKUP_PASSWORD="$password_backup" docker compose run --rm -T backup crea prima-del-ripristino </dev/null ||
      codice=$?
    # 6: il database di adesso non ha le tabelle di WalletTracker (docs/48, parte G4). Non c'è niente da salvare, e
    # proprio allora il ripristino serve (un computer nuovo, un database ricreato): si va avanti.
    if [ "$codice" = 6 ]; then
      dici "Il database di adesso non ha dati di WalletTracker: niente copia di sicurezza, non c'è niente da salvare." \
        "The current database has no WalletTracker data: no safety copy, there is nothing to save."
    elif [ "$codice" != 0 ]; then
      errore "Non riesco a fare la copia di sicurezza dei dati di adesso: ripristino annullato, non è cambiato niente." \
        "I cannot make the safety copy of the current data: restore cancelled, nothing has changed."
    fi
  else
    dici "Nel .env non c'è la password dei backup: niente copia di sicurezza dei dati di adesso." \
      "The backup password is not in the .env: no safety copy of the current data."
  fi

  # 2. Fermi il backend (nessuno deve scrivere nel database mentre lo si sostituisce) e il backup automatico.
  docker compose stop backend backup >/dev/null
  # Se ci si ferma prima della fine, si riparte com'era, aspettando il backend (prima, nginx risponderebbe 502).
  riparti() {
    docker compose start backend backup >/dev/null
    aspetta_salute backend 240
  }

  # 3. Il ripristino. Con la password del .env, se c'è; se il container risponde "password sbagliata o mancante"
  #    (codici 3 e 4: per esempio un backup fatto su un altro computer), la chiedo, fino a tre volte.
  tentativi=0
  while true; do
    codice=0
    docker compose run --rm -T backup ripristina "$nome_backup" </dev/null || codice=$?
    [ "$codice" = 0 ] && break
    if [ "$codice" != 3 ] && [ "$codice" != 4 ] || [ "$tentativi" -ge 3 ]; then
      riparti
      errore "Il ripristino non è riuscito (leggi il messaggio qui sopra). Se si è fermato prima di \"Svuoto il database\", non è cambiato niente." \
        "The restore failed (read the message above). If it stopped before \"Emptying the database\", nothing has changed."
    fi
    tentativi=$((tentativi + 1))
    password_inserita=""
    read -rs -p "$(t "Password di QUESTO backup (Invio vuoto per annullare): " \
      "Password of THIS backup (empty Enter to cancel): ")" password_inserita || password_inserita=""
    echo
    if [ -z "$password_inserita" ]; then
      riparti
      errore "Ripristino annullato: non è cambiato niente." "Restore cancelled: nothing has changed."
    fi
    # Docker Compose preferisce le variabili dell'ambiente a quelle del .env: così il container riceve questa.
    export WALLETTRACKER_BACKUP_PASSWORD="$password_inserita"
  done

  # Un computer nuovo, senza password dei backup nel .env: tengo quella appena usata, così da stanotte parte il
  # backup automatico (con la stessa password dei backup di prima).
  if [ -z "$password_backup" ] && [ -n "${password_inserita:-}" ] && password_backup_valida "$password_inserita"; then
    scrivi_env WALLETTRACKER_BACKUP_PASSWORD "$password_inserita"
    dici "Ho salvato nel .env la password del backup: da stanotte parte il backup automatico." \
      "I saved the password of the backup in the .env: from tonight the automatic backup starts."
  fi

  # 4. Si riparte: il backend legge la chiave rimessa a posto, e Flyway porta il database alla versione dell'app.
  riparti
  dici "Ripristino completato: l'app ha i dati del backup. (Il PIN è quello di allora, come tutto il resto.)" \
    "Restore completed: the app has the data of the backup. (The PIN is the one of that time, like everything else.)"
fi

# --- 7. Fatto ----------------------------------------------------------------------------------------------
porta=$(valore_env WEB_PORT)
indirizzo="http://localhost:${porta:-8000}"
passo "WalletTracker $WALLETTRACKER_VERSION è avviato: $indirizzo" "WalletTracker $WALLETTRACKER_VERSION is running: $indirizzo"
if [ "$TAILSCALE_ATTIVO" = true ]; then
  dici "Dai dispositivi remoti, con Tailscale:  https://$nome_ts   (lì serve il PIN: crealo prima da qui, dal server)" \
    "From the remote devices, with Tailscale:  https://$nome_ts   (the PIN is needed there: create it first from here, from the server)"
  dici "Per collegare una banca da un dispositivo remoto, registra su Enable Banking anche:  https://$nome_ts/callback" \
    "To connect a bank from a remote device, register on Enable Banking also:  https://$nome_ts/callback"
fi
if [ -z "$(valore_env WALLETTRACKER_BACKUP_PASSWORD)" ]; then
  dici "Backup automatico SPENTO: per accenderlo, e fare il primo backup:  ./installa.sh --backup   (docs/48)" \
    "Automatic backup OFF: to turn it on, and make the first backup:  ./installa.sh --backup   (the guide, chapter 8)"
fi
dici "Per fermarlo:  docker compose down   (i dati restano)" "To stop it:  docker compose down   (the data stays)"

# L'avvio automatico (docs/50, parte P): i container ripartono da soli quando parte Docker (restart: unless-stopped),
# quindi WalletTracker riparte all'accensione del computer se parte Docker. Qui lo controllo soltanto, senza cambiare
# niente: le impostazioni di Docker Desktop sono sue.
avvio_automatico() { # stampa: si, no, o niente se non lo so
  local f
  if [ "$(uname -s)" = "Darwin" ]; then
    for f in "$HOME/Library/Group Containers/group.com.docker/settings-store.json" \
      "$HOME/Library/Group Containers/group.com.docker/settings.json"; do
      [ -f "$f" ] || continue
      if grep -qiE '"autostart"[[:space:]]*:[[:space:]]*true' "$f"; then echo si; return; fi
      if grep -qiE '"autostart"[[:space:]]*:[[:space:]]*false' "$f"; then echo no; return; fi
    done
  elif command -v systemctl >/dev/null 2>&1; then
    # Docker Engine è il servizio "docker"; Docker Desktop per Linux il servizio "docker-desktop" dell'utente.
    if [ "$(systemctl is-enabled docker 2>/dev/null)" = enabled ] ||
      [ "$(systemctl --user is-enabled docker-desktop 2>/dev/null)" = enabled ]; then
      echo si
    else
      echo no
    fi
  fi
}
case "$(avvio_automatico)" in
  si) dici "All'accensione del computer WalletTracker riparte da solo (parte Docker, e i container con lui)." \
    "When the computer is turned on WalletTracker restarts by itself (Docker starts, and the containers with it)." ;;
  no)
    dici "AVVIO AUTOMATICO SPENTO: all'accensione del computer Docker non parte da solo, e quindi nemmeno WalletTracker." \
      "AUTOMATIC START OFF: when the computer is turned on Docker does not start by itself, and so neither does WalletTracker."
    if [ "$(uname -s)" = "Darwin" ]; then
      dici "  Per accenderlo: Docker Desktop -> Settings (l'ingranaggio) -> General -> \"Start Docker Desktop when you sign in" \
        "  To turn it on: Docker Desktop -> Settings (the gear) -> General -> \"Start Docker Desktop when you sign in"
      dici "  to your computer\" -> Apply (docs/50, parte P)." "  to your computer\" -> Apply."
    else
      dici "  Per accenderlo:  sudo systemctl enable docker   (docs/50, parte P)." \
        "  To turn it on:  sudo systemctl enable docker"
    fi
    ;;
  *) dici "Per farlo ripartire da solo all'accensione: Docker Desktop -> Settings -> General -> \"Start Docker Desktop when you sign in\" (docs/50, parte P)." \
    "To make it restart by itself when the computer is turned on: Docker Desktop -> Settings -> General -> \"Start Docker Desktop when you sign in\"." ;;
esac
if [ "$APRI_BROWSER" = true ]; then
  # open su macOS, xdg-open sui Linux con un desktop; se non c'è nessuno dei due, basta l'indirizzo scritto sopra.
  if command -v open >/dev/null 2>&1; then
    open "$indirizzo"
  elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "$indirizzo" >/dev/null 2>&1 || true
  fi
fi
