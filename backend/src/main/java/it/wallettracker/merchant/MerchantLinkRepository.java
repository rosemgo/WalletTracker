package it.wallettracker.merchant;

import java.util.List;

import org.springframework.data.jpa.repository.JpaRepository;

public interface MerchantLinkRepository extends JpaRepository<MerchantLink, Long> {

    /** Le unioni, dalla prima fatta: MerchantGroups le legge in quest'ordine. */
    List<MerchantLink> findAllByOrderById();
}
