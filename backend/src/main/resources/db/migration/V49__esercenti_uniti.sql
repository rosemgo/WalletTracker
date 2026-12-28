-- V49: gli esercenti uniti a mano (docs/esercenti-uniti.md).
--
-- La banca scrive lo stesso negozio in modi diversi. Le catene più note l'app le riunisce da sola (CommonMerchant); gli
-- altri li unisce l'utente, con "Unisci con un altro esercente". Una riga vuol dire: "merchant_key si conta insieme a
-- into_key". Le due chiavi sono quelle del nome comune (CommonMerchant), non quelle precise di MerchantKey.
--
-- Un gruppo è un albero: se A è unito a B e poi B a C, le righe sono due e il gruppo si chiama come C. Così "Separa"
-- toglie una riga sola, e tutto il resto torna com'era prima di quell'unione.
--
-- I nomi si salvano perché nel periodo guardato l'esercente che dà il nome al gruppo può non avere movimenti.
-- Conta solo per raggruppare e mostrare: abbonamenti, suggerimenti e risposte dell'IA usano la chiave precisa.
CREATE TABLE merchant_link (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    merchant_key  TEXT        NOT NULL,
    merchant_name TEXT        NOT NULL,
    into_key      TEXT        NOT NULL,
    into_name     TEXT        NOT NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_merchant_link UNIQUE (merchant_key), -- un esercente sta in un gruppo solo
    CONSTRAINT ck_merchant_link_different CHECK (merchant_key <> into_key)
);
