package it.wallettracker.merchant;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Set;

import it.wallettracker.merchant.MerchantGroups.Merchant;
import org.junit.jupiter.api.Test;

/** Test "puri" delle unioni fatte a mano. */
class MerchantGroupsTest {

    private static final List<Set<String>> OWNERS = List.of(Set.of("MARIO", "ROSSI"));

    private static MerchantGroups groups(MerchantLink... links) {
        return new MerchantGroups(List.of(links), OWNERS);
    }

    private static MerchantLink link(String from, String into) {
        return new MerchantLink(from, from, into, into);
    }

    @Test
    void withoutUnionsAMerchantHasItsOwnName() {
        assertThat(groups().of("CONAD  ROMA", null)).isEqualTo(new Merchant("CONAD", "Conad"));
        assertThat(groups().of(null, "Bar  Sport 12")).isEqualTo(new Merchant("BAR SPORT", "Bar Sport 12"));
        assertThat(groups().of(null, " ")).isNull();
        // Il titolare come controparte non è un esercente (MerchantKey): conta la causale.
        assertThat(groups().of("Mario Rossi", "BAR SPORT").key()).isEqualTo("BAR SPORT");
    }

    @Test
    void aUnitedMerchantTakesTheKeyAndTheNameOfTheOther() {
        MerchantGroups groups = groups(link("BAR GINO", "BAR SPORT"));

        assertThat(groups.of(null, "BAR GINO 7")).isEqualTo(new Merchant("BAR SPORT", "BAR SPORT"));
        assertThat(groups.of(null, "BAR SPORT 9")).isEqualTo(new Merchant("BAR SPORT", "BAR SPORT"));
        assertThat(groups.of(null, "BAR LUNA").key()).isEqualTo("BAR LUNA");
    }

    @Test
    void unionsFollowOneAnotherAndRemovingOneBringsBackTheGroupOfBefore() {
        MerchantLink first = link("A NEGOZIO", "B NEGOZIO");
        MerchantLink second = link("B NEGOZIO", "C NEGOZIO");

        assertThat(groups(first, second).of(null, "A NEGOZIO").key()).isEqualTo("C NEGOZIO");
        assertThat(groups(first).of(null, "A NEGOZIO").key()).isEqualTo("B NEGOZIO");
        assertThat(groups(first).of(null, "C NEGOZIO").key()).isEqualTo("C NEGOZIO");
    }

    @Test
    void savedKeysFollowTheRuleOfTodayAndNeverGoInCircles() {
        // Salvata quando CONAD CITY non era ancora riconosciuta come Conad: oggi vale per tutta la catena.
        assertThat(groups(link("CONAD CITY", "SPESA")).of(null, "CONAD").key()).isEqualTo("SPESA");
        // Due unioni che, con le chiavi di oggi, tornerebbero al punto di partenza.
        MerchantGroups circle = groups(link("CONAD CITY", "SPESA"), link("SPESA", "CONAD"));
        assertThat(circle.of(null, "CONAD").key()).isEqualTo(circle.of(null, "SPESA").key());
        // Un'unione diventata inutile: i due sono già la stessa catena.
        assertThat(groups(link("CONAD CITY", "CONAD")).of(null, "CONAD CITY")).isEqualTo(new Merchant("CONAD", "Conad"));
    }
}
