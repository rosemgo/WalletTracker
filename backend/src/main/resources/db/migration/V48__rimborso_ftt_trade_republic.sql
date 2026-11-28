-- V48: una regola di partenza per i rimborsi della tassa sulle transazioni finanziarie di Trade Republic (docs/31,
-- parte N).
--
-- Quando Trade Republic addebita per errore la tassa sulle transazioni finanziarie (FTT, la "Tobin tax") e poi la
-- restituisce, nel suo file il rimborso è una riga "MANUAL_CASH_TRANSFER" con la causale "FTT incorrectly charged" e
-- l'importo positivo. Nessuna regola la riconosceva: restava un'entrata senza categoria. Il caso vero: 3,29 € di FTT
-- addebitati con l'esercizio dei diritti di un aumento di capitale, e restituiti qualche giorno dopo.
--
-- Va in "Rimborsi fiscali e bonus" (un'entrata), non in "Acquisto titoli": la tassa addebitata è dentro l'importo
-- dell'acquisto, ma il rimborso arriva come un movimento a parte, e così resta visibile nella storia delle entrate.
--
-- La categoria si cerca per chiave (builtin_key, V43): vale in italiano e in inglese, anche se l'utente l'ha
-- rinominata. Se l'ha eliminata, la regola c'è lo stesso, senza categoria, e decide solo il tipo.
--
-- I movimenti già presenti prendono la regola alla prossima classificazione: la sincronizzazione, un'importazione o
-- una modifica di una regola. Un movimento a cui l'utente ha scelto il tipo o la categoria a mano resta com'è.
INSERT INTO classification_rule (name, priority, match_field, match_mode, pattern, amount_sign, result_type,
                                 category_id, builtin)
SELECT 'Rimborso della tassa sulle transazioni (Trade Republic)', 10, 'TEXT', 'CONTAINS', 'FTT incorrectly charged',
       'POSITIVE', 'INCOME', c.id, TRUE
FROM (SELECT 1) AS one
LEFT JOIN category c ON c.builtin_key = 'TAX_REFUNDS';
