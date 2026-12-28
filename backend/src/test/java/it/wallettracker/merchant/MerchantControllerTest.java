package it.wallettracker.merchant;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.UnsupportedEncodingException;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.List;

import com.jayway.jsonpath.JsonPath;
import it.wallettracker.IntegrationTestConfiguration;
import it.wallettracker.account.Account;
import it.wallettracker.account.AccountRepository;
import it.wallettracker.category.Category;
import it.wallettracker.category.CategoryRepository;
import it.wallettracker.classification.ClassificationService;
import it.wallettracker.connection.BankConnection;
import it.wallettracker.connection.BankConnectionRepository;
import it.wallettracker.transaction.BankTransaction;
import it.wallettracker.transaction.BankTransactionRepository;
import it.wallettracker.transaction.TransactionStatus;
import it.wallettracker.transaction.TransactionType;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.assertj.MockMvcTester;
import org.springframework.test.web.servlet.assertj.MvcTestResult;

/**
 * Gli esercenti raggruppati, con un database vero (V49 compresa): Analisi, i movimenti di un esercente, la scheda, e
 * "Unisci" e "Separa". I dati sono inventati, con la forma di quelli visti dall'utente.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import(IntegrationTestConfiguration.class)
class MerchantControllerTest {

    @Autowired
    MockMvcTester mvc;

    @Autowired
    ClassificationService classificationService;

    @Autowired
    BankTransactionRepository transactionRepository;

    @Autowired
    AccountRepository accountRepository;

    @Autowired
    BankConnectionRepository connectionRepository;

    @Autowired
    CategoryRepository categoryRepository;

    @Autowired
    MerchantLinkRepository linkRepository;

    private Account account;
    private int counter;
    private final LocalDate today = LocalDate.now();

    private BankTransaction amazonSite;
    private BankTransaction amazonOrder;

    @BeforeEach
    void history() {
        BankConnection connection = connectionRepository.save(new BankConnection("Banca Alfa", "IT", "session-1",
                Instant.now().plus(90, ChronoUnit.DAYS)));
        account = accountRepository.save(new Account(connection, "key-1", "uid-1", null, "Carta di credito", "EUR"));
        amazonSite = purchase("-70.00", "Amazon.it", "Shopping");
        amazonOrder = purchase("-56.00", "AMAZON* AI9HX0Y25", "Shopping");
        purchase("-6.00", "WWW.AMAZON.* BI8YV16R4", "Istruzione e formazione");
        purchase("-34.00", "CONAD SUPERMERCATO CON", "Spesa alimentare");
        purchase("-24.00", "CONAD", "Spesa alimentare");
        purchase("-9.00", "BAR SPORT", "Bar e ristoranti");
        purchase("-5.00", "BAR DA GINO", "Bar e ristoranti");
        purchase("-3.00", "CHIOSCO GINO 12", "Bar e ristoranti");
        classificationService.classifyAll();
    }

    @AfterEach
    void cleanDatabase() {
        linkRepository.deleteAll();
        transactionRepository.deleteAll();
        accountRepository.deleteAll();
        connectionRepository.deleteAll();
    }

    @Test
    void analysisCountsAChainOnceAndItsMovementsAreExactlyThose() {
        String groups = groupsOfToday();

        assertThat(JsonPath.<List<String>>read(groups, "$.groups[*].name"))
                .containsExactly("Amazon", "Conad", "BAR SPORT", "BAR DA GINO", "CHIOSCO GINO 12");
        assertThat(JsonPath.<Double>read(groups, "$.groups[0].amount")).isEqualTo(132.0);
        assertThat(JsonPath.<Integer>read(groups, "$.groups[0].movements")).isEqualTo(3);

        // La riga promette 3 movimenti: l'elenco dà quelli, con il testo della banca.
        String page = get("/api/transactions?merchant=AMAZON");
        assertThat(JsonPath.<List<String>>read(page, "$.items[*].description"))
                .containsExactlyInAnyOrder("Amazon.it", "AMAZON* AI9HX0Y25", "WWW.AMAZON.* BI8YV16R4");
        // Insieme agli altri filtri, e senza risultati.
        Long books = category("Istruzione e formazione").getId();
        assertThat(total("/api/transactions?merchant=AMAZON&categoryId=" + books)).isEqualTo(1);
        assertThat(total("/api/transactions?merchant=AMAZON&text=conad")).isZero();
        assertThat(total("/api/transactions?merchant=AMAZON&to=" + today.minusDays(1))).isZero();
        assertThat(total("/api/transactions?merchant=NESSUNO")).isZero();
        assertThat(total("/api/transactions?merchant=")).isEqualTo(8);
        assertThat(mvc.get().uri("/api/transactions?merchant=" + "A".repeat(101)).exchange()).hasStatus(400);
    }

    @Test
    void theDetailSummarisesTheGroupButMovesOnlyTheSameText() {
        String detail = get("/api/transactions/" + amazonSite.getId());

        assertThat(JsonPath.<String>read(detail, "$.merchant.key")).isEqualTo("AMAZON");
        assertThat(JsonPath.<String>read(detail, "$.merchant.name")).isEqualTo("Amazon");
        assertThat(JsonPath.<Integer>read(detail, "$.merchant.movements")).isEqualTo(3);
        assertThat(JsonPath.<Double>read(detail, "$.merchant.total")).isEqualTo(-132.0);
        // Il consiglio sulla regola guarda i movimenti con questo testo: sono in una categoria sola.
        assertThat(JsonPath.<Integer>read(detail, "$.merchant.categories")).isEqualTo(1);
        // Lo spostamento in blocco resta prudente: l'ordine "AMAZON*" non si propone cambiando "Amazon.it".
        String similar = get("/api/transactions/" + amazonSite.getId() + "/similar?categoryId="
                + category("Shopping").getId());
        assertThat(JsonPath.<List<Object>>read(similar, "$")).isEmpty();
    }

    @Test
    void unitingTwoMerchantsCountsThemTogetherAndSeparatingUndoesIt() {
        String union = unite("CHIOSCO GINO", "BAR DA GINO", 200);
        assertThat(JsonPath.<String>read(union, "$.key")).isEqualTo("BAR DA GINO");
        assertThat(names()).containsExactly("Amazon", "Conad", "BAR SPORT", "BAR DA GINO");
        assertThat(total("/api/transactions?merchant=BAR DA GINO")).isEqualTo(2);
        assertThat(total("/api/transactions?merchant=CHIOSCO GINO")).isEqualTo(2); // la chiave di prima vale ancora

        // Il gruppo si unisce tutto intero a un altro.
        String second = unite("BAR DA GINO", "BAR SPORT", 200);
        assertThat(total("/api/transactions?merchant=BAR SPORT")).isEqualTo(3);
        String merchants = get("/api/merchants");
        assertThat(JsonPath.<List<String>>read(merchants, "$.merchants[*].name"))
                .containsExactly("Amazon", "BAR SPORT", "Conad");
        assertThat(JsonPath.<List<String>>read(merchants, "$.unions[*].name"))
                .containsExactly("CHIOSCO GINO", "BAR DA GINO");
        assertThat(JsonPath.<List<String>>read(merchants, "$.unions[*].groupKey"))
                .containsExactly("BAR SPORT", "BAR SPORT");

        // "Annulla" della seconda: torna il gruppo di prima, con la prima unione al suo posto.
        assertThat(separate(JsonPath.<Integer>read(second, "$.id"))).hasStatus(204);
        assertThat(total("/api/transactions?merchant=BAR DA GINO")).isEqualTo(2);
        assertThat(separate(JsonPath.<Integer>read(union, "$.id"))).hasStatus(204);
        assertThat(separate(JsonPath.<Integer>read(union, "$.id"))).hasStatus(204); // due tocchi: niente errore
        assertThat(names()).hasSize(5);
    }

    @Test
    void aChainCanJoinAnotherNameAndTheSuggestionsStayOnTheExactText() {
        unite("CONAD", "AMAZON", 200);
        assertThat(total("/api/transactions?merchant=AMAZON")).isEqualTo(5);

        // Un movimento Conad senza categoria: la storia di Amazon non c'entra, anche se l'utente li ha uniti.
        amazonOrder.setManualCategory(category("Shopping"));
        transactionRepository.save(amazonOrder);
        BankTransaction plain = purchase("-8.00", "CONAD CITY", null);
        classificationService.classifyAll();
        assertThat(JsonPath.<List<String>>read(get("/api/category-suggestions"), "$[*].merchantKey"))
                .doesNotContain("CONAD CITY");
        assertThat(JsonPath.<Object>read(get("/api/transactions/" + plain.getId()), "$.suggestion")).isNull();
    }

    @Test
    void aLastingNameHasNoDigitsOfTheBankButKeepsOursAsTheyAre() {
        purchase("-30.00", "PayPal Paga in 3 rate 1234", null);
        purchase("-7.00", "EDICOLA 0457 DEL CORSO", null);
        classificationService.classifyAll(); // il tipo: senza, non sono ancora spese
        assertThat(JsonPath.<List<String>>read(get("/api/merchants"), "$.merchants[*].name"))
                .contains("PayPal · Paga in 3 rate", "EDICOLA DEL CORSO");
        assertThat(JsonPath.<String>read(unite("EDICOLA DEL CORSO", "PAYPAL PAGA IN RATE", 200), "$.name"))
                .isEqualTo("PayPal · Paga in 3 rate");
        assertThat(names()).contains("PayPal · Paga in 3 rate");
    }

    @Test
    void impossibleUnionsAreRefused() {
        unite("BAR DA GINO", "BAR SPORT", 200);
        unite("BAR SPORT", "BAR DA GINO", 400); // sono già insieme
        unite("CONAD", "CONAD", 400);
        unite("CONAD", "NEGOZIO MAI VISTO", 404);
        unite("", "CONAD", 400);
        assertThat(linkRepository.count()).isEqualTo(1);
    }

    private List<String> names() {
        return JsonPath.read(groupsOfToday(), "$.groups[*].name");
    }

    private String groupsOfToday() {
        return get("/api/explore/groups?metric=EXPENSES&by=MERCHANT&from=" + today + "&to=" + today);
    }

    private int total(String uri) {
        return JsonPath.read(get(uri), "$.totalItems");
    }

    private String get(String uri) {
        // Un modello con le variabili: gli spazi delle chiavi ("BAR SPORT") li codifica Spring.
        MvcTestResult result = mvc.get().uri(uri).exchange();
        assertThat(result).hasStatusOk();
        return body(result);
    }

    private String unite(String key, String intoKey, int status) {
        MvcTestResult result = mvc.post().uri("/api/merchants/unions").contentType(MediaType.APPLICATION_JSON)
                .content("{\"key\": \"%s\", \"intoKey\": \"%s\"}".formatted(key, intoKey)).exchange();
        assertThat(result).hasStatus(status);
        return body(result);
    }

    private MvcTestResult separate(int id) {
        return mvc.delete().uri("/api/merchants/unions/{id}", id).exchange();
    }

    private static String body(MvcTestResult result) {
        try {
            return result.getResponse().getContentAsString();
        } catch (UnsupportedEncodingException e) {
            throw new IllegalStateException(e);
        }
    }

    private Category category(String name) {
        return categoryRepository.findByNameIgnoreCase(name).orElseThrow();
    }

    private BankTransaction purchase(String amount, String text, String category) {
        BankTransaction transaction = new BankTransaction(account, "tx-" + (++counter), TransactionStatus.BOOKED, today,
                null, new BigDecimal(amount), "EUR", null, text, "{}");
        transaction.setManualType(TransactionType.EXPENSE);
        if (category != null) {
            transaction.setManualCategory(category(category));
        }
        return transactionRepository.save(transaction);
    }
}
