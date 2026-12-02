package gr.lnf.budget.inbox

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.Query
import androidx.room.Update

@Dao
interface PendingPaymentDao {

    @Query("SELECT * FROM pending_payments WHERE resolved = 0 ORDER BY capturedAtMs DESC")
    suspend fun listPending(): List<PendingPaymentEntity>

    @Query(
        "SELECT * FROM pending_payments " +
            "WHERE amountCents = :amountCents AND currency = :currency " +
            "AND capturedAtMs BETWEEN :fromMs AND :toMs " +
            "ORDER BY ABS(capturedAtMs - :capturedAtMs) ASC LIMIT 1"
    )
    suspend fun findInWindow(
        amountCents: Long,
        currency: String,
        capturedAtMs: Long,
        fromMs: Long,
        toMs: Long
    ): PendingPaymentEntity?

    @Query("SELECT * FROM pending_payments WHERE id = :id LIMIT 1")
    suspend fun findById(id: String): PendingPaymentEntity?

    @Insert
    suspend fun insert(entity: PendingPaymentEntity)

    @Update
    suspend fun update(entity: PendingPaymentEntity)

    @Query(
        "UPDATE pending_payments SET resolved = 1, merchant = '', resolvedAtMs = :nowMs " +
            "WHERE id IN (:ids)"
    )
    suspend fun markResolved(ids: List<String>, nowMs: Long)

    @Query(
        "DELETE FROM pending_payments WHERE resolved = 1 AND resolvedAtMs IS NOT NULL " +
            "AND resolvedAtMs < :cutoffMs"
    )
    suspend fun pruneResolvedBefore(cutoffMs: Long)
}
