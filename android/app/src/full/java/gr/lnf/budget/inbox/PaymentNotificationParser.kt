package gr.lnf.budget.inbox

import java.text.Normalizer
import java.util.Locale

/** A notification that the on-device parser accepted as an outgoing payment. */
data class ParsedPaymentNotification(
    val amount: Double,
    val currency: String,
    val merchant: String,
    val merchantSpecificity: Int,
    val sourceApp: String,
    val sourcePackage: String,
    val capturedAtMs: Long,
    val rawSummary: String
)

/**
 * Pure Kotlin payment-notification parser: no Android runtime dependencies, so the whole rule set
 * runs in a plain JVM unit test. It mirrors `src/lib/payment-inbox.ts` (OTP/credit/balance/marketing
 * exclusions, currency-anchored amounts, outgoing cues and merchant specificity).
 */
object PaymentNotificationParser {

    private val NUMBER = "\\d+(?:[.,]\\d{3})*(?:[.,]\\d{1,2})?"

    private val SYMBOL_BEFORE = Regex(
        "(?i)(?:€|eur|\\$|usd|£|gbp)\\s*($NUMBER)(?!\\d)"
    )

    private val SYMBOL_AFTER = Regex(
        "(?i)(?<!\\d)($NUMBER)\\s*(?:€|eur|\\$|usd|£|gbp)"
    )

    private val AMOUNT_MENTION = Regex(
        "(?i)(?:€|eur|\\$|usd|£|gbp)\\s*$NUMBER|(?<!\\d)$NUMBER\\s*(?:€|eur|\\$|usd|£|gbp)"
    )

    private val CARD_MASK = Regex("[*•·]{2,}\\s*\\d{2,4}")

    private val CARD_BRANDS = listOf("visa", "mastercard", "amex", "american express")

    private val PREPOSITIONS = listOf("σε", "στο", "στην", "στον", "προς", "at", "to")

    private val IGNORE_PHRASES = listOf(
        // OTP / 3DS / verification
        "otp", "3d secure", "3d-secure", "pin", "verification code", "passcode", "one-time",
        "κωδικοσ επιβεβαιωσησ", "κωδικοσ μιασ χρησησ", "κωδικοσ ασφαλειασ",
        "εγκριση συνδεσησ", "approve login",
        // Incoming credits, refunds, deposits, salary, top-ups
        "credit", "credited", "refund", "refunded", "received", "deposit", "deposited",
        "salary", "top-up", "topped up", "added to your",
        "πιστωση", "πιστωθηκε", "επιστροφη", "εισερχομενο εμβασμα", "εισερχομενη",
        "καταθεση", "μισθοσ", "λαβατε",
        // Balances and statements
        "available balance", "monthly statement", "διαθεσιμο υπολοιπο",
        "υπολοιπο λογαριασμου", "λογαριασμοσ κινησησ",
        // Marketing
        "offer", "promo", "discount", "cashback up to", "win up", "προσφορα",
        "επιβραβευση", "κερδισε"
    )

    private val OUTGOING_CUES = listOf(
        "αγορα", "πληρωμη", "χρεωση", "συναλλαγη", "μεταφορα", "εξοφληση",
        "πληρωσατε", "χρεωθηκατε", "purchase", "paid", "spent", "charged", "debit",
        "debited", "payment to", "sent to", "card payment", "tap to pay",
        "with visa", "with mastercard", "με καρτα", "με visa", "με mastercard"
    )

    private val GENERIC_MERCHANTS = listOf(
        "card purchase", "google wallet", "apple pay", "payment", "transaction",
        "αγορα με καρτα", "συναλλαγη καρτασ", "πληρωμη", "χρεωση καρτασ"
    )

    /*
     * Bank/wallet display names and generic alert headers. Real notifications often put these in
     * EXTRA_TITLE while the merchant lives in the body, so they rank above boilerplate (0) but
     * below a real merchant (2).
     */
    private val SENDER_OR_ALERT_TITLES = setOf(
        "nbg", "εθνικη τραπεζα", "national bank", "eurobank", "piraeus", "τραπεζα πειραιωσ",
        "winbank", "alpha bank", "revolut", "viva", "viva wallet", "payzy", "optima",
        "optima bank", "attica bank", "crediabank", "ειδοποιηση συναλλαγησ", "νεα συναλλαγη",
        "ενημερωση καρτασ", "transaction alert", "card transaction", "new transaction",
        "account alert"
    )

    fun parse(
        packageName: String,
        title: String?,
        text: String?,
        bigText: String?,
        subText: String?,
        postedAtMs: Long,
        allowedPackages: Set<String>
    ): ParsedPaymentNotification? {
        if (packageName !in allowedPackages) return null
        val sourceApp = PaymentCaptureCatalog.sourceAppForPackage(packageName) ?: return null

        val lines = listOfNotNull(
            title?.trim()?.takeIf { it.isNotEmpty() },
            (bigText ?: text)?.trim()?.takeIf { it.isNotEmpty() },
            subText?.trim()?.takeIf { it.isNotEmpty() }
        ).distinct()
        if (lines.isEmpty()) return null

        val combined = lines.joinToString(" | ")
        val normalized = normalizeText(combined)
        if (IGNORE_PHRASES.any { containsPhrase(normalized, it) }) return null

        val amountMatch = firstAmount(combined) ?: return null
        val (amount, currency) = amountMatch
        if (amount <= 0.0 || amount >= 1_000_000.0) return null

        val hasOutgoingCue =
            OUTGOING_CUES.any { containsPhrase(normalized, it) } ||
                (packageName == WALLET_PACKAGE && looksLikeWalletCardPayment(combined))
        if (!hasOutgoingCue) return null

        val primaryMerchant = cleanMerchant(title)
        val fallbackMerchant = cleanMerchant(bigText ?: text).ifBlank { cleanMerchant(subText) }
        val merchant = when {
            specificityOf(primaryMerchant) == 2 -> primaryMerchant
            specificityOf(fallbackMerchant) == 2 -> fallbackMerchant
            specificityOf(primaryMerchant) <= 1 && specificityOf(fallbackMerchant) > specificityOf(primaryMerchant) -> fallbackMerchant
            else -> primaryMerchant.ifBlank { fallbackMerchant }
        }

        return ParsedPaymentNotification(
            amount = amount,
            currency = currency,
            merchant = merchant,
            merchantSpecificity = specificityOf(merchant),
            sourceApp = sourceApp,
            sourcePackage = packageName,
            capturedAtMs = postedAtMs,
            rawSummary = combined
        )
    }

    private const val WALLET_PACKAGE = "com.google.android.apps.walletnfcrel"

    private fun looksLikeWalletCardPayment(text: String): Boolean {
        if (CARD_MASK.containsMatchIn(text)) return true
        val normalized = normalizeText(text)
        return CARD_BRANDS.any { containsPhrase(normalized, it) }
    }

    private fun firstAmount(text: String): Pair<Double, String>? {
        val matches = SYMBOL_BEFORE.findAll(text).map { it to it.groupValues[1] } +
            SYMBOL_AFTER.findAll(text).map { it to it.groupValues[1] }
        for ((match, rawNumber) in matches) {
            val currency = currencyOf(match.value) ?: continue
            val amount = parseAmount(rawNumber) ?: continue
            if (amount > 0.0 && amount < 1_000_000.0) return amount to currency
        }
        return null
    }

    private fun currencyOf(value: String): String? {
        val lower = value.lowercase(Locale.ROOT)
        return when {
            lower.contains('€') || lower.contains("eur") -> "EUR"
            lower.contains('$') || lower.contains("usd") -> "USD"
            lower.contains('£') || lower.contains("gbp") -> "GBP"
            else -> null
        }
    }

    /** Handles `1.234,56`, `1,234.56`, `24,80` and `24.80`: the last separator is the decimal one. */
    private fun parseAmount(raw: String): Double? {
        val value = raw.trim()
        if (value.isEmpty()) return null
        val lastDot = value.lastIndexOf('.')
        val lastComma = value.lastIndexOf(',')
        val normalized = when {
            lastDot >= 0 && lastComma >= 0 -> {
                if (lastDot > lastComma) {
                    value.replace(",", "")
                } else {
                    value.replace(".", "").replace(',', '.')
                }
            }
            lastComma >= 0 -> {
                val decimals = value.length - lastComma - 1
                if (decimals in 1..2) value.replace(',', '.') else value.replace(",", "")
            }
            lastDot >= 0 -> {
                val decimals = value.length - lastDot - 1
                if (decimals in 1..2) value else value.replace(".", "")
            }
            else -> value
        }
        return normalized.toDoubleOrNull()
    }

    private fun cleanMerchant(raw: String?): String {
        if (raw.isNullOrBlank()) return ""
        var value = raw.trim()

        val colon = value.indexOf(':')
        if (colon in 0 until value.lastIndex) value = value.substring(colon + 1).trim()

        value = AMOUNT_MENTION.replace(value, " ")
        value = CARD_MASK.replace(value, " ")
        value = dropCardBrandSuffix(value)
        value = value.replace(Regex("\\s+"), " ").trim()
        value = afterLeadingPreposition(value)
        value = CARD_MASK.replace(value, " ")
        value = AMOUNT_MENTION.replace(value, " ")
        return value.trim().trim(',', '.', ';', ':', '-', '–', '·', '•', '*', '|').trim()
    }

    private fun dropCardBrandSuffix(value: String): String {
        val normalized = normalizeText(value)
        for (brand in CARD_BRANDS) {
            val suffix = " $brand"
            if (normalized.endsWith(suffix)) {
                return value.dropLast(suffix.length).trim()
            }
        }
        return value
    }

    /*
     * Match on the original string so indices stay valid: normalization can collapse whitespace and
     * shift positions. The prepositions are unaccented, so a case-insensitive Unicode boundary is
     * enough ("στο" must not match inside "ΚΩΤΣΟΒΟΛΟΣ").
     */
    private val PREPOSITION_PATTERN = Regex(
        "(?iu)(?:^|[^\\p{L}\\p{N}])(" +
            PREPOSITIONS.sortedByDescending { it.length }.joinToString("|") +
            ")\\s+"
    )

    private fun afterLeadingPreposition(value: String): String {
        val match = PREPOSITION_PATTERN.find(value) ?: return value
        val rest = value.substring(match.range.last + 1).trim()
        return rest.ifEmpty { value }
    }

    private fun specificityOf(merchant: String): Int {
        val normalized = normalizeText(merchant)
        if (normalized.isEmpty()) return 0
        if (normalized in SENDER_OR_ALERT_TITLES) return 1
        if (GENERIC_MERCHANTS.any { containsPhrase(normalized, it) }) return 0
        return 2
    }

    /** Lowercase, accent-folded, whitespace-collapsed text shared by every matcher. */
    internal fun normalizeText(value: String): String =
        Normalizer.normalize(value, Normalizer.Form.NFD)
            .replace(Regex("\\p{M}+"), "")
            .lowercase(Locale.ROOT)
            .replace('ς', 'σ')
            .replace(Regex("\\s+"), " ")
            .trim()

    private fun containsPhrase(haystack: String, rawPhrase: String): Boolean {
        val needle = normalizeText(rawPhrase)
        if (needle.isEmpty()) return false
        var index = haystack.indexOf(needle)
        while (index >= 0) {
            val beforeOk = index == 0 || !haystack[index - 1].isLetterOrDigit()
            val afterIndex = index + needle.length
            val afterOk = afterIndex >= haystack.length || !haystack[afterIndex].isLetterOrDigit()
            if (beforeOk && afterOk) return true
            index = haystack.indexOf(needle, index + 1)
        }
        return false
    }

    private fun indexOfPhrase(haystack: String, rawPhrase: String): Int {
        val needle = normalizeText(rawPhrase)
        if (needle.isEmpty()) return -1
        var index = haystack.indexOf(needle)
        while (index >= 0) {
            val beforeOk = index == 0 || !haystack[index - 1].isLetterOrDigit()
            val afterIndex = index + needle.length
            val afterOk = afterIndex >= haystack.length || !haystack[afterIndex].isLetterOrDigit()
            if (beforeOk && afterOk) return index
            index = haystack.indexOf(needle, index + 1)
        }
        return -1
    }
}
