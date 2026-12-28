package it.wallettracker.merchant;

import java.util.List;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/** I record delle API degli esercenti (docs/esercenti-uniti.md). */
public final class MerchantDtos {

    private MerchantDtos() {
    }

    /**
     * {@code GET /api/merchants}: gli esercenti di tutte le spese e le entrate, e le unioni fatte dall'utente.
     */
    public record Merchants(List<MerchantItem> merchants, List<Union> unions) {
    }

    /**
     * Un esercente (o un gruppo di esercenti uniti).
     *
     * @param movements quanti movimenti, in tutta la storia
     */
    public record MerchantItem(String key, String name, int movements) {
    }

    /**
     * Un'unione fatta dall'utente.
     *
     * @param id       per separarli
     * @param groupKey il gruppo in cui è finito l'esercente
     * @param name     l'esercente unito
     * @param intoName quello a cui è stato unito
     */
    public record Union(Long id, String groupKey, String name, String intoName) {
    }

    /** Il corpo di {@code POST /api/merchants/unions}: {@code key} si conterà insieme a {@code intoKey}. */
    public record UnionRequest(@NotBlank @Size(max = 100) String key, @NotBlank @Size(max = 100) String intoKey) {
    }

    /** La risposta: il gruppo che ne è nato, e l'unione da togliere per annullare. */
    public record UnionResult(Long id, String key, String name) {
    }
}
