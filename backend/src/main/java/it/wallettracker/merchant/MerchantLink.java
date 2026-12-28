package it.wallettracker.merchant;

import java.time.Instant;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

/** Un esercente unito a un altro dall'utente (V49, docs/esercenti-uniti.md): il primo si conta insieme al secondo. */
@Entity
@Table(name = "merchant_link")
public class MerchantLink {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "merchant_key", nullable = false)
    private String merchantKey;

    @Column(name = "merchant_name", nullable = false)
    private String merchantName;

    @Column(name = "into_key", nullable = false)
    private String intoKey;

    @Column(name = "into_name", nullable = false)
    private String intoName;

    @Column(name = "created_at", nullable = false)
    private Instant createdAt;

    protected MerchantLink() {
    }

    public MerchantLink(String merchantKey, String merchantName, String intoKey, String intoName) {
        this.merchantKey = merchantKey;
        this.merchantName = merchantName;
        this.intoKey = intoKey;
        this.intoName = intoName;
        this.createdAt = Instant.now();
    }

    public Long getId() {
        return id;
    }

    public String getMerchantKey() {
        return merchantKey;
    }

    public String getMerchantName() {
        return merchantName;
    }

    public String getIntoKey() {
        return intoKey;
    }

    public String getIntoName() {
        return intoName;
    }
}
