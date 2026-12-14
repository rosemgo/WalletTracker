package it.wallettracker.sync;

import static it.wallettracker.message.TestMessages.text;
import static org.assertj.core.api.Assertions.assertThat;

import java.nio.charset.StandardCharsets;

import it.wallettracker.bank.enablebanking.EnableBankingNotConfiguredException;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.client.HttpClientErrorException;
import org.springframework.web.client.HttpServerErrorException;
import org.springframework.web.client.ResourceAccessException;

/** Gli errori dell'aggiornamento, in frasi per chi usa l'app: mai il nome di un'eccezione o un codice HTTP grezzo. */
class SyncErrorsTest {

    @Test
    void theErrorsOfTheBankBecomeSentences() {
        assertThat(text(SyncErrors.describe(error(HttpStatus.TOO_MANY_REQUESTS)))).contains("troppe richieste");
        assertThat(text(SyncErrors.describe(error(HttpStatus.UNAUTHORIZED)))).contains("Ricollega la banca");
        assertThat(text(SyncErrors.describe(error(HttpStatus.FORBIDDEN)))).contains("consenso");
        assertThat(text(SyncErrors.describe(HttpServerErrorException.create(HttpStatus.BAD_GATEWAY, "Bad Gateway", null,
                "{}".getBytes(StandardCharsets.UTF_8), StandardCharsets.UTF_8)))).contains("non rispondono");
        assertThat(text(SyncErrors.describe(error(HttpStatus.UNPROCESSABLE_ENTITY)))).contains("codice 422");
        assertThat(text(SyncErrors.describe(new ResourceAccessException("Connection refused"))))
                .contains("connessione a Internet");
    }

    @Test
    void aBankThatDoesNotAnswerInTimeIsSaidInWords() {
        String timeout = text(SyncErrors.describe(error(HttpStatus.REQUEST_TIMEOUT)));
        assertThat(timeout).contains("non ha risposto in tempo").doesNotContain("408");
        assertThat(text(SyncErrors.describe(HttpServerErrorException.create(HttpStatus.GATEWAY_TIMEOUT, "Gateway Timeout",
                null, "{}".getBytes(StandardCharsets.UTF_8), StandardCharsets.UTF_8))))
                .contains("non ha risposto in tempo");
    }

    @Test
    void theOtherErrorsShowTheReasonOfEnableBanking() {
        String body = "{\"code\": 422, \"message\": \"Wrong transactions period requested.\","
                + " \"error\": \"WRONG_TRANSACTIONS_PERIOD\", \"detail\": null}";
        assertThat(text(SyncErrors.describe(error(HttpStatus.UNPROCESSABLE_ENTITY, body)))).isEqualTo(
                "La banca ha risposto con un errore (codice 422): WRONG_TRANSACTIONS_PERIOD · Wrong transactions period"
                        + " requested. Riproveremo al prossimo aggiornamento.");
        // Una risposta che non è di Enable Banking (una pagina HTML): solo il codice.
        assertThat(text(SyncErrors.describe(error(HttpStatus.NOT_FOUND, "<html>Not Found</html>"))))
                .isEqualTo("La banca ha risposto con un errore (codice 404): riproveremo al prossimo aggiornamento.");
    }

    @Test
    void theReasonIsOneShortLine() {
        assertThat(SyncErrors.reason(null)).isNull();
        assertThat(SyncErrors.reason("[]")).isNull();
        assertThat(SyncErrors.reason("{\"detail\": \"x\"}")).isNull();
        assertThat(SyncErrors.reason("{\"error\": \"SAME\", \"message\": \"SAME\"}")).isEqualTo("SAME");
        assertThat(SyncErrors.reason("{\"message\": \"two\\n lines.\"}")).isEqualTo("two lines");
        String longReason = SyncErrors.reason("{\"message\": \"" + "x".repeat(500) + "\"}");
        assertThat(longReason).hasSize(SyncErrors.MAX_REASON_LENGTH).endsWith("…");
    }

    @Test
    void ourOwnMessagesStayAndTheUnexpectedOnesPointToTheLog() {
        String notConfigured = text(SyncErrors.describe(new EnableBankingNotConfiguredException()));
        assertThat(notConfigured).contains("Impostazioni").doesNotContain("Exception").doesNotContain("409");
        assertThat(text(SyncErrors.describe(new IllegalStateException("boom"))))
                .isEqualTo("Errore imprevisto durante l'aggiornamento: i dettagli sono nel log del backend.");
    }

    private static HttpClientErrorException error(HttpStatus status) {
        return error(status, "{\"detail\": \"x\"}");
    }

    private static HttpClientErrorException error(HttpStatus status, String body) {
        return HttpClientErrorException.create(status, status.getReasonPhrase(), null,
                body.getBytes(StandardCharsets.UTF_8), StandardCharsets.UTF_8);
    }
}
