package it.wallettracker.backup;

import static it.wallettracker.message.TestMessages.says;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.FileTime;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Locale;

import it.wallettracker.message.Message;
import it.wallettracker.message.TestMessages;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.web.server.ResponseStatusException;

/** Le regole dei backup nella dashboard (docs/48, parte Q): cartelle temporanee e un orologio fermo, niente Spring. */
class BackupServiceTest {

    private static final Instant NOW = Instant.parse("2026-10-31T10:00:00Z");

    @TempDir
    Path root;

    private Path backups;
    private Path state;
    private BackupService service;

    @BeforeEach
    void setUp() throws IOException {
        backups = Files.createDirectory(root.resolve("backup"));
        state = root.resolve("backup-stato");
        service = new BackupService(new BackupProperties(backups.toString(), state.toString(), "D:/Backup/WalletTracker"),
                Clock.fixed(NOW, ZoneOffset.UTC));
    }

    /** Lo stato come lo scrive il container: aggiornato "secondsAgo" secondi fa, automatico acceso o spento. */
    private void writeState(long secondsAgo, boolean automatic, String extra) throws IOException {
        Files.createDirectories(state);
        Files.writeString(state.resolve("stato.txt"), "aggiornato=" + NOW.minusSeconds(secondsAgo).getEpochSecond()
                + "\nautomatico=" + (automatic ? "acceso" : "spento") + "\nora=03:15\ntieni=14\ntieni-manuali=10\ntieni-prima=3\n"
                + extra);
    }

    private Path backup(String name, Duration age) throws IOException {
        Path file = Files.writeString(backups.resolve(name), "Salted__finto");
        Files.setLastModifiedTime(file, FileTime.from(NOW.minus(age)));
        return file;
    }

    @Test
    void withoutTheBackupContainerTheBackupsAreNotAvailable() {
        BackupService.Status status = service.status();

        assertThat(status.available()).isFalse();
        assertThat(status.attention()).isFalse(); // in sviluppo, senza Docker, niente avviso
    }

    @Test
    void aRecentBackupWithTheServiceRunningNeedsNoAttention() throws IOException {
        writeState(30, true, "in-corso=\nerrore-quando=\nerrore=\n");
        backup("wallettracker-automatico-20261031-031500.backup", Duration.ofHours(7));
        backup("wallettracker-manuale-20261030-101500.backup", Duration.ofDays(1));
        // Non sono backup: un file provvisorio, un nome sbagliato, un altro file.
        Files.writeString(backups.resolve(".wallettracker-manuale-20261031-095900.backup.in-corso"), "x");
        Files.writeString(backups.resolve("wallettracker-manuale-1.backup"), "x");
        Files.writeString(backups.resolve("appunti.txt"), "x");

        BackupService.Status status = service.status();

        assertThat(status.available()).isTrue();
        assertThat(status.serviceRunning()).isTrue();
        assertThat(status.automaticEnabled()).isTrue();
        assertThat(status.backupTime()).isEqualTo("03:15");
        assertThat(status.keep()).isEqualTo(14);
        assertThat(status.keepManual()).isEqualTo(10); // quanti se ne tengono di ogni tipo: la dashboard lo dice
        assertThat(status.keepBefore()).isEqualTo(3);
        assertThat(status.backups()).extracting(BackupService.BackupFile::name)
                .containsExactly("wallettracker-automatico-20261031-031500.backup",
                        "wallettracker-manuale-20261030-101500.backup");
        assertThat(status.backups().getFirst().type()).isEqualTo("automatico");
        assertThat(status.lastSuccessAt()).isEqualTo(NOW.minus(Duration.ofHours(7)));
        assertThat(status.attention()).isFalse();
        assertThat(status.serverDirectory()).isEqualTo("D:/Backup/WalletTracker"); // BACKUP_DIR, da mostrare
    }

    @Test
    void withoutBackupDirTheBackupsAreInTheDefaultFolder() throws IOException {
        writeState(30, true, "");
        BackupService standard = new BackupService(new BackupProperties(backups.toString(), state.toString(), " "),
                Clock.fixed(NOW, ZoneOffset.UTC));

        assertThat(standard.status().serverDirectory()).isNull(); // la dashboard dice "la cartella backup"
        // Invio alla domanda dello script scrive quella di serie nel .env: per la dashboard è la stessa cosa.
        assertThat(BackupService.onServer("./backup")).isNull();
        assertThat(BackupService.onServer(".\\backup")).isNull();
        assertThat(BackupService.onServer("D:/Backup/WalletTracker")).isEqualTo("D:/Backup/WalletTracker");
    }

    @Test
    void attentionWhenTheServiceIsOffTheAutomaticBackupIsOffTheLastBackupIsOldOrTheLastOneFailed() throws IOException {
        backup("wallettracker-automatico-20261031-031500.backup", Duration.ofHours(7));

        writeState(240, true, ""); // 4 minuti senza aggiornare: il container è spento
        assertThat(service.status().serviceRunning()).isFalse();
        assertThat(service.status().attention()).isTrue();

        writeState(30, false, ""); // nessuna password
        assertThat(service.status().attention()).isTrue();

        // Il container scrive un codice, non una frase: la frase è nel catalogo, in ogni lingua.
        writeState(30, true, "errore-quando=" + NOW.minusSeconds(60).getEpochSecond() + "\nerrore-codice=non-riuscito\n");
        BackupService.Status failed = service.status();
        assertThat(failed.attention()).isTrue();
        assertThat(failed.lastError()).isEqualTo(Message.of("backup.error.failed"));
        assertThat(TestMessages.text(failed.lastError())).startsWith("Backup non riuscito");
        assertThat(TestMessages.messages().text(failed.lastError(), Locale.ENGLISH)).startsWith("Backup failed");
        writeState(30, true, "errore-quando=" + NOW.minusSeconds(60).getEpochSecond() + "\nerrore-codice=database-vuoto\n");
        assertThat(service.status().lastError()).isEqualTo(Message.of("backup.error.empty-database"));
        writeState(30, true, "errore-quando=" + NOW.minusSeconds(60).getEpochSecond() + "\nerrore-codice=password-mancante\n");
        assertThat(service.status().lastError()).isEqualTo(Message.of("backup.no-password"));
        // Un codice di una versione più nuova, che questo backend non conosce: resta un backup non riuscito.
        writeState(30, true, "errore-quando=" + NOW.minusSeconds(60).getEpochSecond() + "\nerrore-codice=mai-visto\n");
        assertThat(service.status().lastError()).isEqualTo(Message.of("backup.error.failed"));
        // La frase di un container di prima delle lingue si mostra com'è.
        writeState(30, true, "errore-quando=" + NOW.minusSeconds(60).getEpochSecond()
                + "\nerrore=Backup non riuscito: dal server, guarda i log\n");
        assertThat(TestMessages.text(service.status().lastError())).isEqualTo("Backup non riuscito: dal server, guarda i log");

        // Un errore più vecchio dell'ultimo backup riuscito non conta più.
        writeState(30, true, "errore-quando=" + NOW.minus(Duration.ofDays(1)).getEpochSecond()
                + "\nerrore-codice=non-riuscito\n");
        assertThat(service.status().attention()).isFalse();
        assertThat(service.status().lastError()).isNull();

        Files.setLastModifiedTime(backups.resolve("wallettracker-automatico-20261031-031500.backup"),
                FileTime.from(NOW.minus(Duration.ofDays(3))));
        assertThat(service.status().attention()).isTrue(); // più di due giorni fa
    }

    @Test
    void theBackendSaysWhenItSeesAFolderWithoutTheUsualMark() throws IOException {
        writeState(30, true, "");
        backup("wallettracker-automatico-20261031-031500.backup", Duration.ofHours(7));
        // Prima che il container scriva il segno: nessun controllo.
        assertThat(service.status().attention()).isFalse();

        // Il container ha scritto il segno, nella cartella e in backup-stato, con il nome della cartella sul server.
        Files.writeString(backups.resolve(".wallettracker-cartella"), "abc123\n");
        Files.writeString(state.resolve("cartella"), "id=abc123\nnome=D:/Backup/WalletTracker\n");
        assertThat(service.status().attention()).isFalse();
        assertThat(service.status().lastError()).isNull();

        // Il disco non era collegato quando è partito il backend: la cartella che vede è un'altra, senza segno.
        Files.delete(backups.resolve(".wallettracker-cartella"));
        BackupService.Status wrong = service.status();
        assertThat(wrong.attention()).isTrue();
        assertThat(wrong.lastError()).isEqualTo(Message.of("backup.error.wrong-folder"));
        assertThat(TestMessages.text(wrong.lastError())).startsWith("La cartella dei backup non è quella di sempre");
        assertThat(TestMessages.messages().text(wrong.lastError(), Locale.ENGLISH))
                .startsWith("The backup folder is not the usual one");

        // Un segno diverso è un'altra cartella anche lui.
        Files.writeString(backups.resolve(".wallettracker-cartella"), "zzz999\n");
        assertThat(service.status().lastError()).isEqualTo(Message.of("backup.error.wrong-folder"));

        // BACKUP_DIR cambiato (--cartella-backup): la cartella nuova è voluta, il segno nuovo lo scrive il container.
        Files.writeString(state.resolve("cartella"), "id=abc123\nnome=/mnt/vecchio-disco\n");
        assertThat(service.status().attention()).isFalse();

        // Lo stesso avviso quando se ne accorge il container (il suo codice).
        writeState(30, true, "errore-quando=" + NOW.minusSeconds(60).getEpochSecond() + "\nerrore-codice=cartella-diversa\n");
        assertThat(service.status().lastError()).isEqualTo(Message.of("backup.error.wrong-folder"));
    }

    @Test
    void aBackupIsRequestedOnlyOnceAndOnlyIfTheServiceCanDoIt() throws IOException {
        writeState(240, true, "");
        assertThatThrownBy(service::requestBackup).isInstanceOf(ResponseStatusException.class)
                .satisfies(says("non risponde"));

        writeState(30, false, "");
        assertThatThrownBy(service::requestBackup).isInstanceOf(ResponseStatusException.class)
                .satisfies(says("Manca la password"));

        writeState(30, true, "in-corso=\n");
        service.requestBackup();
        assertThat(state.resolve("richiesta")).exists();
        assertThat(service.status().inProgress()).isTrue();
        assertThatThrownBy(service::requestBackup).isInstanceOf(ResponseStatusException.class)
                .satisfies(says("già in corso"));
    }

    @Test
    void onlyARealBackupInsideTheFolderCanBeDownloaded() throws IOException {
        Path good = backup("wallettracker-manuale-20261031-101500.backup", Duration.ZERO);
        Files.writeString(root.resolve("segreto.txt"), "non uscire di qui");

        assertThat(service.file("wallettracker-manuale-20261031-101500.backup")).isEqualTo(good.normalize());
        for (String name : new String[] {"../segreto.txt", "segreto.txt", "wallettracker-manuale-20261031-999999.backup",
                "../backup/wallettracker-manuale-20261031-101500.backup", ".wallettracker-manuale-20261031-101500.backup"}) {
            assertThatThrownBy(() -> service.file(name)).as(name).isInstanceOf(ResponseStatusException.class)
                    .satisfies(says("non trovato"));
        }
    }
}
