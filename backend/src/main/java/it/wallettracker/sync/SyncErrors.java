package it.wallettracker.sync;

import java.util.ArrayList;
import java.util.List;

import it.wallettracker.message.ApiException;
import it.wallettracker.message.Message;
import org.springframework.web.client.RestClientException;
import org.springframework.web.client.RestClientResponseException;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Il motivo di un aggiornamento non riuscito, in un messaggio per chi usa l'app (docs/39, parte E). Finisce nell'avviso
 * del Riepilogo e nella pagina Conti; i dettagli tecnici (codice, risposta della banca, stack trace) restano nel log
 * del backend, dove servono a chi deve capire che cosa è successo.
 */
public final class SyncErrors {

    /** Il motivo della banca, nella pagina Conti, non più lungo di così: è una riga, non la risposta intera. */
    static final int MAX_REASON_LENGTH = 200;

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private SyncErrors() {
    }

    public static Message describe(RuntimeException e) {
        if (e instanceof RestClientResponseException response) {
            int status = response.getStatusCode().value();
            if (status == 429) {
                // messaggio: La banca ha ricevuto troppe richieste oggi: riproveremo al prossimo aggiornamento.
                return Message.of("sync.too-many-requests");
            }
            if (status == 408 || status == 504) {
                // Enable Banking aspetta la banca 60 secondi; se non arriva risposta, ci dice 408 (o 504).
                // messaggio: La banca non ha risposto in tempo (Enable Banking l'ha aspettata 60 secondi): di solito è
                //            un rallentamento della banca, che passa da solo. Riproveremo al prossimo aggiornamento.
                return Message.of("sync.bank-timeout");
            }
            if (status == 401 || status == 403) {
                // messaggio: La banca non ha accettato l'accesso: forse il consenso è scaduto o è stato revocato.
                //            Ricollega la banca.
                return Message.of("sync.access-denied");
            }
            if (status >= 500) {
                // messaggio: La banca o Enable Banking non rispondono come dovrebbero: riproveremo al prossimo
                //            aggiornamento.
                return Message.of("sync.bank-unavailable");
            }
            String reason = reason(response.getResponseBodyAsString());
            if (reason != null) {
                // messaggio: La banca ha risposto con un errore (codice {0}): {1}. Riproveremo al prossimo
                //            aggiornamento.
                return Message.of("sync.bank-error-reason", status, Message.verbatim(reason));
            }
            // messaggio: La banca ha risposto con un errore (codice {0}): riproveremo al prossimo aggiornamento.
            return Message.of("sync.bank-error", status);
        }
        if (e instanceof RestClientException) {
            // messaggio: Enable Banking non raggiungibile: controlla la connessione a Internet. Riproveremo al
            //            prossimo aggiornamento.
            return Message.of("sync.unreachable");
        }
        // I nostri errori con un messaggio per l'utente (per esempio "Enable Banking non è ancora configurato").
        if (e instanceof ApiException api) {
            return api.message();
        }
        // messaggio: Errore imprevisto durante l'aggiornamento: i dettagli sono nel log del backend.
        return Message.of("sync.unexpected");
    }

    /**
     * Il motivo scritto da Enable Banking nella risposta d'errore, così com'è (in inglese): il codice ({@code "error"},
     * es. {@code WRONG_TRANSACTIONS_PERIOD}) e la spiegazione ({@code "message"}), separati da " · ". Null se la
     * risposta non è il JSON di Enable Banking (una pagina HTML di un proxy, niente) o non dice niente di utile.
     */
    static String reason(String body) {
        if (body == null || body.isBlank()) {
            return null;
        }
        JsonNode json;
        try {
            json = JSON.readTree(body);
        } catch (JacksonException e) {
            return null;
        }
        if (json == null || !json.isObject()) {
            return null;
        }
        List<String> parts = new ArrayList<>();
        for (String field : List.of("error", "message")) {
            JsonNode part = json.path(field);
            if (part.isString() && !part.asString().isBlank() && !parts.contains(part.asString().trim())) {
                parts.add(part.asString().trim());
            }
        }
        if (parts.isEmpty()) {
            return null;
        }
        // Il punto finale lo mette già la frase che contiene il motivo.
        String reason = String.join(" · ", parts).replaceAll("\\s+", " ").replaceAll("[.\\s]+$", "");
        if (reason.isEmpty()) {
            return null;
        }
        return reason.length() <= MAX_REASON_LENGTH ? reason : reason.substring(0, MAX_REASON_LENGTH - 1) + "…";
    }
}
