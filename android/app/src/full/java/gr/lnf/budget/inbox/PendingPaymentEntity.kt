package gr.lnf.budget.inbox

import androidx.room.Entity
import androidx.room.Index
import androidx.room.PrimaryKey

/**
 * One row in the local pending-payments queue (el: «Προς έγκριση»).
 *
 * Resolved rows stay behind as short-lived tombstones so the same notification (or a duplicate
 * posted by a second app) cannot resurrect a payment the user already approved or dismissed.
 */
@Entity(
    tableName = "pending_payments",
    indices = [Index(value = ["amountCents", "currency", "capturedAtMs"])]
)
data class PendingPaymentEntity(
    @PrimaryKey val id: String,
    val amount: Double,
    val amountCents: Long,
    val currency: String,
    val merchant: String,
    val merchantSpecificity: Int,
    val sourceApp: String,
    val sourcePackage: String,
    val capturedAtMs: Long,
    val captureSource: String = "android_notification",
    val resolved: Boolean = false,
    val resolvedAtMs: Long? = null
)
