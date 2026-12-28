package it.wallettracker.merchant;

import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import it.wallettracker.subscription.MerchantKey;

/**
 * Di che esercente è un movimento, per contarlo e mostrarlo (docs/esercenti-uniti.md): prima il nome comune
 * ({@link CommonMerchant}), poi le unioni fatte dall'utente ({@link MerchantLink}). Una "fotografia": si crea una volta
 * per richiesta ({@code MerchantService.groups}) e poi non tocca più il database.
 */
public final class MerchantGroups {

    /**
     * L'esercente di un movimento.
     *
     * @param key  la chiave del gruppo: la stessa per tutti i suoi movimenti
     * @param name il nome: quello della catena, quello dell'esercente a cui è stato unito, o il testo della banca
     */
    public record Merchant(String key, String name) {
    }

    private final List<Set<String>> ownerNames;
    private final Map<String, String> intoByKey = new HashMap<>();
    private final Map<String, String> names = new HashMap<>();

    /**
     * @param links      le unioni, dalla prima fatta
     * @param ownerNames i nomi dei titolari dei conti (vedi {@link MerchantKey#of})
     */
    public MerchantGroups(List<MerchantLink> links, List<Set<String>> ownerNames) {
        this.ownerNames = ownerNames;
        for (MerchantLink link : links) {
            // Le chiavi salvate ripassano dalla regola: se intanto una è diventata una catena nota, l'unione la segue.
            String from = CommonMerchant.of(link.getMerchantKey()).key();
            CommonMerchant into = CommonMerchant.of(link.getIntoKey());
            names.put(into.key(), into.name() != null ? into.name() : link.getIntoName());
            // Con le chiavi ricalcolate due unioni possono diventare un giro (A con B e B con A): la seconda non serve.
            if (!root(into.key()).equals(root(from))) {
                intoByKey.putIfAbsent(from, into.key());
            }
        }
    }

    /** L'esercente di un movimento; null se il movimento non ha un testo da cui riconoscerlo. */
    public Merchant of(String counterparty, String description) {
        CommonMerchant common = CommonMerchant.of(MerchantKey.of(counterparty, description, ownerNames));
        if (common == null) {
            return null;
        }
        String root = root(common.key());
        if (names.containsKey(root)) {
            return new Merchant(root, names.get(root));
        }
        // Un esercente da solo: il nome della catena, o il testo della banca com'è (con gli spazi ripetuti ridotti a uno).
        return new Merchant(root, common.name() != null ? common.name()
                : MerchantKey.merchantText(counterparty, description, ownerNames).replaceAll("\\s+", " ").trim());
    }

    /** La chiave del gruppo di una chiave comune: seguendo le unioni, o lei stessa se non è unita a niente. */
    public String root(String commonKey) {
        String key = commonKey;
        Set<String> seen = new HashSet<>();
        while (intoByKey.containsKey(key) && seen.add(key)) {
            key = intoByKey.get(key);
        }
        return key;
    }

    /** Come {@link #root}, per una chiave arrivata da fuori (l'indirizzo della pagina): anche una chiave di ieri vale. */
    public String rootOfAny(String key) {
        return root(CommonMerchant.of(key).key());
    }
}
