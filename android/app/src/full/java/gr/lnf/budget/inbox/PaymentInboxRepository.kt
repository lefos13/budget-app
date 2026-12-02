package gr.lnf.budget.inbox

import java.util.Locale
import java.util.UUID

/**
 * The on-device queue rules: collapse cross-app duplicates inside two minutes, keep the most
 * specific merchant title, and retain a short tombstone after a row is resolved so the same
 * payment cannot reappear.
 */
class PaymentInboxRepository(private val dao: PendingPaymentDao) {

    /** Google Wallet and the bank app usually report the same tap within a couple of minutes. */
    suspend fun ingest(parsed: ParsedPaymentNotification): String? {
        val amountCents = Math.round(parsed.amount * 100.0)
        val currency = parsed.currency.uppercase(Locale.ROOT)
        val existing = dao.findInWindow(
            amountCents = amountCents,
            currency = currency,
            capturedAtMs = parsed.capturedAtMs,
            fromMs = parsed.capturedAtMs - DEDUPE_WINDOW_MS,
            toMs = parsed.capturedAtMs + DEDUPE_WINDOW_MS
        )

        if (existing != null) {
            // The user already approved/dismissed this payment; never queue it again.
            if (existing.resolved) {
                pruneTombstones(System.currentTimeMillis())
                return null
            }
            val (merchant, specificity) = chooseMerchant(existing, parsed)
            val merged = existing.copy(
                merchant = merchant,
                merchantSpecificity = specificity,
                sourceApp = mergeSourceApps(existing.sourceApp, parsed.sourceApp),
                capturedAtMs = minOf(existing.capturedAtMs, parsed.capturedAtMs)
            )
            dao.update(merged)
            pruneTombstones(System.currentTimeMillis())
            return merged.id
        }

        val entity = PendingPaymentEntity(
            id = UUID.randomUUID().toString(),
            amount = parsed.amount,
            amountCents = amountCents,
            currency = currency,
            merchant = parsed.merchant,
            merchantSpecificity = parsed.merchantSpecificity,
            sourceApp = parsed.sourceApp,
            sourcePackage = parsed.sourcePackage,
            capturedAtMs = parsed.capturedAtMs,
            captureSource = "android_notification"
        )
        dao.insert(entity)
        pruneTombstones(System.currentTimeMillis())
        return entity.id
    }

    suspend fun listPending(): List<PendingPaymentEntity> = dao.listPending()

    /** Resolves rows and clears their merchant text, keeping only a minimal local tombstone. */
    suspend fun markResolved(ids: List<String>, nowMs: Long = System.currentTimeMillis()) {
        if (ids.isEmpty()) return
        dao.markResolved(ids, nowMs)
        pruneTombstones(nowMs)
    }

    private suspend fun pruneTombstones(nowMs: Long) {
        dao.pruneResolvedBefore(nowMs - TOMBSTONE_RETENTION_MS)
    }

    private fun chooseMerchant(
        existing: PendingPaymentEntity,
        parsed: ParsedPaymentNotification
    ): Pair<String, Int> {
        if (parsed.merchantSpecificity > existing.merchantSpecificity) {
            return parsed.merchant to parsed.merchantSpecificity
        }
        if (existing.merchantSpecificity > parsed.merchantSpecificity) {
            return existing.merchant to existing.merchantSpecificity
        }
        // Equal specificity: a longer real merchant name is the better one to keep.
        if (
            existing.merchantSpecificity > 0 &&
            parsed.merchant.length > existing.merchant.length
        ) {
            return parsed.merchant to parsed.merchantSpecificity
        }
        return existing.merchant to existing.merchantSpecificity
    }

    private fun mergeSourceApps(existing: String, incoming: String): String {
        val apps = LinkedHashSet<String>()
        for (value in existing.split(',')) {
            val trimmed = value.trim()
            if (trimmed.isNotEmpty()) apps.add(trimmed)
        }
        val trimmedIncoming = incoming.trim()
        if (trimmedIncoming.isNotEmpty()) apps.add(trimmedIncoming)
        return apps.joinToString(", ")
    }

    companion object {
        const val DEDUPE_WINDOW_MS = 120_000L
        const val TOMBSTONE_RETENTION_MS = 10 * 60_000L
    }
}
