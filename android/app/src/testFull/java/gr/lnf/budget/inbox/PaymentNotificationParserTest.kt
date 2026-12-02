package gr.lnf.budget.inbox

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * Real-world-shaped notification fixtures (anonymized amounts/merchants) across the Greek banks,
 * wallets and both languages. Runs on the plain JVM: the parser has no Android dependencies.
 */
class PaymentNotificationParserTest {

    private val all = PaymentCaptureCatalog.ALL_SUPPORTED_PACKAGES

    private fun parse(
        packageName: String,
        title: String?,
        text: String? = null,
        bigText: String? = null,
        subText: String? = null,
        allowedPackages: Set<String> = all
    ): ParsedPaymentNotification? = PaymentNotificationParser.parse(
        packageName = packageName,
        title = title,
        text = text,
        bigText = bigText,
        subText = subText,
        postedAtMs = 1_700_000_000_000L,
        allowedPackages = allowedPackages
    )

    private fun assertDebit(
        packageName: String,
        title: String?,
        expectedAmount: Double,
        expectedCurrency: String,
        expectedMerchant: String,
        text: String? = null
    ) {
        val parsed = parse(packageName, title, text)
        assertNotNull("expected a payment for $title", parsed)
        assertEquals(expectedAmount, parsed!!.amount, 0.001)
        assertEquals(expectedCurrency, parsed.currency)
        assertEquals(expectedMerchant, parsed.merchant)
        assertEquals(2, parsed.merchantSpecificity)
        assertNotNull(parsed.sourceApp)
    }

    @Test
    fun parsesGreekCommaAndThousandSeparators() {
        assertDebit(
            "com.nbg.mobile",
            "Αγορά €24,80 στο ΑΒ Βασιλόπουλος",
            24.80,
            "EUR",
            "ΑΒ Βασιλόπουλος"
        )
        assertDebit(
            "com.eurobank.mobile",
            "Χρέωση 1.234,56 € σε ΚΩΤΣΟΒΟΛΟΣ",
            1234.56,
            "EUR",
            "ΚΩΤΣΟΒΟΛΟΣ"
        )
    }

    @Test
    fun parsesEnglishDotDecimalsAndForeignCurrencies() {
        assertDebit(
            "gr.alpha.retail",
            "Paid €13.99 to Netflix.com",
            13.99,
            "EUR",
            "Netflix.com"
        )
        assertDebit(
            "com.revolut.revolut",
            "$19.99 spent at Amazon",
            19.99,
            "USD",
            "Amazon"
        )
        assertDebit(
            "com.revolut.revolut",
            "Paid £7.50 to Pret A Manger",
            7.50,
            "GBP",
            "Pret A Manger"
        )
    }

    @Test
    fun parsesGoogleWalletTapPaymentsFromTheTitle() {
        assertDebit(
            "com.google.android.apps.walletnfcrel",
            "Σκλαβενίτης",
            42.10,
            "EUR",
            "Σκλαβενίτης",
            text = "€42.10 •• 4821"
        )
        assertDebit(
            "com.google.android.apps.walletnfcrel",
            "Σκλαβενίτης",
            42.10,
            "EUR",
            "Σκλαβενίτης",
            text = "42,10 € με Visa"
        )
    }

    @Test
    fun parsesTheRemainingSupportedBanksAndWallets() {
        assertDebit(
            "gr.winbank.mobile.redesign",
            "Πληρωμή 8,90 € προς COFFEE ISLAND",
            8.90,
            "EUR",
            "COFFEE ISLAND"
        )
        assertDebit(
            "gr.alpha.mobilebanking",
            "Χρέωση κάρτας 30,00 € στην Aegean",
            30.00,
            "EUR",
            "Aegean"
        )
        assertDebit(
            "gr.viva.vivagr",
            "Πληρωμή 25,00 € σε Viva Merchant",
            25.00,
            "EUR",
            "Viva Merchant"
        )
        assertDebit(
            "gr.cosmote.payzy",
            "Αγορά 4,20 € στο kiosk",
            4.20,
            "EUR",
            "kiosk"
        )
        assertDebit(
            "com.optimabank.mobile",
            "Αγορά 3,10 € στο bakery",
            3.10,
            "EUR",
            "bakery"
        )
        assertDebit(
            "eu.afse.omnia.attica",
            "Paid 6.40 EUR to Parking",
            6.40,
            "EUR",
            "Parking"
        )
    }

    @Test
    fun rejectsOtpCreditsBalancesAndMarketing() {
        assertNull(parse("com.nbg.mobile", "Κωδικός επιβεβαίωσης 482910 για αγορά €85.00"))
        assertNull(parse("com.eurobank.mobile", "Πίστωση €500.00 στο λογαριασμό σας"))
        assertNull(parse("com.revolut.revolut", "Refund of €12.90 from Zara"))
        assertNull(parse("com.nbg.mobile", "Κατάθεση μισθοδοσίας €1,800.00"))
        assertNull(parse("gr.alpha.retail", "Διαθέσιμο υπόλοιπο €2,450.10"))
        assertNull(parse("gr.viva.vivagr", "Προσφορά 10% cashback σε αγορές άνω των €50"))
    }

    @Test
    fun rejectsUnknownPackagesAndPackagesRemovedFromTheAllowlist() {
        assertNull(parse("com.whatsapp", "Paid €19.99 to Amazon"))
        assertNull(
            parse(
                "com.nbg.mobile",
                "Αγορά €24,80 στο ΑΒ Βασιλόπουλος",
                allowedPackages = all - "com.nbg.mobile"
            )
        )
    }

    @Test
    fun splitFieldBankTitleDoesNotOverrideMerchantInBody() {
        assertDebit(
            "com.nbg.mobile", "Eurobank", 24.80, "EUR", "ΑΒ Βασιλόπουλος",
            text = "Αγορά €24,80 στο ΑΒ Βασιλόπουλος"
        )
        assertDebit(
            "com.revolut.revolut", "Revolut", 13.99, "EUR", "Netflix.com",
            text = "Paid €13.99 to Netflix.com"
        )
    }
}
