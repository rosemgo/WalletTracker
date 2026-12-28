package it.wallettracker.transaction;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.Set;

import it.wallettracker.account.Account;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/**
 * Accesso alla tabella {@code bank_transaction}.
 *
 * <p>{@link JpaSpecificationExecutor} aggiunge {@code findAll(Specification, Pageable)}: l'elenco dei movimenti con i
 * filtri e la ricerca, costruiti in Java da {@link TransactionSearch} (docs/32, parte G).
 */
public interface BankTransactionRepository extends JpaRepository<BankTransaction, Long>,
        JpaSpecificationExecutor<BankTransaction> {

    boolean existsByAccountAndDedupKey(Account account, String dedupKey);

    /** I movimenti di un conto con queste impronte (CsvImportService: le righe già importate da completare). */
    List<BankTransaction> findByAccountAndDedupKeyIn(Account account, Collection<String> dedupKeys);

    /** Le impronte di tutti i movimenti di un conto, in una query (per l'importazione CSV). */
    @Query("SELECT t.dedupKey FROM BankTransaction t WHERE t.account = :account")
    Set<String> findDedupKeysByAccount(@Param("account") Account account);

    /**
     * I movimenti con una categoria scelta a mano, insieme alla categoria (JOIN FETCH: una query sola).
     * Sono la "storia" da cui nascono i suggerimenti (passo 7a). Il JOIN, senza LEFT, salta quelli senza.
     */
    @Query("SELECT t FROM BankTransaction t JOIN FETCH t.manualCategory")
    List<BankTransaction> findAllWithManualCategory();

    /** I movimenti con una categoria (scelta a mano o messa da una regola), insieme alla categoria. */
    @Query("SELECT t FROM BankTransaction t JOIN FETCH t.category")
    List<BankTransaction> findAllWithCategory();

    /** I movimenti senza categoria, di questi tipi: quelli a cui si può suggerire una categoria. */
    @Query("SELECT t FROM BankTransaction t WHERE t.category IS NULL AND t.type IN :types")
    List<BankTransaction> findUncategorized(@Param("types") Collection<TransactionType> types);

    /** Cancella i movimenti di un conto in un certo stato; restituisce quanti ne ha cancellati. */
    long deleteByAccountAndStatus(Account account, TransactionStatus status);

    /** L'ultimo movimento contabilizzato di un conto: da qui riparte la prossima importazione. */
    Optional<BankTransaction> findFirstByAccountAndStatusOrderByBookingDateDesc(Account account,
            TransactionStatus status);

    List<BankTransaction> findTop15ByAccountOrderByBookingDateDescIdDesc(Account account);

    /**
     * Il primo giorno dei movimenti di un conto arrivati dalla <b>banca</b>, cioè senza quelli aggiunti da un file
     * (impronta che inizia con {@code filePrefix}). Prima di quel giorno la banca non ha dato niente (docs/31).
     */
    @Query("SELECT MIN(t.bookingDate) FROM BankTransaction t WHERE t.account = :account AND t.status = :status"
            + " AND t.dedupKey NOT LIKE :filePrefix")
    LocalDate findFirstBankDate(@Param("account") Account account, @Param("status") TransactionStatus status,
            @Param("filePrefix") String filePrefix);

    /**
     * I movimenti aggiunti da un file (impronta che inizia con {@code filePrefix}) con questo importo e valuta, in un
     * periodo: per riconoscerli quando la banca li manda (TransactionImportService, docs/31).
     */
    @Query("SELECT t FROM BankTransaction t WHERE t.account = :account AND t.dedupKey LIKE :filePrefix"
            + " AND t.amount = :amount AND t.currency = :currency AND t.bookingDate BETWEEN :from AND :to"
            + " ORDER BY t.id")
    List<BankTransaction> findFileMovements(@Param("account") Account account, @Param("filePrefix") String filePrefix,
            @Param("amount") BigDecimal amount, @Param("currency") String currency, @Param("from") LocalDate from,
            @Param("to") LocalDate to);

    /** I movimenti di un conto in uno stato e in un periodo, in ordine (per completarli da un file, docs/31). */
    List<BankTransaction> findByAccountAndStatusAndBookingDateBetweenOrderByBookingDateAscIdAsc(Account account,
            TransactionStatus status, LocalDate from, LocalDate to);

    /** I movimenti di un tipo da una certa data in poi (per cercare gli abbonamenti tra le spese). */
    List<BankTransaction> findByTypeAndBookingDateGreaterThanEqual(TransactionType type, LocalDate from);

    long countByAccount(Account account);

    /**
     * Cancella tutti i movimenti di un conto (quando si elimina un conto manuale); restituisce quanti.
     * È una query sola ({@code @Modifying}): un metodo derivato "deleteBy..." caricherebbe prima ogni
     * movimento e poi lo cancellerebbe uno alla volta, migliaia di query per un file grande.
     */
    @Modifying
    @Query("DELETE FROM BankTransaction t WHERE t.account = :account")
    int deleteByAccount(@Param("account") Account account);

    /**
     * Quante volte è stata usata ogni regola: una riga per regola, con l'id della regola e il numero di movimenti.
     *
     * <p>Il risultato è una <b>proiezione</b>: invece di entità intere, Spring Data riempie l'interfaccia
     * {@link RuleUsage} con le colonne della query, abbinate per nome ({@code AS ruleId}, {@code AS uses}).
     */
    @Query("SELECT t.ruleId AS ruleId, COUNT(t) AS uses FROM BankTransaction t WHERE t.ruleId IS NOT NULL GROUP BY t.ruleId")
    List<RuleUsage> countUsesByRule();

    /** Una riga di {@link #countUsesByRule()}. */
    interface RuleUsage {
        Long getRuleId();

        long getUses();
    }


    /**
     * I totali dei movimenti di un periodo, raggruppati per mese, valuta e tipo: una riga per ogni
     * combinazione (es. "ottobre 2026, EUR, EXPENSE, -1234.56, 42 movimenti").
     *
     * <p>La somma la fa il database ({@code SUM} con {@code GROUP BY}): invece di caricare in Java migliaia
     * di movimenti per sommarli, riceviamo poche decine di righe già pronte. {@code extract(year from ...)}
     * estrae l'anno da una data. Il periodo va da {@code from} (incluso) a {@code to} (escluso).
     */
    @Query("""
            SELECT extract(year from t.bookingDate) AS bookingYear,
                   extract(month from t.bookingDate) AS bookingMonth,
                   t.currency AS currency, t.type AS type, SUM(t.amount) AS total, COUNT(t) AS movements
            FROM BankTransaction t
            WHERE t.bookingDate >= :from AND t.bookingDate < :to
            GROUP BY extract(year from t.bookingDate), extract(month from t.bookingDate), t.currency, t.type
            """)
    List<MonthlyTotal> sumByMonthAndType(@Param("from") LocalDate from, @Param("to") LocalDate to);

    /** Una riga di {@link #sumByMonthAndType}. */
    interface MonthlyTotal {
        int getBookingYear();

        int getBookingMonth();

        String getCurrency();

        TransactionType getType(); // null se il movimento non è ancora stato classificato

        BigDecimal getTotal();

        long getMovements();
    }

    /** Quanti movimenti ha ogni categoria (vedi {@link #countUsesByRule()} per le proiezioni). */
    @Query("SELECT t.category.id AS categoryId, COUNT(t) AS uses FROM BankTransaction t WHERE t.category IS NOT NULL GROUP BY t.category.id")
    List<CategoryUsage> countUsesByCategory();

    /** Una riga di {@link #countUsesByCategory()}. */
    interface CategoryUsage {
        Long getCategoryId();

        long getUses();
    }

    /**
     * Le spese di un periodo per valuta e categoria, già sommate (vedi {@link #sumByMonthAndType}).
     * Solo i movimenti di tipo {@code EXPENSE}: un rimborso segnato come spesa (importo positivo) riduce
     * il totale della sua categoria. Id e nome della categoria sono null per le spese senza categoria.
     *
     * <p>{@code LEFT JOIN t.category c}: per avere il nome serve la tabella {@code category}. "LEFT" vuol dire
     * "anche i movimenti senza categoria" (con un JOIN normale sparirebbero dal risultato).
     */
    @Query("""
            SELECT t.currency AS currency, c.id AS categoryId, c.name AS category,
                   SUM(t.amount) AS total, COUNT(t) AS movements
            FROM BankTransaction t LEFT JOIN t.category c
            WHERE t.type = it.wallettracker.transaction.TransactionType.EXPENSE
              AND t.bookingDate >= :from AND t.bookingDate < :to
            GROUP BY t.currency, c.id, c.name
            """)
    List<CategoryTotal> sumExpensesByCategory(@Param("from") LocalDate from, @Param("to") LocalDate to);

    /** Una riga di {@link #sumExpensesByCategory}. */
    interface CategoryTotal {
        String getCurrency();

        Long getCategoryId();

        String getCategory();

        BigDecimal getTotal();

        long getMovements();
    }

    /**
     * Le spese e le entrate di un periodo, giorno per giorno: una riga per giorno, valuta, tipo e categoria (es.
     * "5 ottobre 2026, EUR, EXPENSE, Spesa alimentare, -120.00, 2 movimenti"). Il Riepilogo (docs/36) ne ricava la
     * curva del mese e quella del "mese tipico". Anche qui somma il database: per sette mesi sono poche centinaia di
     * righe, qualunque sia il numero di movimenti. Il periodo va da {@code from} (incluso) a {@code to} (escluso).
     */
    @Query("""
            SELECT t.bookingDate AS day, t.currency AS currency, t.type AS type,
                   c.id AS categoryId, c.name AS category, SUM(t.amount) AS total, COUNT(t) AS movements
            FROM BankTransaction t LEFT JOIN t.category c
            WHERE t.type IN (it.wallettracker.transaction.TransactionType.EXPENSE,
                             it.wallettracker.transaction.TransactionType.INCOME)
              AND t.bookingDate >= :from AND t.bookingDate < :to
            GROUP BY t.bookingDate, t.currency, t.type, c.id, c.name
            """)
    List<DailyTotal> sumByDay(@Param("from") LocalDate from, @Param("to") LocalDate to);

    /** Una riga di {@link #sumByDay}. */
    interface DailyTotal {
        LocalDate getDay();

        String getCurrency();

        TransactionType getType();

        Long getCategoryId(); // null per le spese senza categoria

        String getCategory();

        BigDecimal getTotal();

        long getMovements();
    }

    /** Il giorno del movimento più vecchio in una valuta: da lì comincia la storia che conosciamo. */
    @Query("SELECT MIN(t.bookingDate) FROM BankTransaction t WHERE t.currency = :currency")
    LocalDate findFirstDate(@Param("currency") String currency);

    /**
     * Quanti movimenti sono da verificare: quelli di tipo TO_REVIEW e quelli non ancora classificati (tipo null).
     * Spring Data ricava la query dal nome del metodo: "count", "by type", "or type is null".
     */
    long countByTypeOrTypeIsNull(TransactionType type);

    /**
     * I movimenti da un giorno in poi, con la categoria già caricata (un JOIN FETCH, niente query per ognuno): il
     * dettaglio di un movimento ci cerca gli altri movimenti dello stesso esercente (docs/37).
     */
    @Query("SELECT t FROM BankTransaction t LEFT JOIN FETCH t.category WHERE t.bookingDate >= :from")
    List<BankTransaction> findSinceWithCategory(@Param("from") LocalDate from);

    /**
     * I testi dei movimenti di un periodo (giorni inclusi), per riconoscere l'esercente (docs/esercenti-uniti.md): una
     * proiezione, senza i dati originali della banca, che qui non servono e pesano.
     */
    @Query("SELECT t.id AS id, t.counterparty AS counterparty, t.description AS description FROM BankTransaction t"
            + " WHERE t.bookingDate >= :from AND t.bookingDate <= :to")
    List<MerchantText> findMerchantTexts(@Param("from") LocalDate from, @Param("to") LocalDate to);

    /** I testi di tutte le spese e le entrate, dalla più recente (vedi {@link #findMerchantTexts}). */
    @Query("SELECT t.id AS id, t.counterparty AS counterparty, t.description AS description FROM BankTransaction t"
            + " WHERE t.type IN (it.wallettracker.transaction.TransactionType.EXPENSE,"
            + " it.wallettracker.transaction.TransactionType.INCOME)"
            + " ORDER BY t.bookingDate DESC, t.id DESC")
    List<MerchantText> findSpendingMerchantTexts();

    /** Una riga di {@link #findMerchantTexts}. */
    interface MerchantText {
        Long getId();

        String getCounterparty();

        String getDescription();
    }

    /**
     * Le spese e le entrate di un periodo (giorni inclusi), con categoria e conto già caricati: Analisi (docs/38) le
     * raggruppa per categoria, esercente o conto. JOIN FETCH: niente query per ogni movimento.
     */
    @Query("""
            SELECT t FROM BankTransaction t LEFT JOIN FETCH t.category JOIN FETCH t.account
            WHERE t.bookingDate >= :from AND t.bookingDate <= :to
              AND t.type IN (it.wallettracker.transaction.TransactionType.EXPENSE,
                             it.wallettracker.transaction.TransactionType.INCOME)
            """)
    List<BankTransaction> findMovementsBetween(@Param("from") LocalDate from, @Param("to") LocalDate to);

    /**
     * I movimenti degli investimenti, di tutta la storia (sono pochi: uno o due al mese), con conto e categoria già
     * caricati: versamenti e prelievi, acquisti e vendite di titoli, rendite e tasse (docs/investimenti.md).
     */
    @Query("""
            SELECT t FROM BankTransaction t LEFT JOIN FETCH t.category JOIN FETCH t.account
            WHERE t.type IN (it.wallettracker.transaction.TransactionType.INVESTMENT_DEPOSIT,
                             it.wallettracker.transaction.TransactionType.INVESTMENT_WITHDRAWAL,
                             it.wallettracker.transaction.TransactionType.SECURITIES_BUY,
                             it.wallettracker.transaction.TransactionType.SECURITIES_SELL,
                             it.wallettracker.transaction.TransactionType.INVESTMENT_INCOME,
                             it.wallettracker.transaction.TransactionType.WITHHOLDING_TAX,
                             it.wallettracker.transaction.TransactionType.INVESTMENT_TAX)
            """)
    List<BankTransaction> findInvestmentMovements();

    /**
     * Per il saldo di un conto manuale (V34, docs/saldi.md): la somma dei movimenti contabilizzati arrivati dopo il
     * saldo scritto dall'utente. "Dopo" vuol dire con una data successiva al giorno del saldo, oppure con lo stesso
     * giorno ma importati dopo che l'utente l'ha scritto (quelli di prima li aveva già davanti). Vale anche per il saldo
     * della banca (parte M). Come tutte le somme del saldo, conta solo i movimenti nella valuta del conto: uno in
     * un'altra valuta non tocca questo saldo.
     */
    @Query("""
            SELECT COALESCE(SUM(t.amount), 0) FROM BankTransaction t
            WHERE t.account.id = :accountId
              AND t.status = it.wallettracker.transaction.TransactionStatus.BOOKED
              AND (t.account.currency IS NULL OR t.currency = t.account.currency)
              AND (t.bookingDate > :date OR (t.bookingDate = :date AND t.importedAt > :at))
              AND t.dedupKey <> :insideKey
            """)
    BigDecimal sumAfter(@Param("accountId") Long accountId, @Param("date") LocalDate date, @Param("at") Instant at,
            @Param("insideKey") String insideKey);

    /** {@link #sumAfter(Long, LocalDate, Instant, String)} senza un movimento noto dentro il saldo (parte Q). */
    default BigDecimal sumAfter(Long accountId, LocalDate date, Instant at) {
        return sumAfter(accountId, date, at, "");
    }

    /**
     * La somma dei movimenti contabilizzati di un conto con una data successiva a {@code date}: per portare il saldo di
     * adesso alla fine del giorno {@code date} (lo storico dei saldi, docs/saldi.md parte M).
     */
    @Query("""
            SELECT COALESCE(SUM(t.amount), 0) FROM BankTransaction t
            WHERE t.account.id = :accountId
              AND t.status = it.wallettracker.transaction.TransactionStatus.BOOKED
              AND (t.account.currency IS NULL OR t.currency = t.account.currency)
              AND t.bookingDate > :date
            """)
    BigDecimal sumBookedAfter(@Param("accountId") Long accountId, @Param("date") LocalDate date);

    /**
     * I movimenti contabilizzati arrivati tra due saldi di un conto (il controllo dei saldi, docs/saldi.md parte N):
     * fuori dal primo e dentro il secondo. Un movimento è dentro un saldo se ha una data precedente, o lo stesso giorno
     * ed è stato importato prima della lettura, o è l'ultimo movimento compreso indicato dalla banca ({@code fromKey},
     * {@code toKey}: la sua impronta, vuota se la banca non lo dà; parte Q). È la stessa regola di {@link #sumAfter}.
     */
    @Query("""
            SELECT COALESCE(SUM(t.amount), 0) FROM BankTransaction t
            WHERE t.account.id = :accountId
              AND t.status = it.wallettracker.transaction.TransactionStatus.BOOKED
              AND (t.account.currency IS NULL OR t.currency = t.account.currency)
              AND (t.bookingDate > :fromDate OR (t.bookingDate = :fromDate AND t.importedAt > :fromAt))
              AND t.dedupKey <> :fromKey
              AND (t.bookingDate < :toDate OR (t.bookingDate = :toDate AND t.importedAt <= :toAt)
                   OR t.dedupKey = :toKey)
            """)
    BigDecimal sumBetween(@Param("accountId") Long accountId, @Param("fromDate") LocalDate fromDate,
            @Param("fromAt") Instant fromAt, @Param("fromKey") String fromKey, @Param("toDate") LocalDate toDate,
            @Param("toAt") Instant toAt, @Param("toKey") String toKey);

    /**
     * Gli importi dei movimenti contabilizzati di un giorno importati dopo un certo istante (la lettura di un saldo), escluso
     * quello noto dentro il saldo: il controllo dei saldi li usa per capire se la banca li aveva già contati (parte Q).
     */
    @Query("""
            SELECT t.amount FROM BankTransaction t
            WHERE t.account.id = :accountId
              AND t.status = it.wallettracker.transaction.TransactionStatus.BOOKED
              AND (t.account.currency IS NULL OR t.currency = t.account.currency)
              AND t.bookingDate = :date AND t.importedAt > :at AND t.dedupKey <> :insideKey
            """)
    List<BigDecimal> lateOnDay(@Param("accountId") Long accountId, @Param("date") LocalDate date,
            @Param("at") Instant at, @Param("insideKey") String insideKey);

    /**
     * La somma dei movimenti in attesa di un conto: alla lettura di un saldo che li comprende (docs/saldi.md, parte O), e
     * per la riga "con i movimenti in attesa" della pagina Conti.
     */
    @Query("""
            SELECT COALESCE(SUM(t.amount), 0) FROM BankTransaction t
            WHERE t.account.id = :accountId
              AND t.status = it.wallettracker.transaction.TransactionStatus.PENDING
              AND (t.account.currency IS NULL OR t.currency = t.account.currency)
            """)
    BigDecimal sumPending(@Param("accountId") Long accountId);

    /** Il giorno dell'ultimo movimento contabilizzato di un conto, o null se non ne ha. */
    @Query("""
            SELECT MAX(t.bookingDate) FROM BankTransaction t
            WHERE t.account.id = :accountId AND t.status = it.wallettracker.transaction.TransactionStatus.BOOKED
            """)
    LocalDate lastBookingDate(@Param("accountId") Long accountId);

    /**
     * I movimenti contabilizzati dei conti {@code ids}, sommati per conto e per giorno, dal giorno dopo {@code from}
     * a {@code to} compreso: lo storico dei saldi li toglie, un giorno alla volta, dal valore vero successivo
     * (docs/saldi.md, parte L).
     */
    @Query("""
            SELECT t.account.id AS accountId, t.bookingDate AS day, SUM(t.amount) AS total FROM BankTransaction t
            WHERE t.account.id IN :ids AND t.status = it.wallettracker.transaction.TransactionStatus.BOOKED
              AND (t.account.currency IS NULL OR t.currency = t.account.currency)
              AND t.bookingDate > :from AND t.bookingDate <= :to
            GROUP BY t.account.id, t.bookingDate
            """)
    List<AccountDayTotal> sumByAccountAndDay(@Param("ids") Collection<Long> ids, @Param("from") LocalDate from,
            @Param("to") LocalDate to);

    /** Una riga di {@link #sumByAccountAndDay}. */
    interface AccountDayTotal {
        Long getAccountId();

        LocalDate getDay();

        BigDecimal getTotal();
    }

    /** Il giorno del primo movimento contabilizzato tra i conti {@code ids}, o null se non ne hanno. */
    @Query("""
            SELECT MIN(t.bookingDate) FROM BankTransaction t
            WHERE t.account.id IN :ids AND t.status = it.wallettracker.transaction.TransactionStatus.BOOKED
            """)
    LocalDate firstBookingDate(@Param("ids") Collection<Long> ids);
}
