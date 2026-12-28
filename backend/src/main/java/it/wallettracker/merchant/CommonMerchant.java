package it.wallettracker.merchant;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.List;
import java.util.Set;

/**
 * Il "nome comune" di un esercente (docs/esercenti-uniti.md): dalla chiave precisa ({@code MerchantKey}) a quella con
 * cui lo si conta e lo si mostra. "Amazon.it", "AMAZON* BT9YM4924" e "WWW.AMAZON.* BI8YV16R4" sono tre chiavi precise
 * diverse e un solo nome comune, Amazon.
 *
 * <p>Serve <b>solo per raggruppare e mostrare</b> (Analisi, la pagina di una categoria, "Lo stesso esercente", i
 * movimenti di un esercente). Quello che assegna qualcosa a molti movimenti (suggerimenti, spostamenti in blocco,
 * abbonamenti) resta sulla chiave precisa: più un'azione pesa, più il confronto deve essere prudente (docs/26).
 *
 * <p>Come si calcola, sulle parole della chiave precisa:
 * <ol>
 *   <li>via le parole del pagamento all'inizio ("PAGAMENTO CARTA DEL ALLE PRESSO"), "WWW", e in fondo la fine di un
 *       indirizzo ("COM", "IT") e il Paese ("ITA", "LUX");</li>
 *   <li>se quello che resta comincia con una <b>catena nota</b>, è quella: "CONAD SUPERMERCATO CON" è Conad. Davanti
 *       può esserci chi fa da tramite ("PAYPAL AMAZON") o il tipo di negozio ("SUPERMERCATO CONAD");</li>
 *   <li>altrimenti sono le parole rimaste, tutte: "FARMACIA ROSSI" non è "FARMACIA".</li>
 * </ol>
 * Non si indovina mai da una parte del nome: per i negozi che l'app non conosce c'è "Unisci con un altro esercente".
 *
 * <p>Niente è salvato con questa regola, tranne le unioni fatte a mano, che {@link MerchantGroups} ricalcola quando le
 * legge: per aggiungere una catena all'elenco non serve una migrazione.
 *
 * @param key  la chiave comune: applicarle di nuovo la regola non la cambia
 * @param name il nome da mostrare, se è una catena nota; null altrimenti (si usa il testo della banca)
 */
public record CommonMerchant(String key, String name) {

    /** Una catena: il nome e come comincia nei testi delle banche (la prima forma è la sua chiave). */
    private record Chain(String name, List<List<String>> starts) {
    }

    /**
     * Le catene note. Solo nomi che non vogliono dire altro: "Coop" non c'è (è anche l'inizio delle cooperative), e
     * nemmeno "MD", "Sigma" o "Tigre". Le parole sono quelle della chiave precisa: maiuscole, senza punteggiatura né
     * parole con cifre ("McDonald's" è MCDONALD S).
     */
    private static final List<Chain> CHAINS = List.of(
            // Acquisti online. Amazon Web Services è un'altra cosa: vince perché la forma più lunga si prova per prima.
            chain("Amazon", "AMAZON", "AMZN"), chain("Amazon Web Services", "AMAZON WEB SERVICES"),
            chain("Zalando", "ZALANDO"), chain("Temu", "TEMU"), chain("Shein", "SHEIN"), chain("eBay", "EBAY"),
            chain("AliExpress", "ALIEXPRESS"), chain("Vinted", "VINTED"),
            // Supermercati
            chain("Conad", "CONAD"), chain("Carrefour", "CARREFOUR"), chain("Esselunga", "ESSELUNGA"),
            chain("Lidl", "LIDL"), chain("Eurospin", "EUROSPIN"), chain("Penny", "PENNY"), chain("Aldi", "ALDI"),
            chain("Pam", "PAM"), chain("Despar", "DESPAR"), chain("Eurospar", "EUROSPAR"),
            chain("Interspar", "INTERSPAR"), chain("Ipercoop", "IPERCOOP"), chain("Crai", "CRAI"),
            chain("Todis", "TODIS"), chain("Pewex", "PEWEX"), chain("Bennet", "BENNET"), chain("Famila", "FAMILA"),
            chain("NaturaSì", "NATURASI", "NATURASÌ"),
            // Casa, elettronica, abbigliamento
            chain("Ikea", "IKEA"), chain("Leroy Merlin", "LEROY MERLIN"), chain("Decathlon", "DECATHLON"),
            chain("MediaWorld", "MEDIAWORLD", "MEDIA WORLD"), chain("Unieuro", "UNIEURO"),
            chain("Euronics", "EURONICS"), chain("Trony", "TRONY"), chain("Zara", "ZARA"), chain("OVS", "OVS"),
            chain("Primark", "PRIMARK"), chain("Tigotà", "TIGOTA", "TIGOTÀ"),
            chain("Acqua & Sapone", "ACQUA SAPONE", "ACQUA E SAPONE"), chain("Feltrinelli", "FELTRINELLI"),
            // Mangiare fuori e a domicilio
            chain("McDonald's", "MCDONALD S", "MCDONALDS", "MCDONALD", "MC DONALD S", "MC DONALDS", "MC DONALD"),
            chain("Burger King", "BURGER KING"), chain("Autogrill", "AUTOGRILL"), chain("Glovo", "GLOVO"),
            chain("Deliveroo", "DELIVEROO"), chain("Just Eat", "JUST EAT", "JUSTEAT"), chain("Uber Eats", "UBER EATS"),
            // Viaggi e trasporti
            chain("Uber", "UBER"), chain("Trenitalia", "TRENITALIA"), chain("Ryanair", "RYANAIR"),
            chain("easyJet", "EASYJET"), chain("Airbnb", "AIRBNB"), chain("Booking.com", "BOOKING"),
            chain("FlixBus", "FLIXBUS"), chain("Telepass", "TELEPASS"),
            // Film e musica
            chain("Netflix", "NETFLIX"), chain("Spotify", "SPOTIFY"));

    /** Il pagamento a rate di PayPal: nel testo il negozio non c'è, si sa solo che è quel servizio. */
    private static final List<String> PAYPAL_INSTALMENTS = List.of("PAYPAL", "PAGA", "IN", "RATE");
    private static final CommonMerchant PAYPAL_IN_RATE = new CommonMerchant(String.join(" ", PAYPAL_INSTALMENTS),
            "PayPal · Paga in 3 rate");

    /** Come comincia un testo che descrive il pagamento, e le parole che ci stanno prima del nome del negozio. */
    private static final Set<String> PAYMENT_STARTS = Set.of("PAGAMENTO", "ACQUISTO", "POS");
    private static final Set<String> PAYMENT_WORDS = Set.of("PAGAMENTO", "ACQUISTO", "POS", "CARTA", "DI", "DEBITO",
            "CREDITO", "CONTACTLESS", "ONLINE", "INTERNET", "DEL", "ALLE", "ORE", "PRESSO", "TRAMITE", "CON");

    /** In fondo: la fine di un indirizzo Internet, o il Paese del negozio nei codici delle carte. */
    private static final Set<String> ENDINGS = Set.of("COM", "IT", "NET", "ORG", "EU", "ITA", "LUX", "IRL", "NLD",
            "DEU", "GBR", "FRA", "ESP", "SWE", "USA", "CHE", "AUT", "BEL", "MLT");

    /** Chi fa da tramite: il negozio è scritto dopo. Vale solo se il negozio è una catena nota. */
    private static final Set<String> INTERMEDIARIES = Set.of("PAYPAL", "KLARNA", "SCALAPAY", "SATISPAY");

    /** Il tipo di negozio scritto prima del nome. Anche questo solo davanti a una catena nota. */
    private static final Set<String> SHOP_KINDS = Set.of("SUPERMERCATO", "SUPERMERCATI", "IPERMERCATO", "IPER",
            "SUPER", "NEGOZIO");

    /** Dalla chiave precisa al nome comune; null se la chiave è null (un movimento senza testo). */
    public static CommonMerchant of(String exactKey) {
        if (exactKey == null) {
            return null;
        }
        List<String> words = essential(Arrays.asList(exactKey.split(" ")));
        if (startsWith(words, PAYPAL_INSTALMENTS)) {
            return PAYPAL_IN_RATE;
        }
        Chain chain = chainOf(words);
        for (int i = 0; chain == null && i < words.size() - 1
                && (INTERMEDIARIES.contains(words.get(i)) || SHOP_KINDS.contains(words.get(i))); i++) {
            chain = chainOf(words.subList(i + 1, words.size()));
        }
        return chain != null
                ? new CommonMerchant(String.join(" ", chain.starts().getFirst()), chain.name())
                : new CommonMerchant(String.join(" ", words), null);
    }

    /**
     * Le parole senza quelle tecniche. Si ripete finché cambia qualcosa: così il risultato, ripassato di qui, resta
     * uguale. Non si toglie mai tutto: un testo fatto solo di parole tecniche resta com'è.
     */
    private static List<String> essential(List<String> words) {
        List<String> result = words;
        List<String> before;
        do {
            before = result;
            if (PAYMENT_STARTS.contains(result.getFirst())) {
                int first = 0;
                while (first < result.size() && PAYMENT_WORDS.contains(result.get(first))) {
                    first++;
                }
                if (first < result.size()) {
                    result = result.subList(first, result.size());
                }
            }
            if (result.size() > 1 && result.getFirst().equals("WWW")) {
                result = result.subList(1, result.size());
            }
            if (result.size() > 1 && ENDINGS.contains(result.getLast())) {
                result = result.subList(0, result.size() - 1);
            }
        } while (result.size() < before.size());
        return result;
    }

    /** La catena con cui comincia il testo; tra due possibili, quella con la forma più lunga. */
    private static Chain chainOf(List<String> words) {
        record Match(Chain chain, int length) {
        }
        List<Match> matches = new ArrayList<>();
        for (Chain chain : CHAINS) {
            for (List<String> start : chain.starts()) {
                if (startsWith(words, start)) {
                    matches.add(new Match(chain, start.size()));
                }
            }
        }
        return matches.stream().max(Comparator.comparingInt(Match::length)).map(Match::chain).orElse(null);
    }

    private static boolean startsWith(List<String> words, List<String> start) {
        return words.size() >= start.size() && words.subList(0, start.size()).equals(start);
    }

    private static Chain chain(String name, String... starts) {
        return new Chain(name, Arrays.stream(starts).map(s -> List.of(s.split(" "))).toList());
    }
}
