package it.wallettracker.merchant;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;

import it.wallettracker.subscription.MerchantKey;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

/** Test "puri" del nome comune: dai testi delle banche, passando dalla chiave precisa come fa l'app. */
class CommonMerchantTest {

    private static CommonMerchant common(String text) {
        return CommonMerchant.of(MerchantKey.of(null, text, List.of()));
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
            // I casi visti dall'utente in Analisi.
            "Amazon.it                                  | Amazon",
            "Amazon* AI9hx0y25                          | Amazon",
            "Www.amazon.* BI8yv16r4                     | Amazon",
            "Conad Supermercato Con                     | Conad",
            "CONAD                                      | Conad",
            "Carrefour - Via G. Bov                     | Carrefour",
            "Paypal *Paga in 3 Rate 0689386461 Ita      | PayPal · Paga in 3 rate",
            "Paypal *paga In 3 Rate                     | PayPal · Paga in 3 rate",
            // Le parole intorno al nome.
            "AMZN Mktp IT*2X4                           | Amazon",
            "SUPERMERCATO CONAD ROMA                    | Conad",
            "PAYPAL *AMAZON                             | Amazon",
            "Pagamento POS AMAZON.IT                    | Amazon",
            "Pagamento carta del 03/10/2026 alle 10:12 presso NETFLIX.COM 4521 | Netflix",
            "McDonald's 1234 Roma                       | McDonald's",
            // La forma più lunga vince.
            "AMAZON WEB SERVICES EMEA                   | Amazon Web Services",
            "UBER *EATS                                 | Uber Eats",
            "UBER *TRIP                                 | Uber",
    })
    void theKnownChainsAreRecognised(String text, String name) {
        assertThat(common(text).name()).isEqualTo(name);
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', value = {
            // Nomi che si somigliano ma sono negozi diversi: nessuna unione da sola.
            "FARMACIA            | FARMACIA ROSSI",
            "BAR                 | BAR SPORT",
            "PAYPAL *PIZZERIA    | PAYPAL *LIBRERIA",
            "PAM LOCAL           | PAMELA PARRUCCHIERA",
            "PENNY MARKET        | PENNYLANE PUB",
            "AMAZON WEB SERVICES | AMAZON",
            "PRELIEVO PRESSO CONAD | CONAD",
    })
    void similarNamesStayApart(String one, String other) {
        assertThat(common(one).key()).isNotEqualTo(common(other).key());
    }

    @Test
    void anUnknownShopLosesOnlyTheTechnicalWords() {
        assertThat(common("PIZZERIA DA GINO ITA")).isEqualTo(new CommonMerchant("PIZZERIA DA GINO", null));
        assertThat(common("www.pizzeriadagino.it")).isEqualTo(new CommonMerchant("PIZZERIADAGINO", null));
        assertThat(common("Pagamento carta del 03/10/2026 presso PIZZERIA DA GINO"))
                .isEqualTo(new CommonMerchant("PIZZERIA DA GINO", null));
        // Un testo fatto solo di parole tecniche resta com'è: niente chiavi vuote.
        assertThat(common("Pagamento POS 1234").key()).isEqualTo("PAGAMENTO POS");
        assertThat(common("WWW").key()).isEqualTo("WWW");
        assertThat(CommonMerchant.of(null)).isNull();
    }

    /** Le unioni salvate ripassano dalla regola quando si leggono: una chiave già comune non deve cambiare. */
    @ParameterizedTest
    @ValueSource(strings = {"Amazon.it", "WWW POS BAR COM ITA", "PAYPAL *paga in 3 rate", "PAYPAL *AMAZON",
            "Pagamento carta presso WWW.PIZZERIA.COM ITA", "McDonald's", "SUPERMERCATO CONAD", "Acqua & Sapone 12",
            "NaturaSì", "POS WWW POS", "FARMACIA ROSSI"})
    void applyingTheRuleTwiceChangesNothing(String text) {
        CommonMerchant once = common(text);
        assertThat(CommonMerchant.of(once.key())).isEqualTo(once);
    }
}
