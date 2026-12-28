package it.wallettracker.merchant;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import it.wallettracker.account.AccountRepository;
import it.wallettracker.classification.ClassificationService;
import it.wallettracker.merchant.MerchantDtos.MerchantItem;
import it.wallettracker.merchant.MerchantDtos.Merchants;
import it.wallettracker.merchant.MerchantDtos.Union;
import it.wallettracker.merchant.MerchantDtos.UnionResult;
import it.wallettracker.merchant.MerchantGroups.Merchant;
import it.wallettracker.message.ApiException;
import it.wallettracker.subscription.MerchantKey;
import it.wallettracker.transaction.BankTransactionRepository;
import it.wallettracker.transaction.BankTransactionRepository.MerchantText;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Gli esercenti come li vede l'utente: raggruppati, e uniti o separati a mano (docs/esercenti-uniti.md). */
@Service
public class MerchantService {

    /** Prima di ogni movimento, e dopo: per leggere tutta la storia con la stessa query di un periodo. */
    private static final LocalDate ALWAYS_FROM = LocalDate.of(1900, 1, 1);
    private static final LocalDate ALWAYS_TO = LocalDate.of(9999, 12, 31);

    private final MerchantLinkRepository linkRepository;
    private final BankTransactionRepository transactionRepository;
    private final AccountRepository accountRepository;

    public MerchantService(MerchantLinkRepository linkRepository, BankTransactionRepository transactionRepository,
            AccountRepository accountRepository) {
        this.linkRepository = linkRepository;
        this.transactionRepository = transactionRepository;
        this.accountRepository = accountRepository;
    }

    /** Come si raggruppano adesso i movimenti. Due query (le unioni, i conti), poi non tocca più il database. */
    @Transactional(readOnly = true)
    public MerchantGroups groups() {
        return new MerchantGroups(linkRepository.findAllByOrderById(),
                ClassificationService.ownerNames(accountRepository.findAll()));
    }

    /**
     * I movimenti di un esercente, dal giorno {@code from} al giorno {@code to} (null = senza limite). Il gruppo si
     * riconosce in Java, non in SQL: per questo l'elenco dei movimenti riceve gli id.
     */
    @Transactional(readOnly = true)
    public List<Long> movementsOf(String key, LocalDate from, LocalDate to) {
        MerchantGroups groups = groups();
        String wanted = groups.rootOfAny(key);
        return transactionRepository.findMerchantTexts(from == null ? ALWAYS_FROM : from, to == null ? ALWAYS_TO : to)
                .stream()
                .filter(t -> {
                    Merchant merchant = groups.of(t.getCounterparty(), t.getDescription());
                    return merchant != null && merchant.key().equals(wanted);
                })
                .map(MerchantText::getId)
                .toList();
    }

    /** Gli esercenti fra cui scegliere, per nome, e le unioni fatte finora. */
    @Transactional(readOnly = true)
    public Merchants merchants() {
        MerchantGroups groups = groups();
        List<Union> unions = linkRepository.findAllByOrderById().stream()
                .map(link -> new Union(link.getId(), groups.rootOfAny(link.getMerchantKey()), link.getMerchantName(),
                        link.getIntoName()))
                .toList();
        return new Merchants(new ArrayList<>(known(groups).values()), unions);
    }

    /**
     * Unisce un esercente a un altro: da adesso i suoi movimenti, di ieri e di domani, si contano insieme a quelli
     * dell'altro, con il nome dell'altro. Se uno dei due è già un gruppo, si uniscono i gruppi interi.
     */
    @Transactional
    public UnionResult unite(String key, String intoKey) {
        MerchantGroups groups = groups();
        Map<String, MerchantItem> known = known(groups);
        MerchantItem from = require(known, groups.rootOfAny(key));
        MerchantItem into = require(known, groups.rootOfAny(intoKey));
        if (from.key().equals(into.key())) {
            // messaggio: Sono già lo stesso esercente.
            throw new ApiException(HttpStatus.BAD_REQUEST, "merchant.already-united");
        }
        MerchantLink link = linkRepository.save(new MerchantLink(from.key(), from.name(), into.key(), into.name()));
        return new UnionResult(link.getId(), into.key(), into.name());
    }

    /** Toglie un'unione: l'esercente (con quelli uniti a lui) torna da solo. Ripeterlo non cambia niente. */
    @Transactional
    public void separate(Long id) {
        linkRepository.deleteById(id);
    }

    private static MerchantItem require(Map<String, MerchantItem> known, String key) {
        MerchantItem item = known.get(key);
        if (item == null) {
            // messaggio: Esercente non trovato.
            throw new ApiException(HttpStatus.NOT_FOUND, "not-found.merchant");
        }
        return item;
    }

    /** Gli esercenti delle spese e delle entrate, per chiave, in ordine di nome. */
    private Map<String, MerchantItem> known(MerchantGroups groups) {
        Map<String, MerchantItem> byKey = new LinkedHashMap<>();
        // Dal movimento più recente: il nome di un esercente che nessuno ha unito è quello del suo ultimo movimento.
        for (MerchantText t : transactionRepository.findSpendingMerchantTexts()) {
            Merchant merchant = groups.of(t.getCounterparty(), t.getDescription());
            if (merchant != null) {
                byKey.merge(merchant.key(), new MerchantItem(merchant.key(), lastingName(merchant), 1),
                        (a, b) -> new MerchantItem(a.key(), a.name(), a.movements() + 1));
            }
        }
        Map<String, MerchantItem> sorted = new LinkedHashMap<>();
        byKey.values().stream()
                .sorted(Comparator.comparing(MerchantItem::name, String.CASE_INSENSITIVE_ORDER)
                        .thenComparing(MerchantItem::key))
                .forEach(item -> sorted.put(item.key(), item));
        return sorted;
    }

    /**
     * Un nome che resta (si salva con l'unione): senza le parole con le cifre del testo della banca, che sarebbero una
     * data o un numero di carta. Quello di una catena l'abbiamo scritto noi, e va bene com'è: "PayPal · Paga in 3 rate".
     */
    private static String lastingName(Merchant merchant) {
        return CommonMerchant.of(merchant.key()).name() != null
                ? merchant.name()
                : MerchantKey.displayName(merchant.name());
    }
}
