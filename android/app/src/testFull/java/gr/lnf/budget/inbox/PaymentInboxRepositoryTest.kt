package gr.lnf.budget.inbox

import android.content.Context
import androidx.room.Room
import androidx.test.core.app.ApplicationProvider
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** Exercises the real Room queue rules on the JVM through Robolectric's SQLite. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34])
class PaymentInboxRepositoryTest {

    private lateinit var database: PaymentInboxDatabase
    private lateinit var repository: PaymentInboxRepository

    @Before
    fun setUp() {
        val context = ApplicationProvider.getApplicationContext<Context>()
        database = Room.inMemoryDatabaseBuilder(context, PaymentInboxDatabase::class.java)
            .allowMainThreadQueries()
            .build()
        repository = PaymentInboxRepository(database.pendingPaymentDao())
    }

    @After
    fun tearDown() {
        database.close()
    }

    private fun parsed(
        amount: Double,
        merchant: String,
        specificity: Int,
        sourceApp: String,
        sourcePackage: String,
        capturedAtMs: Long
    ) = ParsedPaymentNotification(
        amount = amount,
        currency = "EUR",
        merchant = merchant,
        merchantSpecificity = specificity,
        sourceApp = sourceApp,
        sourcePackage = sourcePackage,
        capturedAtMs = capturedAtMs,
        rawSummary = "$merchant €$amount"
    )

    @Test
    fun crossAppDuplicatesWithinTwoMinutesCollapseIntoOneSpecificRow() = runBlocking {
        val now = System.currentTimeMillis()
        repository.ingest(
            parsed(
                amount = 24.80,
                merchant = "Google Wallet: Αγορά με κάρτα",
                specificity = 0,
                sourceApp = "Google Wallet",
                sourcePackage = "com.google.android.apps.walletnfcrel",
                capturedAtMs = now
            )
        )
        repository.ingest(
            parsed(
                amount = 24.80,
                merchant = "ΑΒ Βασιλόπουλος",
                specificity = 2,
                sourceApp = "NBG",
                sourcePackage = "com.nbg.mobile",
                capturedAtMs = now + 30_000L
            )
        )

        val rows = repository.listPending()
        assertEquals(1, rows.size)
        assertEquals("ΑΒ Βασιλόπουλος", rows[0].merchant)
        assertTrue(rows[0].sourceApp.contains("Google Wallet"))
        assertTrue(rows[0].sourceApp.contains("NBG"))
    }

    @Test
    fun reverseArrivalOrderStillKeepsTheSpecificMerchant() = runBlocking {
        val now = System.currentTimeMillis()
        repository.ingest(
            parsed(
                amount = 24.80,
                merchant = "ΑΒ Βασιλόπουλος",
                specificity = 2,
                sourceApp = "NBG",
                sourcePackage = "com.nbg.mobile",
                capturedAtMs = now
            )
        )
        repository.ingest(
            parsed(
                amount = 24.80,
                merchant = "Google Wallet: Αγορά με κάρτα",
                specificity = 0,
                sourceApp = "Google Wallet",
                sourcePackage = "com.google.android.apps.walletnfcrel",
                capturedAtMs = now + 40_000L
            )
        )

        val rows = repository.listPending()
        assertEquals(1, rows.size)
        assertEquals("ΑΒ Βασιλόπουλος", rows[0].merchant)
        assertTrue(rows[0].sourceApp.contains("Google Wallet"))
        assertTrue(rows[0].sourceApp.contains("NBG"))
    }

    @Test
    fun sameAmountOutsideTheWindowStaysTwoRows() = runBlocking {
        val now = System.currentTimeMillis()
        repository.ingest(
            parsed(
                amount = 24.80,
                merchant = "Σκλαβενίτης",
                specificity = 2,
                sourceApp = "NBG",
                sourcePackage = "com.nbg.mobile",
                capturedAtMs = now
            )
        )
        repository.ingest(
            parsed(
                amount = 24.80,
                merchant = "Σκλαβενίτης",
                specificity = 2,
                sourceApp = "NBG",
                sourcePackage = "com.nbg.mobile",
                capturedAtMs = now + 130_000L
            )
        )

        assertEquals(2, repository.listPending().size)
    }

    @Test
    fun resolvedRowsLeaveTheQueueAndBlockLateDuplicates() = runBlocking {
        val now = System.currentTimeMillis()
        val id = repository.ingest(
            parsed(
                amount = 24.80,
                merchant = "Σκλαβενίτης",
                specificity = 2,
                sourceApp = "NBG",
                sourcePackage = "com.nbg.mobile",
                capturedAtMs = now
            )
        )
        assertNotNull(id)

        repository.markResolved(listOf(id!!), now + 1_000L)

        assertTrue(repository.listPending().isEmpty())
        val tombstone = database.pendingPaymentDao().findById(id)
        assertNotNull(tombstone)
        assertEquals("", tombstone!!.merchant)
        assertTrue(tombstone.resolved)

        val duplicateId = repository.ingest(
            parsed(
                amount = 24.80,
                merchant = "Σκλαβενίτης",
                specificity = 2,
                sourceApp = "Eurobank",
                sourcePackage = "com.eurobank.mobile",
                capturedAtMs = now + 20_000L
            )
        )
        assertNull(duplicateId)
        assertTrue(repository.listPending().isEmpty())
    }
}
