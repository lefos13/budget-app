package gr.lnf.budget.inbox

import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.provider.Settings
import androidx.core.app.NotificationManagerCompat
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import kotlinx.coroutines.runBlocking
import java.lang.ref.WeakReference
import java.util.concurrent.Executors

/**
 * The web-facing inbox bridge for the `full` flavor: list/dismiss pending payments, read and
 * update capture settings, and open Android's Notification Access screen. All Room access runs on
 * one background executor; no method here performs network I/O.
 */
@CapacitorPlugin(name = "AuraPaymentInbox")
class AuraPaymentInboxPlugin : Plugin() {

    private val executor = Executors.newSingleThreadExecutor()
    private val prefs by lazy { PaymentCapturePrefs(context) }

    override fun load() {
        instance = WeakReference(this)
    }

    override fun handleOnDestroy() {
        instance = null
        executor.shutdownNow()
        super.handleOnDestroy()
    }

    @PluginMethod
    fun listPending(call: PluginCall) {
        executor.execute {
            try {
                val repository = PaymentInboxRepository(
                    PaymentInboxDatabase.getInstance(context).pendingPaymentDao()
                )
                val items = JSArray()
                for (entity in runBlocking { repository.listPending() }) {
                    val item = JSObject()
                    item.put("id", entity.id)
                    item.put("amount", entity.amount)
                    item.put("currency", entity.currency)
                    item.put("merchant", entity.merchant)
                    item.put("sourceApp", entity.sourceApp)
                    item.put("sourcePackage", entity.sourcePackage)
                    item.put("capturedAtMs", entity.capturedAtMs)
                    item.put("captureSource", entity.captureSource)
                    items.put(item)
                }
                val result = JSObject()
                result.put("items", items)
                call.resolve(result)
            } catch (error: Exception) {
                call.reject("Could not read pending payments", error)
            }
        }
    }

    @PluginMethod
    fun markResolved(call: PluginCall) {
        val rawIds = call.getArray("ids")
        val ids = mutableListOf<String>()
        if (rawIds != null) {
            for (index in 0 until rawIds.length()) {
                val id = rawIds.optString(index, "").trim()
                if (id.isNotEmpty()) ids.add(id)
            }
        }
        if (ids.isEmpty()) {
            call.resolve()
            return
        }

        executor.execute {
            try {
                val repository = PaymentInboxRepository(
                    PaymentInboxDatabase.getInstance(context).pendingPaymentDao()
                )
                runBlocking { repository.markResolved(ids) }
                notifyListeners("inboxChanged", JSObject())
                call.resolve()
            } catch (error: Exception) {
                call.reject("Could not resolve payments", error)
            }
        }
    }

    @PluginMethod
    fun getCaptureStatus(call: PluginCall) {
        call.resolve(buildStatus())
    }

    @PluginMethod
    fun setCaptureConfig(call: PluginCall) {
        val enabled = call.getBoolean("enabled")
        val disclosureAccepted = call.getBoolean("disclosureAccepted")
        val rawPackages = call.getArray("allowedPackages")
        val allowedPackages = rawPackages?.let { array ->
            val selected = mutableSetOf<String>()
            for (index in 0 until array.length()) {
                val packageName = array.optString(index, "")
                if (packageName in PaymentCaptureCatalog.ALL_SUPPORTED_PACKAGES) {
                    selected.add(packageName)
                }
            }
            selected.toSet()
        }

        prefs.update(
            enabled = enabled,
            disclosureAccepted = disclosureAccepted,
            allowedPackages = allowedPackages
        )
        call.resolve(buildStatus())
    }

    @PluginMethod
    fun openNotificationAccessSettings(call: PluginCall) {
        val opened = tryOpenSettings(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS) ||
            tryOpenSettings(
                Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:${context.packageName}")
            )
        val result = JSObject()
        result.put("opened", opened)
        call.resolve(result)
    }

    private fun buildStatus(): JSObject {
        val permissionGranted = NotificationManagerCompat
            .getEnabledListenerPackages(context)
            .contains(context.packageName)

        val installed = mutableListOf<String>()
        val packageManager = context.packageManager
        for (packageName in PaymentCaptureCatalog.ALL_SUPPORTED_PACKAGES) {
            try {
                packageManager.getPackageInfo(packageName, PackageManager.GET_META_DATA)
                installed.add(packageName)
            } catch (_: PackageManager.NameNotFoundException) {
                // Not installed on this device.
            }
        }

        val result = JSObject()
        result.put("supported", true)
        result.put("permissionGranted", permissionGranted)
        result.put("enabled", prefs.isEnabled)
        result.put("disclosureAccepted", prefs.isDisclosureAccepted)
        result.put("allowedPackages", JSArray(prefs.allowedPackages.toList()))
        result.put("installedPackages", JSArray(installed))
        return result
    }

    private fun tryOpenSettings(action: String, data: Uri? = null): Boolean {
        return try {
            val intent = Intent(action).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            if (data != null) intent.data = data
            context.startActivity(intent)
            true
        } catch (_: ActivityNotFoundException) {
            false
        } catch (_: Exception) {
            false
        }
    }

    companion object {
        @Volatile
        private var instance: WeakReference<AuraPaymentInboxPlugin>? = null

        /** Called by the listener so an open app refreshes «Προς έγκριση» immediately. */
        @JvmStatic
        fun notifyInboxChanged() {
            instance?.get()?.notifyListeners("inboxChanged", JSObject())
        }
    }
}
