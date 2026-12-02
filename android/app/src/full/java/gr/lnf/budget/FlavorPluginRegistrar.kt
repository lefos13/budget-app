package gr.lnf.budget

import com.getcapacitor.BridgeActivity

/** Full flavor: registers the on-device pending-payments inbox plugin. */
object FlavorPluginRegistrar {
    @JvmStatic
    fun register(activity: BridgeActivity) {
        activity.registerPlugin(gr.lnf.budget.inbox.AuraPaymentInboxPlugin::class.java)
    }
}
