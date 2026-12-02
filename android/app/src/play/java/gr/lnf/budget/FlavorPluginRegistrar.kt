package gr.lnf.budget

import com.getcapacitor.BridgeActivity

/**
 * Play Store flavor: deliberately empty.
 *
 * The Play build must never reference `AuraPaymentInboxPlugin` or Room, so this registrar keeps the
 * restricted notification-capture code out of the merged `play` manifest and DEX entirely.
 */
object FlavorPluginRegistrar {
    @JvmStatic
    fun register(activity: BridgeActivity) {
        // Intentionally empty: the Play flavor has no notification listener.
    }
}
