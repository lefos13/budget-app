package gr.lnf.budget.inbox

import android.content.Context

/**
 * Local capture settings. Nothing here leaves the device: the allowlist, the master switch and the
 * Prominent Disclosure acknowledgement are plain `SharedPreferences` keys in private storage.
 */
class PaymentCapturePrefs(context: Context) {

    private val prefs =
        context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

    var isEnabled: Boolean
        get() = prefs.getBoolean(KEY_ENABLED, false)
        set(value) {
            prefs.edit().putBoolean(KEY_ENABLED, value).apply()
        }

    var isDisclosureAccepted: Boolean
        get() = prefs.getBoolean(KEY_DISCLOSURE_ACCEPTED, false)
        set(value) {
            prefs.edit().putBoolean(KEY_DISCLOSURE_ACCEPTED, value).apply()
        }

    /**
     * A user who never opened the settings keeps the full default catalog. Once they save a choice
     * (even `emptySet()`), `has_custom_allowlist` makes that choice authoritative instead of
     * silently falling back to the defaults.
     */
    var allowedPackages: Set<String>
        get() {
            if (!prefs.getBoolean(KEY_HAS_CUSTOM_ALLOWLIST, false)) {
                return PaymentCaptureCatalog.DEFAULT_ALLOWED_PACKAGES.toSet()
            }
            return prefs.getStringSet(KEY_ALLOWED_PACKAGES, emptySet())?.toSet() ?: emptySet()
        }
        set(value) {
            prefs.edit()
                .putStringSet(KEY_ALLOWED_PACKAGES, value.filter { it in PaymentCaptureCatalog.ALL_SUPPORTED_PACKAGES }.toSet())
                .putBoolean(KEY_HAS_CUSTOM_ALLOWLIST, true)
                .apply()
        }

    fun update(
        enabled: Boolean? = null,
        disclosureAccepted: Boolean? = null,
        allowedPackages: Set<String>? = null
    ) {
        val editor = prefs.edit()
        if (enabled != null) editor.putBoolean(KEY_ENABLED, enabled)
        if (disclosureAccepted != null) editor.putBoolean(KEY_DISCLOSURE_ACCEPTED, disclosureAccepted)
        if (allowedPackages != null) {
            editor.putStringSet(
                KEY_ALLOWED_PACKAGES,
                allowedPackages.filter { it in PaymentCaptureCatalog.ALL_SUPPORTED_PACKAGES }.toSet()
            )
            editor.putBoolean(KEY_HAS_CUSTOM_ALLOWLIST, true)
        }
        editor.apply()
    }

    companion object {
        const val PREFS_NAME = "aura_payment_capture_prefs"

        private const val KEY_ENABLED = "is_enabled"
        private const val KEY_DISCLOSURE_ACCEPTED = "is_disclosure_accepted"
        private const val KEY_ALLOWED_PACKAGES = "allowed_packages"
        private const val KEY_HAS_CUSTOM_ALLOWLIST = "has_custom_allowlist"
    }
}
