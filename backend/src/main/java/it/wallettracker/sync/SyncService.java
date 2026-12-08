package it.wallettracker.sync;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

import it.wallettracker.account.Account;
import it.wallettracker.account.AccountRepository;
import it.wallettracker.account.AccountRole;
import it.wallettracker.account.BalanceCheckService;
import it.wallettracker.account.BalanceSource;
import it.wallettracker.bank.enablebanking.EnableBankingApi.Balance;
import it.wallettracker.bank.enablebanking.EnableBankingClient;
import it.wallettracker.bank.enablebanking.PsuHeaders;
import it.wallettracker.classification.ClassificationService;
import it.wallettracker.connection.BankConnection;
import it.wallettracker.connection.ConnectionService;
import it.wallettracker.logo.LogoService;
import it.wallettracker.message.Message;
import it.wallettracker.transaction.BankTransactionRepository;
import it.wallettracker.transaction.TransactionImportService;
import it.wallettracker.transaction.TransactionImportService.ImportResult;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;

/**
 * La sincronizzazione: importa i movimenti dei conti e li classifica, ricordando per ogni conto
 * quando è stato aggiornato l'ultima volta e con quale esito.
 *
 * <p>Ci sono due modi di usarla:
 * <ul>
 *   <li>{@link #syncAccount}: aggiorna <b>un</b> conto, subito. La usa il programma della Fase 0 (e nella
 *       Fase 2 il pulsante "Aggiorna ora"), con l'utente presente e quindi con gli header PSU;</li>
 *   <li>{@link #syncAllInBackground}: aggiorna tutti i conti "scaduti", senza header PSU. La chiama
 *       {@link SyncScheduler} a intervalli regolari.</li>
 * </ul>
 *
 * <p>Il limite delle letture in background (circa 4 al giorno per conto) lo rispettiamo con la colonna
 * {@code last_sync_at}: un conto viene aggiornato solo se l'ultimo tentativo è più vecchio di
 * {@code wallettracker.sync.interval}. La data sta nel database, quindi il limite vale anche se
 * l'applicazione viene riavviata dieci volte al giorno.
 */
@Service
public class SyncService {

    /**
     * Il logger scrive messaggi con data, ora e livello (INFO, WARN, ERROR...) al posto di System.out.
     * Quali livelli mostrare si decide in application.yml ({@code logging.level}), senza toccare il codice.
     */
    private static final Logger log = LoggerFactory.getLogger(SyncService.class);

    private final ConnectionService connectionService;
    private final AccountRepository accountRepository;
    private final TransactionImportService importService;
    private final ClassificationService classificationService;
    private final EnableBankingClient client;
    private final LogoService logoService;
    private final SyncProperties properties;
    private final BalanceCheckService balanceCheckService;
    private final BankTransactionRepository transactionRepository;

    public SyncService(ConnectionService connectionService, AccountRepository accountRepository,
            TransactionImportService importService, ClassificationService classificationService,
            EnableBankingClient client, LogoService logoService, SyncProperties properties,
            BalanceCheckService balanceCheckService, BankTransactionRepository transactionRepository) {
        this.balanceCheckService = balanceCheckService;
        this.transactionRepository = transactionRepository;
        this.connectionService = connectionService;
        this.accountRepository = accountRepository;
        this.importService = importService;
        this.classificationService = classificationService;
        this.client = client;
        this.logoService = logoService;
        this.properties = properties;
    }

    /**
     * L'esito dell'aggiornamento di un conto: il risultato dell'importazione se è andata bene,
     * altrimenti il motivo dell'errore.
     */
    public record AccountSync(ImportResult result, Message error) {

        public boolean ok() {
            return error == null;
        }
    }

    /**
     * Il riepilogo di un giro di sincronizzazione: quanti conti per ogni esito, e l'esito di ogni conto letto
     * (docs/aggiorna-ora.md), che "Aggiorna ora" mostra conto per conto.
     */
    public record Round(int updated, int failed, int notDue, List<AccountOutcome> accounts) {
    }

    /**
     * Com'è andata la lettura di un conto.
     *
     * @param accountId il conto
     * @param inserted  i movimenti contabilizzati nuovi
     * @param pending   i movimenti in attesa che la banca dà adesso (si sostituiscono a ogni lettura)
     * @param error     il messaggio dell'errore (nella risposta diventa la sua frase), o null se la lettura è riuscita
     */
    public record AccountOutcome(Long accountId, int inserted, int pending, Message error) {
    }

    /**
     * Aggiorna un conto e salva l'esito ({@code last_sync_at}, {@code last_sync_error}).
     *
     * <p>L'ordine dei {@code catch} conta: Java usa il primo che corrisponde, quindi si va dal più specifico
     * ({@link RestClientResponseException}, la banca ha risposto con un errore) al più generico.
     *
     * <p>Gli errori <b>non</b> vengono rilanciati: un conto che non risponde non deve bloccare gli altri.
     * Chi chiama trova il motivo in {@link AccountSync#error()}.
     *
     * <p>Questo metodo volutamente <b>non</b> è {@code @Transactional}: l'importazione ha la sua
     * transazione, e se fallisce viene annullata; l'esito lo salviamo poi in una transazione separata
     * ({@link AccountRepository#recordSync}). Se fosse tutto in una sola transazione, l'errore
     * dell'importazione la segnerebbe come "da annullare" e perderemmo anche l'esito.
     *
     * @param psu gli header dell'utente presente, oppure {@code null} per un aggiornamento in background
     */
    public AccountSync syncAccount(Account account, PsuHeaders psu) {
        Message error;
        try {
            ImportResult result = importService.importAccount(account, psu);
            accountRepository.recordSync(account.getId(), Instant.now(), null);
            log.info("{}: {} nuovi, {} già presenti, {} in attesa", account.getName(), result.inserted(),
                    result.alreadyPresent(), result.pending());
            refreshBalance(account, psu, Instant.now());
            return new AccountSync(result, null);
        } catch (RestClientResponseException e) {
            // Errore previsto: la banca o Enable Banking hanno risposto con un errore (es. 429, troppe letture).
            // Nel log il codice e la risposta; all'utente una frase (SyncErrors).
            log.warn("{}: importazione non riuscita: HTTP {} {}", account.getName(), e.getStatusCode().value(),
                    e.getResponseBodyAsString());
            error = SyncErrors.describe(e);
        } catch (RestClientException e) {
            // Errore previsto: nessuna risposta (rete assente, Enable Banking non raggiungibile...).
            log.warn("{}: importazione non riuscita: {}", account.getName(), e.getMessage());
            error = SyncErrors.describe(e);
        } catch (RuntimeException e) {
            // Errore imprevisto (un bug...): lo registriamo con tutti i dettagli (lo "stack trace").
            log.error("{}: importazione non riuscita", account.getName(), e);
            error = SyncErrors.describe(e);
        }
        // Salviamo anche la data del tentativo fallito: così non riproviamo prima del prossimo intervallo
        // (riprovare subito dopo un 429 servirebbe solo a prenderne un altro).
        accountRepository.recordSync(account.getId(), Instant.now(), error);
        return new AccountSync(null, error);
    }

    /**
     * Un giro di sincronizzazione automatica: aggiorna, senza header PSU, tutti i conti non esclusi il cui
     * ultimo tentativo è più vecchio dell'intervallo. Se almeno un conto è stato aggiornato, riclassifica
     * tutti i movimenti (i trasferimenti hanno due lati, magari su conti diversi).
     */
    public Round syncAllInBackground() {
        return syncAll(null, true);
    }

    /**
     * "Aggiorna ora": aggiorna SUBITO tutti i conti non esclusi, con gli header PSU (l'utente ha appena
     * premuto il pulsante, quindi è presente e le letture non consumano il limite giornaliero).
     *
     * @param psu gli header dell'utente presente; null se il suo IP non è noto (allora conta come lettura
     *            in background)
     */
    public Round syncAllNow(PsuHeaders psu) {
        return syncAll(psu, false);
    }

    /**
     * Il giro vero e proprio, comune ai due metodi sopra.
     *
     * @param onlyDue true = solo i conti non aggiornati da almeno un intervallo (sincronizzazione automatica)
     */
    private Round syncAll(PsuHeaders psu, boolean onlyDue) {
        Instant now = Instant.now();
        int updated = 0;
        int failed = 0;
        int notDue = 0;
        List<AccountOutcome> outcomes = new ArrayList<>();

        for (BankConnection connection : connectionService.allConnections()) {
            if (connection.isRemoved()) {
                continue; // rimosso dall'utente: i conti restano come storia, non si leggono più
            }
            for (Account account : connectionService.accountsOf(connection)) {
                if (account.getRole() == AccountRole.EXCLUDED) {
                    continue;
                }
                if (onlyDue && !isDue(account, now)) {
                    notDue++;
                    continue;
                }
                if (!connection.isValid()) {
                    // Consenso scaduto: chiamare la banca darebbe solo errore. Lo segnaliamo e basta.
                    // messaggio: consenso scaduto il {0}: ricollega {1}
                    Message error = Message.of("sync.consent-expired",
                            LocalDate.ofInstant(connection.getValidUntil(), ZoneId.systemDefault()),
                            connection.getAspspName());
                    accountRepository.recordSync(account.getId(), now, error);
                    log.warn("{}: {}", account.getName(), error);
                    outcomes.add(new AccountOutcome(account.getId(), 0, 0, error));
                    failed++;
                    continue;
                }

                AccountSync sync = syncAccount(account, psu);
                if (sync.ok()) {
                    updated++;
                    outcomes.add(new AccountOutcome(account.getId(), sync.result().inserted(),
                            sync.result().pending(), null));
                } else {
                    failed++;
                    outcomes.add(new AccountOutcome(account.getId(), 0, 0, sync.error()));
                }
            }
        }

        if (updated > 0) {
            classificationService.classifyAll();
        }
        // I loghi delle banche che mancano (docs/loghi.md): di solito niente da fare; un errore non ferma niente.
        logoService.refreshBankLogos(now);
        return new Round(updated, failed, notDue, List.copyOf(outcomes));
    }

    /**
     * Legge il saldo del conto dalla banca e lo salva (docs/saldi.md, parte B). Si fa dopo i movimenti, ed è un "di
     * più": se la banca non risponde, il saldo che c'era resta, e la sincronizzazione è riuscita lo stesso. Se la banca
     * risponde senza un saldo utilizzabile, un suo saldo vecchio si toglie (meglio niente che un numero vecchio
     * presentato come attuale); uno scritto dall'utente resta. Un saldo della banca sostituisce quello scritto a mano.
     *
     * <p>Con l'utente presente ({@code psu}) si legge sempre; in background una volta per giorno di calendario, al primo
     * aggiornamento del giorno ({@link #readToday}).
     */
    void refreshBalance(Account account, PsuHeaders psu, Instant now) {
        LocalDate today = LocalDate.ofInstant(now, ZoneId.systemDefault());
        if (account.getRole() == AccountRole.CREDIT_CARD) {
            refreshAvailableCredit(account, psu, today);
            return;
        }
        Instant last = account.getBalanceSource() == BalanceSource.BANK ? account.getBalanceUpdatedAt() : null;
        // Un saldo della banca salvato prima della V46 non dice se comprendeva i movimenti in attesa (docs/saldi.md,
        // parte P): si rilegge al primo giro, subito dopo i movimenti, anche se è già stato letto oggi. Una volta sola:
        // dopo ha il suo tipo. Non si forza un giro in più, che consumerebbe letture dei movimenti.
        if (psu == null && readToday(last, today) && account.isPendingKnown()) {
            return;
        }
        if (psu == null && account.getBalanceSource() == BalanceSource.MANUAL) {
            // L'utente l'ha scritto perché la banca non lo dava: in background non si consumano letture per chiederlo
            // ancora. Con "Aggiorna ora" sì: se la banca un giorno lo dà, sostituisce quello scritto.
            return;
        }
        try {
            Optional<BankBalance.Chosen> chosen = BankBalance.choose(client.getBalances(account.getProviderUid(), psu),
                    account.getCurrency(), today);
            if (chosen.isPresent()) {
                // Un saldo previsto o disponibile comprende i movimenti in attesa (Revolut): si salva quanto era in attesa
                // adesso, appena importati, per lavorare con il saldo contabile (docs/saldi.md, parte O).
                BigDecimal pending = BankBalance.includesPending(chosen.get().type())
                        ? transactionRepository.sumPending(account.getId())
                        : null;
                // Il controllo dei saldi (parte N): il saldo nuovo contro quello di prima più i movimenti appena
                // importati. Prima di salvarlo, perché il confronto è con quello di prima.
                balanceCheckService.compare(account, BalanceSource.BANK, chosen.get().amount(), pending,
                        chosen.get().lastEntry(), chosen.get().date(), now);
                accountRepository.recordBalance(account.getId(), chosen.get().amount(), pending, chosen.get().date(),
                        BalanceSource.BANK, now, chosen.get().type(), chosen.get().lastEntry());
                log.info("{}: saldo {} ({}) al {}", account.getName(), chosen.get().amount(), chosen.get().type(),
                        chosen.get().date());
            } else if (account.getBalanceSource() == BalanceSource.BANK) {
                // Il saldo della banca di prima non è più attuale: meglio niente. Uno scritto a mano invece resta.
                accountRepository.recordBalance(account.getId(), null, null, null, null);
                log.info("{}: la banca non dà più un saldo utilizzabile", account.getName());
            } else {
                log.info("{}: la banca non dà un saldo utilizzabile", account.getName());
            }
        } catch (RuntimeException e) {
            // Anche un 429: il saldo è un di più, i movimenti sono già salvati. Resta quello di prima.
            log.warn("{}: saldo non letto: {}", account.getName(), e.getMessage());
        }
    }

    /**
     * Per una carta di credito non c'è un saldo, ma il plafond che resta (docs/saldi.md, parte J): il disponibile della
     * banca. Cambia a ogni spesa, quindi si rilegge a ogni aggiornamento; in background al massimo una volta al giorno.
     * Un saldo salvato prima di questa scelta si toglie.
     */
    private void refreshAvailableCredit(Account account, PsuHeaders psu, LocalDate today) {
        if (account.getBalance() != null) {
            accountRepository.recordBalance(account.getId(), null, null, null, null);
        }
        if (psu == null && today.equals(account.getAvailableCreditDate())) {
            return;
        }
        try {
            List<Balance> balances = client.getBalances(account.getProviderUid(), psu);
            Optional<BankBalance.Chosen> available = BankBalance.available(balances, account.getCurrency(), today);
            accountRepository.recordAvailableCredit(account.getId(),
                    available.map(BankBalance.Chosen::amount).orElse(null),
                    available.map(BankBalance.Chosen::date).orElse(null));
            log.info("{}: plafond disponibile {}", account.getName(),
                    available.map(c -> c.amount() + " al " + c.date()).orElse("non dato dalla banca"));
        } catch (RuntimeException e) {
            log.warn("{}: plafond non letto: {}", account.getName(), e.getMessage());
        }
    }

    /**
     * Il saldo della banca è già stato letto oggi: in background non si rilegge (docs/saldi.md, parte B, regola 3). Ogni
     * lettura senza l'utente presente conta nel limite di circa 4 al giorno per conto, e i movimenti vengono prima: una
     * al giorno basta per lo storico della liquidità (parte L), che ha bisogno di un saldo vero per ogni giorno.
     *
     * <p>Per giorno di calendario, non per ore: con "al massimo una volta in 20 ore" e i giri ogni 6 ore (più l'attesa
     * del controllo ogni 30 minuti) la lettura cadeva ogni 26 ore, due ore più tardi ogni giorno, e circa ogni 12 giorni
     * un giorno restava senza saldo, e nel grafico tratteggiato. Ora la legge il primo giro dopo mezzanotte.
     */
    static boolean readToday(Instant last, LocalDate today) {
        return last != null && !LocalDate.ofInstant(last, ZoneId.systemDefault()).isBefore(today);
    }

    /** True se il conto non è mai stato aggiornato o se l'ultimo tentativo è più vecchio dell'intervallo. */
    boolean isDue(Account account, Instant now) {
        Instant last = account.getLastSyncAt();
        return last == null || !last.isAfter(now.minus(properties.interval()));
    }
}
