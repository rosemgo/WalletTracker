-- V48: due regole di partenza per causali di Trade Republic che nessuna regola conosceva (docs/31, parte N). Il caso
-- vero è un aumento di capitale: Trade Republic assegna i diritti, l'utente li esercita e compra le azioni nuove, e
-- nell'acquisto addebita per errore la tassa sulle transazioni finanziarie, che poi restituisce.
--
-- 1. "Call on Intermediate Securities for ISIN …": l'esercizio dei diritti di un aumento di capitale, cioè l'acquisto
--    delle azioni nuove (nel file: CAPITAL_INC_CASH, importo negativo). La regola degli acquisti della V26 guarda solo
--    "Buy trade", quindi questo movimento diventava una spesa senza categoria: contava nel Riepilogo e nei budget, e
--    mancava in Investimenti. Ora è un acquisto di titoli, come "Buy trade".
--
-- 2. "FTT incorrectly charged": il rimborso della tassa sulle transazioni finanziarie (FTT, la "Tobin tax") addebitata
--    per errore (nel file: MANUAL_CASH_TRANSFER, importo positivo). Restava un'entrata senza categoria. Va in
--    "Rimborsi fiscali e bonus", non in "Acquisto titoli": la tassa addebitata è dentro l'importo dell'acquisto, ma il
--    rimborso arriva come un movimento a parte, e così resta visibile nella storia delle entrate.
--
-- La categoria si cerca per chiave (builtin_key, V43): vale in italiano e in inglese, anche se l'utente l'ha
-- rinominata. Se l'ha eliminata, la regola c'è lo stesso, senza categoria, e decide solo il tipo.
--
-- I movimenti già presenti prendono le regole alla prossima classificazione: la sincronizzazione, un'importazione o
-- una modifica di una regola. Un movimento a cui l'utente ha scelto il tipo o la categoria a mano resta com'è.
INSERT INTO classification_rule (name, priority, match_field, match_mode, pattern, amount_sign, result_type,
                                 category_id, builtin)
SELECT r.name, r.priority, 'TEXT', r.match_mode, r.pattern, r.amount_sign, r.result_type, c.id, TRUE
FROM (VALUES
    ('Esercizio dei diritti (Trade Republic)',                  20, 'STARTS_WITH', 'Call on Intermediate Securities', 'NEGATIVE', 'SECURITIES_BUY', NULL),
    ('Rimborso della tassa sulle transazioni (Trade Republic)', 10, 'CONTAINS',    'FTT incorrectly charged',         'POSITIVE', 'INCOME',         'TAX_REFUNDS')
) AS r (name, priority, match_mode, pattern, amount_sign, result_type, category_key)
LEFT JOIN category c ON c.builtin_key = r.category_key;
