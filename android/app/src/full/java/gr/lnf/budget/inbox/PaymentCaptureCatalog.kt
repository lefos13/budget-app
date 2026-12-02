package gr.lnf.budget.inbox

/**
 * The banking and wallet apps whose notifications may describe an outgoing payment.
 *
 * Package names mirror `src/lib/greek-banks.ts` and the `<queries>` block in the main manifest so
 * the settings UI, the parser and `PackageManager` visibility all agree on the same catalog.
 */
object PaymentCaptureCatalog {

    val SUPPORTED_APPS: Map<String, String> = linkedMapOf(
        "com.google.android.apps.walletnfcrel" to "Google Wallet",
        "com.nbg.mobile" to "NBG",
        "com.eurobank.mobile" to "Eurobank",
        "gr.winbank.mobile.redesign" to "Piraeus",
        "gr.winbank.mobile" to "Piraeus",
        "gr.alpha.retail" to "Alpha Bank",
        "gr.alpha.mobilebanking" to "Alpha Bank",
        "com.revolut.revolut" to "Revolut",
        "gr.viva.vivagr" to "Viva Wallet",
        "gr.cosmote.payzy" to "payzy",
        "com.optimabank.mobile" to "Optima bank",
        "eu.afse.omnia.attica" to "Attica Bank"
    )

    val ALL_SUPPORTED_PACKAGES: Set<String> = SUPPORTED_APPS.keys

    /**
     * Every supported app is monitored until the user explicitly unchecks one, which keeps the
     * default household flow (Wallet + the bank they actually use) working with no configuration.
     */
    val DEFAULT_ALLOWED_PACKAGES: Set<String> = ALL_SUPPORTED_PACKAGES

    fun sourceAppForPackage(packageName: String): String? = SUPPORTED_APPS[packageName]
}
