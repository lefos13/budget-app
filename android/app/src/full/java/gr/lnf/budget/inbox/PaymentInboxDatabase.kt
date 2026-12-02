package gr.lnf.budget.inbox

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase

/** Local-only Room store for captured payments. The database file never leaves the device. */
@Database(entities = [PendingPaymentEntity::class], version = 1, exportSchema = false)
abstract class PaymentInboxDatabase : RoomDatabase() {

    abstract fun pendingPaymentDao(): PendingPaymentDao

    companion object {
        private const val DATABASE_NAME = "aura_payment_inbox.db"

        @Volatile
        private var instance: PaymentInboxDatabase? = null

        fun getInstance(context: Context): PaymentInboxDatabase =
            instance ?: synchronized(this) {
                instance ?: Room.databaseBuilder(
                    context.applicationContext,
                    PaymentInboxDatabase::class.java,
                    DATABASE_NAME
                ).build().also { instance = it }
            }
    }
}
