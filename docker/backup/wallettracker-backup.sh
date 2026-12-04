#!/usr/bin/env bash
# Backup e ripristino di WalletTracker (Fase 4, passo 5: docs/48). Gira nel container "backup".
#
#   wallettracker-backup automatico          resta acceso: un backup al giorno, dall'ora BACKUP_TIME (di serie 03:15),
#                                            e i backup chiesti dalla dashboard (Impostazioni → Backup)
#   wallettracker-backup crea [tipo]         un backup adesso; tipo: manuale (di serie), automatico, prima-del-ripristino,
#                                            prima-dell-aggiornamento (docs/50)
#   wallettracker-backup verifica <file>     apre il backup e controlla che sia integro, senza toccare niente
#   wallettracker-backup ripristina <file>   SOSTITUISCE il database e la chiave di cifratura con quelli del backup
#
# Un backup è UN file, cifrato con la password WALLETTRACKER_BACKUP_PASSWORD (AES-256, docs/48 parte D). Dentro:
#   database.dump    la "fotografia" del database, fatta da pg_dump (formato "custom": compresso)
#   encryption.key   la chiave di cifratura: senza, i segreti salvati nel database non si leggono (docs/17)
#   manifest.txt     quando, che tipo, che versione di PostgreSQL, l'ultima migrazione di Flyway
#   SHA256SUMS       l'impronta di ogni file: al ripristino si controlla che nessun byte sia cambiato
#
# Come parla con la dashboard (docs/48, parte Q): con due file nella cartella /data/backup-stato (cioè
# .data/backup-stato, che il backend vede già). Il backend non comanda Docker e non tocca i backup:
#   richiesta   lo scrive il backend ("fai un backup adesso"); questo script lo vede entro 5 secondi e lo cancella;
#   stato.txt   lo scrive questo script: backup automatico acceso o spento, un backup in corso, l'ultimo errore, e
#               "aggiornato" (almeno ogni minuto: se è vecchio, il servizio dei backup non è acceso).
#
# Le lingue (docs/lingue-3-installazione.md): le righe che questo script scrive nel terminale e nei log sono in
# italiano o in inglese, secondo WALLETTRACKER_LANGUAGE (la lingua dello script di installazione, dal .env). Ogni
# frase è scritta due volte, una accanto all'altra. Alla dashboard invece non arriva una frase ma un CODICE
# ("errore-codice" in stato.txt): la frase la scrive il backend, nella lingua dell'app (messages.properties).
#
# Come parla con il database: pg_dump, pg_restore e psql leggono PGHOST, PGDATABASE, PGUSER e PGPASSWORD
# (docker-compose.yml). I file: la cartella dei backup è montata su /backup, quella della chiave (.data) su /data.
#
# Codici d'uscita, per lo script di installazione: 0 tutto bene; 2 errore; 3 password sbagliata (o il file non è un
# backup, o è rovinato prima ancora di aprirlo); 4 manca la password; 5 il backup si apre ma il contenuto non torna;
# 6 il database non ha le tabelle di WalletTracker (backup non fatto, docs/48 parte G4); 7 la cartella dei backup non è
# quella di sempre (il disco non era collegato quando è partito il container: backup non fatto, docs/48 parte F4).

# -e: un comando che fallisce ferma lo script; -u: una variabile mai assegnata è un errore; -o pipefail: in
# "a | b" conta anche il fallimento di "a" (senza, conterebbe solo "b").
set -euo pipefail

# Ogni file creato da qui in poi è leggibile solo dal proprietario (permessi 600): i backup e le cartelle di lavoro.
umask 077

CARTELLA=/backup
CHIAVE=/data/encryption.key
STATO=/data/backup-stato
# PBKDF2 con 600 000 giri (docs/48, parte D3): trasforma la password in una chiave AES. Cambiarlo renderebbe
# illeggibili i backup già fatti.
ITERAZIONI=600000
# Il "segno" della cartella dei backup (docs/48, parte F4): un file con un numero a caso, scritto nella cartella la
# prima volta. Lo stesso numero, con il nome della cartella sul server (BACKUP_DIR), resta in .data/backup-stato.
SEGNO=.wallettracker-cartella
SEGNO_ATTESO=/data/backup-stato/cartella
: "${WALLETTRACKER_BACKUP_DIR_ON_SERVER:=}"
: "${WALLETTRACKER_BACKUP_PASSWORD:=}"

# La lingua dei messaggi: en per l'inglese, qualsiasi altra cosa (anche niente) per l'italiano.
LINGUA=${WALLETTRACKER_LANGUAGE:-it}
# t ITALIANO INGLESE: la frase nella lingua dei messaggi.
t() { if [ "$LINGUA" = en ]; then printf '%s' "$2"; else printf '%s' "$1"; fi; }

# log ITALIANO INGLESE: una riga con data e ora.
log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $(t "$1" "$2")"; }

# errore CODICE ITALIANO INGLESE: scrive il messaggio ed esce con quel codice.
errore() {
  echo "$(t ERRORE ERROR): $(t "$2" "$3")" >&2
  exit "$1"
}

# La password deve esserci, ed essere lunga almeno 12 caratteri (lo stesso controllo dello script di installazione).
controlla_password() {
  [ ${#WALLETTRACKER_BACKUP_PASSWORD} -ge 12 ] ||
    errore 4 "Manca la password dei backup (WALLETTRACKER_BACKUP_PASSWORD nel .env): ./installa.sh --backup la chiede (docs/48)." \
      "The backup password is missing (WALLETTRACKER_BACKUP_PASSWORD in the .env): ./installa.sh --backup asks for it."
}

# "nome.backup" vuol dire un file della cartella dei backup; un percorso con "/" resta com'è.
percorso() {
  case "$1" in
    */*) echo "$1" ;;
    *) echo "$CARTELLA/$1" ;;
  esac
}

# --- la cartella è quella giusta? (docs/48, parte F4) ----------------------------------------------------------
# Docker collega la cartella dei backup al container quando lo crea, e poi non la guarda più. Se in quel momento il
# disco di rete (NFS, SMB) o il disco USB non era ancora collegato, il container vede la cartella VUOTA che sta
# "sotto", sul disco del server: i backup finirebbero lì, senza che nessuno se ne accorga. Per questo nella cartella
# c'è un segno. Il primo backup lo scrive, e ne tiene una copia in .data (che è sul disco del server, sempre presente):
# da lì in poi, se il segno manca o è un altro, la cartella non è quella di sempre e il backup non si fa.
# Se BACKUP_DIR nel .env è cambiato (--cartella-backup) la cartella nuova è voluta: si ricomincia con lei.
# Risponde 0 se la cartella va bene, 1 se no.
controlla_cartella() {
  local atteso="" nome_atteso="" visto="" riga
  if [ -f "$SEGNO_ATTESO" ]; then
    while IFS= read -r riga; do
      case "$riga" in
        id=*) atteso=${riga#id=} ;;
        nome=*) nome_atteso=${riga#nome=} ;;
      esac
    done <"$SEGNO_ATTESO"
  fi
  [ -f "$CARTELLA/$SEGNO" ] && visto=$(tr -d ' \r\n' <"$CARTELLA/$SEGNO" 2>/dev/null || true)
  if [ -n "$atteso" ] && [ "$nome_atteso" = "$WALLETTRACKER_BACKUP_DIR_ON_SERVER" ]; then
    [ "$visto" = "$atteso" ]
    return
  fi
  # La prima volta (o una cartella nuova, scelta apposta): se il segno c'è già (la cartella di un'installazione di
  # prima) si tiene quello, altrimenti se ne scrive uno. Se non si riesce a scrivere, il backup fallirà comunque.
  if [ -z "$visto" ]; then
    visto=$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')
    printf '%s\n' "$visto" >"$CARTELLA/$SEGNO" 2>/dev/null || return 0
  fi
  mkdir -p "$(dirname "$SEGNO_ATTESO")"
  printf 'id=%s\nnome=%s\n' "$visto" "$WALLETTRACKER_BACKUP_DIR_ON_SERVER" >"$SEGNO_ATTESO.provvisorio"
  mv "$SEGNO_ATTESO.provvisorio" "$SEGNO_ATTESO"
  return 0
}

cartella_sbagliata() {
  errore 7 "La cartella dei backup non è quella di sempre: manca il suo segno ($SEGNO). Di solito vuol dire che il disco (di rete o USB) non era ancora collegato quando è partito WalletTracker. Backup non fatto. Collega il disco e, dal server,  docker compose up -d --force-recreate backend backup   (docs/48, parte F4)." \
    "The backup folder is not the usual one: its mark ($SEGNO) is missing. It usually means the disk (network or USB) was not connected yet when WalletTracker started. Backup not made. Connect the disk and, from the server,  docker compose up -d --force-recreate backend backup"
}

# --- crea -------------------------------------------------------------------------------------------------------
crea() {
  local tipo=${1:-manuale}
  case "$tipo" in
    manuale | automatico | prima-del-ripristino | prima-dell-aggiornamento) ;;
    *) errore 2 "Tipo di backup sconosciuto: $tipo" "Unknown backup type: $tipo" ;;
  esac
  controlla_password
  [ -r "$CHIAVE" ] ||
    errore 2 "Non trovo la chiave di cifratura ($CHIAVE): l'app è mai stata avviata?" \
      "I cannot find the encryption key ($CHIAVE): has the app ever been started?"
  controlla_cartella || cartella_sbagliata

  # 0. Il database ha le tabelle di WalletTracker? L'ultima migrazione di Flyway c'è solo se il backend l'ha preparato.
  #    Un database appena creato, o un altro database, darebbe un backup "vuoto" (pochi kB) che non contiene i tuoi
  #    dati: e con i limiti di "sfoltisci" 14 backup vuoti di fila prenderebbero il posto di 14 buoni. Quindi niente
  #    backup, e nessun backup vecchio tolto (docs/48, parte G4).
  local migrazione
  # Prima: il database risponde? Se no, la domanda qui sotto tornerebbe vuota, e il messaggio sarebbe sbagliato.
  psql -tAc 'SELECT 1' >/dev/null 2>&1 ||
    errore 2 "Non riesco a collegarmi al database ($PGDATABASE): è acceso? Backup non fatto." \
      "I cannot connect to the database ($PGDATABASE): is it running? Backup not made."
  migrazione=$(psql -tAc 'SELECT version FROM flyway_schema_history WHERE success ORDER BY installed_rank DESC LIMIT 1' 2>/dev/null || true)
  [ -n "$migrazione" ] ||
    errore 6 "Il database ($PGDATABASE) non ha le tabelle di WalletTracker: non c'è niente da salvare. Backup non fatto, e i backup di prima restano tutti (docs/48, parte G4)." \
      "The database ($PGDATABASE) does not have the WalletTracker tables: there is nothing to save. Backup not made, and the previous backups all stay."

  local nome lavoro
  nome="wallettracker-$tipo-$(date +%Y%m%d-%H%M%S).backup"
  # Una cartella di lavoro in /tmp (in memoria: docker-compose.yml, tmpfs), cancellata alla fine.
  lavoro=$(mktemp -d)

  # 1. La fotografia del database. pg_dump legge tutto dentro una sola transazione: la copia è coerente anche se
  #    nel frattempo il backend scrive (docs/48, parte C2).
  pg_dump --format=custom --file="$lavoro/database.dump"
  # 2. La chiave di cifratura.
  cp "$CHIAVE" "$lavoro/encryption.key"
  # 3. Il manifesto: serve a te (e al ripristino) per sapere che cosa c'è dentro.
  {
    echo "creato=$(date '+%Y-%m-%d %H:%M:%S %z')"
    echo "tipo=$tipo"
    echo "postgres=$(pg_dump --version)"
    echo "migrazione=$migrazione"
  } >"$lavoro/manifest.txt"
  # 4. Le impronte SHA-256 dei tre file.
  (cd "$lavoro" && sha256sum database.dump encryption.key manifest.txt >SHA256SUMS)

  # 5. Tutto in un archivio (tar), cifrato mentre si scrive (openssl enc). Prima con un nome provvisorio, poi
  #    rinominato: un backup interrotto a metà (corrente che salta) non sembra mai un backup buono.
  tar -C "$lavoro" -cf - database.dump encryption.key manifest.txt SHA256SUMS |
    openssl enc -aes-256-cbc -pbkdf2 -iter "$ITERAZIONI" -md sha256 -salt \
      -pass env:WALLETTRACKER_BACKUP_PASSWORD -out "$CARTELLA/.$nome.in-corso"
  mv "$CARTELLA/.$nome.in-corso" "$CARTELLA/$nome"
  rm -rf "$lavoro"

  # Lo script di installazione legge da questa riga il NOME del file (non la frase, che cambia con la lingua).
  local grandezza
  grandezza=$(du -h "$CARTELLA/$nome" | cut -f1)
  log "Backup creato: $nome ($grandezza)" "Backup created: $nome ($grandezza)"
  sfoltisci "$tipo"
}

# Quanti backup tenere di ogni tipo (docs/48, parte G2). Senza un limite i backup fatti a mano e quelli di prima di un
# aggiornamento crescevano per sempre, e con loro l'elenco della dashboard. Per tenerne uno per sempre: "Scarica".
TIENI_MANUALI=10 # fatti apposta: se ne tengono di più
TIENI_PRIMA=3    # prima di un aggiornamento o di un ripristino: conta l'ultimo; per i più vecchi ci sono gli automatici
quanti_tenere() {
  case "$1" in
    automatico) echo "${BACKUP_KEEP:-14}" ;;
    manuale) echo "$TIENI_MANUALI" ;;
    *) echo "$TIENI_PRIMA" ;;
  esac
}

# Tiene solo gli ultimi backup del tipo $1 (quello appena fatto è il più nuovo, quindi resta sempre). Si fa dopo ogni
# backup, solo per il suo tipo: un aggiornamento non cancella mai un backup fatto a mano, né il contrario.
sfoltisci() {
  local tipo=$1 tieni vecchio
  tieni=$(quanti_tenere "$tipo")
  # I nomi contengono data e ora (20261031-031500): in ordine alfabetico inverso, i più nuovi vengono prima.
  find "$CARTELLA" -maxdepth 1 -name "wallettracker-$tipo-*.backup" | sort -r | tail -n +"$((tieni + 1))" |
    while read -r vecchio; do
      rm -f "$vecchio"
      log "Tolto il backup vecchio ($tipo, se ne tengono $tieni): $(basename "$vecchio")" \
        "Removed the old backup ($tipo, $tieni are kept): $(basename "$vecchio")"
    done
}

# --- apri: decifra e controlla (usato da verifica e da ripristina) ---------------------------------------------
apri() {
  local file=$1 dove=$2
  [ -f "$file" ] ||
    errore 2 "Non trovo il file $file (deve stare nella cartella dei backup)." \
      "I cannot find the file $file (it must be in the backup folder)."
  [ -n "$WALLETTRACKER_BACKUP_PASSWORD" ] || errore 4 "Manca la password dei backup." "The backup password is missing."
  # Con la password sbagliata, di solito openssl se ne accorge subito ("bad decrypt"); in rari casi produce byte
  # senza senso, e allora se ne accorge tar. In tutti e due i casi: codice 3.
  if ! openssl enc -d -aes-256-cbc -pbkdf2 -iter "$ITERAZIONI" -md sha256 \
    -pass env:WALLETTRACKER_BACKUP_PASSWORD -in "$file" -out "$dove/archivio.tar" 2>/dev/null ||
    ! tar -C "$dove" -xf "$dove/archivio.tar" 2>/dev/null; then
    errore 3 "Password sbagliata, oppure il file non è un backup di WalletTracker (o è rovinato)." \
      "Wrong password, or the file is not a WalletTracker backup (or it is damaged)."
  fi
  rm -f "$dove/archivio.tar"
  # Le impronte: se anche un solo byte del database o della chiave fosse cambiato, qui ce ne accorgiamo.
  (cd "$dove" && sha256sum -c SHA256SUMS >/dev/null 2>&1) ||
    errore 5 "Il backup si apre, ma il suo contenuto non corrisponde alle impronte: è rovinato. Usane un altro." \
      "The backup opens, but its content does not match the checksums: it is damaged. Use another one."
}

verifica() {
  local file lavoro
  file=$(percorso "${1:?manca il nome del file - the file name is missing}")
  lavoro=$(mktemp -d)
  apri "$file" "$lavoro"
  log "Il backup $(basename "$file") è integro:" "The backup $(basename "$file") is intact:"
  sed 's/^/    /' "$lavoro/manifest.txt"
  rm -rf "$lavoro"
}

# --- ripristina ------------------------------------------------------------------------------------------------
# Chi lo chiama (lo script di installazione) ha già fermato il backend e il backup automatico, e fatto una copia di
# sicurezza: qui il database deve essere fermo.
ripristina() {
  local file lavoro
  file=$(percorso "${1:?manca il nome del file - the file name is missing}")
  lavoro=$(mktemp -d)

  # 1. Prima si apre e si controlla tutto: se il backup non va, non si è ancora toccato niente.
  apri "$file" "$lavoro"
  log "Backup integro. Dentro:" "Backup intact. Inside:"
  sed 's/^/    /' "$lavoro/manifest.txt"

  # 2. Il database: via tutto quello che c'è (lo schema "public", con tabelle, dati e la storia di Flyway), poi
  #    pg_restore ricarica il backup. --no-owner: le tabelle appartengono all'utente che ripristina, anche se il
  #    backup arriva da un'installazione con un nome utente diverso.
  log "Svuoto il database e ci carico il backup..." "Emptying the database and loading the backup into it..."
  psql -q -v ON_ERROR_STOP=1 -c 'DROP SCHEMA public CASCADE' -c 'CREATE SCHEMA public'
  if ! pg_restore --no-owner --exit-on-error --dbname="$PGDATABASE" "$lavoro/database.dump"; then
    errore 2 "Il caricamento si è fermato a metà: il database è incompleto. Rilancia il ripristino; i dati di prima sono nel backup \"prima-del-ripristino\"." \
      "The loading stopped halfway: the database is incomplete. Run the restore again; the previous data is in the \"prima-del-ripristino\" backup."
  fi

  # 3. La chiave di cifratura: quella del backup, perché è quella con cui sono cifrati i segreti del database
  #    appena caricato. Se era diversa, la vecchia resta accanto, con un altro nome (non si butta mai una chiave).
  if ! cmp -s "$lavoro/encryption.key" "$CHIAVE" 2>/dev/null; then
    if [ -f "$CHIAVE" ]; then
      cp "$CHIAVE" "$CHIAVE.prima-del-ripristino-$(date +%Y%m%d-%H%M%S)"
    fi
    cat "$lavoro/encryption.key" >"$CHIAVE"
    log "Chiave di cifratura rimessa com'era nel backup (quella di prima è accanto, in .data)." \
      "Encryption key put back as it was in the backup (the previous one is next to it, in .data)."
  fi
  rm -rf "$lavoro"
  log "Ripristino completato." "Restore completed."
}

# --- automatico ------------------------------------------------------------------------------------------------
# Resta acceso. Ogni 5 secondi controlla due cose:
#   - la dashboard ha chiesto un backup (il file "richiesta")? Allora lo fa;
#   - è passata l'ora del backup, e oggi non ce n'è ancora uno automatico? Allora lo fa. Così, se alle 03:15 il
#     computer era spento, il backup del giorno si fa appena si riaccende.
# E scrive lo stato per la dashboard (scrivi_stato).

IN_CORSO=""
ERRORE=""
ERRORE_QUANDO=""

# Lo stato, in un file di righe "nome=valore" (come il manifesto). Prima un file provvisorio, poi rinominato: il
# backend non legge mai un file scritto a metà. I tempi sono in secondi dal 1970 (date +%s): facili da confrontare.
scrivi_stato() {
  local automatico=spento
  [ ${#WALLETTRACKER_BACKUP_PASSWORD} -ge 12 ] && automatico=acceso
  {
    echo "aggiornato=$(date +%s)"
    echo "automatico=$automatico"
    echo "ora=$ORA"
    echo "tieni=${BACKUP_KEEP:-14}"
    echo "tieni-manuali=$TIENI_MANUALI"
    echo "tieni-prima=$TIENI_PRIMA"
    echo "in-corso=$IN_CORSO"
    echo "errore-quando=$ERRORE_QUANDO"
    echo "errore-codice=$ERRORE"
  } >"$STATO/.stato.provvisorio"
  mv "$STATO/.stato.provvisorio" "$STATO/stato.txt"
  ULTIMO_STATO=$(date +%s)
}

# Un backup del tipo $1, con lo stato aggiornato prima e dopo. Tra parentesi: in un sotto-processo, così un errore
# (che fa "exit") non spegne il ciclo. Alla dashboard va un CODICE, uno dei tre qui sotto: mai il testo di un
# programma, che potrebbe contenere dettagli interni, e mai una frase, che sarebbe in una lingua sola. La frase di
# ogni codice è nel catalogo del backend (messages.properties, backup.error.*): BackupService.
esegui() {
  local codice=0
  IN_CORSO=$(date +%s)
  scrivi_stato
  (crea "$1") || codice=$?
  IN_CORSO=""
  if [ "$codice" = 0 ]; then
    ERRORE=""
    ERRORE_QUANDO=""
  else
    ERRORE_QUANDO=$(date +%s)
    if [ "$codice" = 4 ]; then
      # frase: Manca la password dei backup: dal server, lancia lo script di installazione con -Backup (docs/48).
      ERRORE=password-mancante
    elif [ "$codice" = 7 ]; then
      # frase: La cartella dei backup non è quella di sempre: il disco non era collegato quando è partita l'app ...
      ERRORE=cartella-diversa
    elif [ "$codice" = 6 ]; then
      # frase: Backup non fatto: il database non ha ancora i dati di WalletTracker. I backup di prima restano tutti (docs/48, parte G4).
      ERRORE=database-vuoto
    else
      # frase: Backup non riuscito: dal server, guarda i log con  docker compose logs backup
      ERRORE=non-riuscito
    fi
  fi
  scrivi_stato
  return "$codice"
}

# Il controllo della cartella nel ciclo: solo quando la password c'è (senza, il segno non serve ancora).
controlla_cartella_ora() {
  [ ${#WALLETTRACKER_BACKUP_PASSWORD} -ge 12 ] || return 0
  if controlla_cartella; then
    if [ "$ERRORE" = cartella-diversa ]; then
      ERRORE=""
      ERRORE_QUANDO=""
      log "La cartella dei backup è di nuovo quella di sempre." "The backup folder is the usual one again."
    fi
  elif [ "$ERRORE" != cartella-diversa ]; then
    ERRORE=cartella-diversa
    ERRORE_QUANDO=$(date +%s)
    log "ATTENZIONE: la cartella dei backup non è quella di sempre (manca il segno $SEGNO): il disco non era collegato quando è partito il container? Niente backup finché non torna (docs/48, parte F4)." \
      "WARNING: the backup folder is not the usual one (the mark $SEGNO is missing): was the disk not connected when the container started? No backups until it is back."
  fi
}

automatico() {
  ORA=${BACKUP_TIME:-03:15}
  local avvisato=false soglia adesso oggi riprova_dopo=0
  [[ "$ORA" =~ ^([01][0-9]|2[0-3]):[0-5][0-9]$ ]] ||
    errore 2 "BACKUP_TIME deve essere un'ora come 03:15 (è \"$ORA\")." "BACKUP_TIME must be a time like 03:15 (it is \"$ORA\")."
  # "03:15" diventa il numero 315 (10# vuol dire "in base 10": senza, "0315" sarebbe letto come un numero ottale).
  soglia=$((10#${ORA/:/}))
  # docker stop manda il segnale TERM: usciamo subito, invece di farci aspettare 10 secondi e poi chiudere a forza.
  trap 'exit 0' TERM INT
  mkdir -p "$STATO"
  # Una richiesta rimasta da prima (il container era spento) non vale più: chi l'ha fatta non sta più aspettando.
  rm -f "$STATO/richiesta"
  controlla_cartella_ora
  scrivi_stato
  log "Backup automatico: uno al giorno, dalle $ORA; tengo gli ultimi ${BACKUP_KEEP:-14} (cartella del .env: BACKUP_DIR)." \
    "Automatic backup: one a day, from $ORA; I keep the last ${BACKUP_KEEP:-14} (folder of the .env: BACKUP_DIR)."
  while true; do
    if [ -f "$STATO/richiesta" ]; then
      rm -f "$STATO/richiesta"
      log "Backup chiesto dalla dashboard." "Backup requested from the dashboard."
      esegui manuale || true
    fi
    if [ ${#WALLETTRACKER_BACKUP_PASSWORD} -lt 12 ]; then
      if [ "$avvisato" = false ]; then
        log "Backup automatico SPENTO: manca la password. Per accenderlo: ./installa.sh --backup (docs/48)." \
          "Automatic backup OFF: the password is missing. To turn it on: ./installa.sh --backup"
        avvisato=true
      fi
    elif [ ! -r "$CHIAVE" ]; then
      # Alla prima installazione questo container parte insieme al backend, che crea la chiave di cifratura solo
      # quando è avviato: si aspetta lei, invece di fallire (e riprovare dopo mezz'ora).
      :
    else
      adesso=$((10#$(date +%H%M)))
      oggi=$(date +%Y%m%d)
      if [ "$adesso" -ge "$soglia" ] && [ "$(date +%s)" -ge "$riprova_dopo" ] &&
        [ -z "$(find "$CARTELLA" -maxdepth 1 -name "wallettracker-automatico-$oggi-*.backup" | head -n 1)" ]; then
        if ! esegui automatico; then
          log "Backup automatico non riuscito: riprovo tra mezz'ora." "Automatic backup failed: I try again in half an hour."
          riprova_dopo=$(($(date +%s) + 1800))
        fi
      fi
    fi
    # Lo stato almeno ogni minuto: "aggiornato" dice alla dashboard che il servizio è acceso. E ogni volta anche la
    # cartella: l'avviso arriva subito, non alle 03:15 della notte dopo; e sparisce quando il disco torna.
    if [ $(($(date +%s) - ULTIMO_STATO)) -ge 60 ]; then
      controlla_cartella_ora
      scrivi_stato
    fi
    # "sleep &" e "wait": durante l'attesa il segnale TERM arriva subito (con un sleep normale aspetterebbe la fine).
    sleep 5 &
    wait $!
  done
}

case "${1:-automatico}" in
  automatico) automatico ;;
  crea) crea "${2:-manuale}" ;;
  verifica) verifica "${2:-}" ;;
  ripristina) ripristina "${2:-}" ;;
  *) errore 2 "Comando sconosciuto: $1 (automatico, crea, verifica, ripristina)" "Unknown command: $1 (automatico, crea, verifica, ripristina)" ;;
esac
