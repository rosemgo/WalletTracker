package it.wallettracker.merchant;

import it.wallettracker.merchant.MerchantDtos.Merchants;
import it.wallettracker.merchant.MerchantDtos.UnionRequest;
import it.wallettracker.merchant.MerchantDtos.UnionResult;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * Le API degli esercenti (docs/esercenti-uniti.md):
 * <ul>
 *   <li>{@code GET    /api/merchants}             gli esercenti e le unioni fatte;</li>
 *   <li>{@code POST   /api/merchants/unions}      "Unisci": il primo si conta insieme al secondo;</li>
 *   <li>{@code DELETE /api/merchants/unions/{id}} "Separa", o "Annulla" (204).</li>
 * </ul>
 */
@RestController
@RequestMapping("/api/merchants")
public class MerchantController {

    private final MerchantService merchantService;

    public MerchantController(MerchantService merchantService) {
        this.merchantService = merchantService;
    }

    @GetMapping
    public Merchants merchants() {
        return merchantService.merchants();
    }

    @PostMapping("/unions")
    public UnionResult unite(@Valid @RequestBody UnionRequest request) {
        return merchantService.unite(request.key(), request.intoKey());
    }

    @DeleteMapping("/unions/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void separate(@PathVariable Long id) {
        merchantService.separate(id);
    }
}
