package it.wallettracker.backup;

import java.io.IOException;
import java.nio.file.FileAlreadyExistsException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;

import it.wallettracker.message.ApiException;
import it.wallettracker.message.Message;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

/**
 * I backup visti dalla dashboard (Fase 4, passo 5: docs/48, parte Q).
 *
 * <p>I backup li fa <b>solo</b> il container "backup" (docker/backup). Il backend non comanda Docker (dargli il
 * "socket" di Docker vorrebbe dire dargli il controllo del server) e la cartella dei backup la vede in sola lettura.
 * Si parlano con due file, in una cartella che vedono tutti e due ({@code .data/backup-stato}):
 * <ul>
 *   <li>{@code stato.txt}, scritto dal container: backup automatico acceso o spento, un backup in corso, l'ultimo
 *       errore, e {@code aggiornato}, rinnovato almeno ogni minuto (se è vecchio, il container è spento);</li>
 *   <li>{@code richiesta}, scritto da qui ("fai un backup adesso"): il container lo vede entro 5 secondi.</li>
 * </ul>
 */
@Service
public class BackupService {

    private static final Logger log = LoggerFactory.getLogger(BackupService.class);

    /**
     * Il nome di un backup, esattamente come lo scrive il container. Serve due volte: per elencare solo i backup (e
     * non i file provvisori o altro) e per lo scaricamento, dove un nome che non torna non apre niente (niente
     * "../" verso altre cartelle).
     */
    static final Pattern NAME = Pattern.compile("wallettracker-(manuale|automatico|prima-del-ripristino|prima-dell-aggiornamento)-\\d{8}-\\d{6}\\.backup");

    /** Il container rinnova lo stato almeno ogni minuto: tre minuti senza vuol dire che è spento. */
    static final Duration ALIVE = Duration.ofMinutes(3);
    /** Oltre due giorni senza un backup riuscito, la dashboard avvisa. */
    static final Duration TOO_OLD = Duration.ofHours(48);
    /** Quanti backup elencare al massimo (i più nuovi). */
    static final int LISTED = 30;

    static final String STATE_FILE = "stato.txt";
    static final String REQUEST_FILE = "richiesta";
    /**
     * Il "segno" della cartella dei backup (docs/48, parte F4): lo scrive il container nella cartella, con una copia in
     * {@code backup-stato/cartella} insieme al nome della cartella sul server.
     */
    static final String MARK_FILE = ".wallettracker-cartella";
    static final String EXPECTED_MARK_FILE = "cartella";

    private final Path directory;
    private final Path stateDirectory;
    private final Clock clock;
    /** La cartella dei backup come si chiama sul server (BACKUP_DIR), o null per quella di serie (docs/48, parte F). */
    private final String serverDirectory;
    /** BACKUP_DIR così com'è nel .env ("" se manca): lo stesso nome che il container scrive accanto al segno. */
    private final String rawServerDirectory;

    public BackupService(BackupProperties properties, Clock clock) {
        this.directory = Path.of(properties.directory());
        this.stateDirectory = Path.of(properties.stateDirectory());
        this.serverDirectory = onServer(properties.serverDirectory());
        this.rawServerDirectory = properties.serverDirectory() == null ? "" : properties.serverDirectory().trim();
        this.clock = clock;
    }

    /**
     * Un file di backup.
     *
     * @param type      manuale, automatico, prima-del-ripristino o prima-dell-aggiornamento
     * @param createdAt quando è stato scritto (la data del file)
     */
    public record BackupFile(String name, String type, Instant createdAt, long sizeBytes) {
    }

    /**
     * La cartella dei backup come la mostra la dashboard: null per quella di serie ("./backup", che lo script scrive
     * nel .env quando si preme solo Invio, o nessuna), altrimenti il percorso scelto (docs/48, parte F).
     */
    static String onServer(String backupDir) {
        String value = blankToNull(backupDir);
        if (value == null) {
            return null;
        }
        String normalized = value.replace('\\', '/');
        return normalized.equals("./backup") || normalized.equals("backup") ? null : value;
    }

    /**
     * Lo stato dei backup, per la pagina Impostazioni e per l'avviso in cima all'app.
     *
     * @param available        il container "backup" c'è (l'app è installata con Docker): senza, il resto non conta
     * @param serviceRunning   il container ha rinnovato lo stato da poco
     * @param automaticEnabled la password dei backup c'è: il backup di ogni notte è acceso
     * @param keep             quanti backup automatici si tengono (BACKUP_KEEP, di serie 14)
     * @param keepManual       quanti backup fatti a mano si tengono (10), 0 se il container non lo dice
     * @param keepBefore       quanti backup di prima di un aggiornamento, o di un ripristino, si tengono (3)
     * @param inProgress       un backup chiesto o in corso
     * @param lastError        l'ultimo errore, se è più recente dell'ultimo backup riuscito: alla dashboard arriva
     *                         come frase, nella lingua della richiesta
     * @param lastSuccessAt    il backup più nuovo (null se non ce n'è nessuno)
     * @param attention        c'è qualcosa da sistemare: la dashboard mostra un avviso
     * @param canDownload      la richiesta arriva dal server: i backup si possono scaricare
     * @param serverDirectory  dove sono i backup sul server (BACKUP_DIR), o null per la cartella "backup" di
     *                         WalletTracker: la dashboard lo mostra, in sola lettura (si cambia con lo script)
     */
    public record Status(boolean available, boolean serviceRunning, boolean automaticEnabled, String backupTime,
            int keep, int keepManual, int keepBefore, boolean inProgress, Instant lastErrorAt, Message lastError,
            Instant lastSuccessAt, boolean attention, List<BackupFile> backups, boolean canDownload,
            String serverDirectory) {

        Status withCanDownload(boolean value) {
            return new Status(available, serviceRunning, automaticEnabled, backupTime, keep, keepManual, keepBefore,
                    inProgress, lastErrorAt, lastError, lastSuccessAt, attention, backups, value, serverDirectory);
        }
    }

    public Status status() {
        if (!Files.isDirectory(stateDirectory)) {
            return new Status(false, false, false, null, 0, 0, 0, false, null, null, null, false, List.of(), false,
                    null);
        }
        Instant now = clock.instant();
        Map<String, String> state = readState();
        Instant updated = epoch(state.get("aggiornato"));
        boolean running = updated != null && Duration.between(updated, now).compareTo(ALIVE) < 0;
        boolean automatic = "acceso".equals(state.get("automatico"));
        boolean inProgress = Files.exists(stateDirectory.resolve(REQUEST_FILE))
                || (running && !state.getOrDefault("in-corso", "").isEmpty());
        Instant errorAt = epoch(state.get("errore-quando"));
        Message error = lastError(state);
        // La cartella che vede il backend non è quella di sempre (docs/48, parte F4): l'elenco qui sotto sarebbe
        // quello sbagliato, quindi lo si dice, anche se il container dei backup la vede giusta.
        boolean wrongFolder = wrongFolder();
        if (wrongFolder) {
            error = Message.of("backup.error.wrong-folder");
            errorAt = errorAt != null ? errorAt : now;
        }

        List<BackupFile> backups = list();
        Instant lastSuccess = backups.isEmpty() ? null : backups.getFirst().createdAt();
        boolean errorAfterSuccess = wrongFolder
                || errorAt != null && (lastSuccess == null || errorAt.isAfter(lastSuccess));
        boolean attention = !running || !automatic || lastSuccess == null
                || Duration.between(lastSuccess, now).compareTo(TOO_OLD) > 0 || errorAfterSuccess;
        int keep = parseInt(state.get("tieni"));
        return new Status(true, running, automatic, blankToNull(state.get("ora")), keep,
                parseInt(state.get("tieni-manuali")), parseInt(state.get("tieni-prima")), inProgress,
                errorAfterSuccess ? errorAt : null, errorAfterSuccess ? error : null, lastSuccess, attention, backups,
                false, serverDirectory);
    }

    /**
     * L'ultimo errore del container. Il container scrive un <b>codice</b> ({@code errore-codice}), non una frase: lui
     * parla la lingua dello script di installazione, la dashboard quella dell'app, e non è detto che coincidano
     * (docs/lingue-3-installazione.md). La frase di ogni codice è nel catalogo.
     */
    private static Message lastError(Map<String, String> state) {
        String code = state.getOrDefault("errore-codice", "").trim();
        return switch (code) {
            // messaggio: Manca la password dei backup: dal server, lancia lo script di installazione con -Backup
            //            (docs/48).
            case "password-mancante" -> Message.of("backup.no-password");
            // messaggio: Backup non fatto: il database non ha ancora i dati di WalletTracker. I backup di prima
            //            restano tutti (docs/48, parte G4).
            case "database-vuoto" -> Message.of("backup.error.empty-database");
            // messaggio: Backup non riuscito: dal server, guarda i log con  docker compose logs backup
            case "non-riuscito" -> Message.of("backup.error.failed");
            // messaggio: La cartella dei backup non è quella di sempre: probabilmente il disco ... (docs/48, parte F4).
            case "cartella-diversa" -> Message.of("backup.error.wrong-folder");
            default -> {
                // Un container di prima delle lingue (per pochi secondi, durante un aggiornamento) scrive ancora la
                // frase, in italiano, nella riga "errore": la si mostra così com'è.
                String text = blankToNull(state.get("errore"));
                if (text != null) {
                    yield Message.verbatim(text);
                }
                // Un codice che questo backend non conosce: comunque un backup non riuscito.
                yield code.isEmpty() ? null : Message.of("backup.error.failed");
            }
        };
    }

    /**
     * "Fai un backup adesso": scrive la richiesta per il container. Rifiutata se il container è spento, se manca la
     * password (il backup non potrebbe essere cifrato) o se un backup è già chiesto o in corso.
     */
    public void requestBackup() {
        Status status = status();
        if (!status.available() || !status.serviceRunning()) {
            // messaggio: Il servizio dei backup non risponde: dal server, controlla con  docker compose ps
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "backup.service-down");
        }
        if (!status.automaticEnabled()) {
            // messaggio: Manca la password dei backup: dal server, lancia lo script di installazione con -Backup
            //            (docs/48).
            throw new ApiException(HttpStatus.CONFLICT, "backup.no-password");
        }
        if (status.inProgress()) {
            // messaggio: Un backup è già in corso: aspetta che finisca.
            throw new ApiException(HttpStatus.CONFLICT, "backup.in-progress");
        }
        try {
            // createFile fallisce se il file c'è già: due richieste nello stesso istante ne scrivono una sola.
            Files.createFile(stateDirectory.resolve(REQUEST_FILE));
            log.info("Backup chiesto dalla dashboard.");
        } catch (FileAlreadyExistsException e) {
            // messaggio: Un backup è già in corso: aspetta che finisca.
            throw new ApiException(HttpStatus.CONFLICT, "backup.in-progress");
        } catch (IOException e) {
            log.warn("Non riesco a scrivere la richiesta di backup in {}", stateDirectory, e);
            // messaggio: Non riesco a chiedere il backup.
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "backup.request-failed");
        }
    }

    /**
     * Il file di un backup, da scaricare. Solo un nome di backup valido, e solo dentro la cartella dei backup: con
     * qualunque altro nome (per esempio "../.env") la risposta è 404, come per un backup che non c'è.
     */
    public Path file(String name) {
        Path file = directory.resolve(name).normalize();
        if (!NAME.matcher(name).matches() || !directory.normalize().equals(file.getParent())
                || !Files.isRegularFile(file)) {
            // messaggio: Backup non trovato.
            throw new ApiException(HttpStatus.NOT_FOUND, "backup.not-found");
        }
        return file;
    }

    /** I backup della cartella, dal più nuovo, al massimo {@value #LISTED}. */
    List<BackupFile> list() {
        if (!Files.isDirectory(directory)) {
            return List.of();
        }
        try (Stream<Path> files = Files.list(directory)) {
            return files.map(this::backupFile)
                    .filter(file -> file != null)
                    .sorted(Comparator.comparing(BackupFile::createdAt).reversed())
                    .limit(LISTED)
                    .toList();
        } catch (IOException e) {
            log.warn("Non riesco a leggere la cartella dei backup {}", directory, e);
            return List.of();
        }
    }

    private BackupFile backupFile(Path path) {
        String name = path.getFileName().toString();
        Matcher matcher = NAME.matcher(name);
        if (!matcher.matches() || !Files.isRegularFile(path)) {
            return null;
        }
        try {
            return new BackupFile(name, matcher.group(1), Files.getLastModifiedTime(path).toInstant(),
                    Files.size(path));
        } catch (IOException e) {
            return null;
        }
    }

    /**
     * La cartella dei backup che vede il backend non ha il segno atteso (docs/48, parte F4). Docker collega la cartella
     * quando crea il container: se il disco (di rete o USB) non era ancora collegato, il backend vede la cartella vuota
     * che sta sotto, sul disco del server. Falso finché il container non ha scritto il segno, e quando la cartella del
     * .env è cambiata (allora il segno nuovo lo scrive il container, al prossimo giro).
     */
    boolean wrongFolder() {
        Map<String, String> expected = readLines(stateDirectory.resolve(EXPECTED_MARK_FILE));
        String id = blankToNull(expected.get("id"));
        if (id == null || !rawServerDirectory.equals(expected.getOrDefault("nome", ""))) {
            return false;
        }
        Path mark = directory.resolve(MARK_FILE);
        try {
            return !Files.isRegularFile(mark) || !id.equals(Files.readString(mark).trim());
        } catch (IOException e) {
            log.warn("Non riesco a leggere il segno della cartella dei backup {}", mark, e);
            return true;
        }
    }

    /** Le righe "nome=valore" di stato.txt; vuoto se il file non c'è (il container non è mai partito). */
    private Map<String, String> readState() {
        return readLines(stateDirectory.resolve(STATE_FILE));
    }

    /** Le righe "nome=valore" di un file scritto dal container; vuoto se il file non c'è. */
    private static Map<String, String> readLines(Path file) {
        Map<String, String> state = new HashMap<>();
        if (!Files.isRegularFile(file)) {
            return state;
        }
        try {
            for (String line : Files.readAllLines(file)) {
                int equals = line.indexOf('=');
                if (equals > 0) {
                    state.put(line.substring(0, equals), line.substring(equals + 1).trim());
                }
            }
        } catch (IOException e) {
            log.warn("Non riesco a leggere lo stato dei backup {}", file, e);
        }
        return state;
    }

    /** Secondi dal 1970 (date +%s), come li scrive il container; null se manca o non è un numero. */
    private static Instant epoch(String value) {
        try {
            return value == null || value.isBlank() ? null : Instant.ofEpochSecond(Long.parseLong(value));
        } catch (NumberFormatException e) {
            return null;
        }
    }

    private static int parseInt(String value) {
        try {
            return value == null ? 0 : Integer.parseInt(value);
        } catch (NumberFormatException e) {
            return 0;
        }
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value;
    }
}
