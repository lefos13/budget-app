package gr.lnf.budget.inbox

import android.app.Notification
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import kotlinx.coroutines.runBlocking
import java.util.concurrent.Executors

/**
 * Receives bank/wallet notifications and writes a parsed pending payment to the local Room queue.
 *
 * Everything happens on a single background thread: the system callbacks stay fast, and no
 * notification text ever touches the network — this class imports no HTTP client at all.
 */
class PaymentNotificationListenerService : NotificationListenerService() {

    private val executor = Executors.newSingleThreadExecutor()
    private lateinit var prefs: PaymentCapturePrefs

    override fun onCreate() {
        super.onCreate()
        prefs = PaymentCapturePrefs(applicationContext)
    }

    override fun onNotificationPosted(sbn: StatusBarNotification?) {
        if (sbn == null) return
        val notification = sbn.notification ?: return
        if ((notification.flags and Notification.FLAG_ONGOING_EVENT) != 0) return
        if ((notification.flags and Notification.FLAG_GROUP_SUMMARY) != 0) return
        if (!prefs.isEnabled || !prefs.isDisclosureAccepted) return
        if (sbn.packageName !in prefs.allowedPackages) return

        val packageName = sbn.packageName
        val postedAtMs = sbn.postTime
        val extras = notification.extras ?: return
        val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString()
        val text = extras.getCharSequence(Notification.EXTRA_TEXT)?.toString()
        val bigText = extras.getCharSequence(Notification.EXTRA_BIG_TEXT)?.toString()
        val subText = extras.getCharSequence(Notification.EXTRA_SUB_TEXT)?.toString()
        val allowedPackages = prefs.allowedPackages

        executor.execute {
            try {
                val parsed = PaymentNotificationParser.parse(
                    packageName = packageName,
                    title = title,
                    text = text,
                    bigText = bigText,
                    subText = subText,
                    postedAtMs = postedAtMs,
                    allowedPackages = allowedPackages
                ) ?: return@execute

                val repository = PaymentInboxRepository(
                    PaymentInboxDatabase.getInstance(applicationContext).pendingPaymentDao()
                )
                val id = runBlocking { repository.ingest(parsed) }
                if (id != null) AuraPaymentInboxPlugin.notifyInboxChanged()
            } catch (_: Exception) {
                // A malformed notification must never crash the listener; the next one still works.
            }
        }
    }

    override fun onDestroy() {
        executor.shutdownNow()
        super.onDestroy()
    }
}
