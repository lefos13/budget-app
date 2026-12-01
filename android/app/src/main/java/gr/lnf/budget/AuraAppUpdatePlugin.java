package gr.lnf.budget;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.android.play.core.appupdate.AppUpdateInfo;
import com.google.android.play.core.appupdate.AppUpdateManager;
import com.google.android.play.core.appupdate.AppUpdateManagerFactory;
import com.google.android.play.core.appupdate.AppUpdateOptions;
import com.google.android.play.core.install.InstallException;
import com.google.android.play.core.install.InstallState;
import com.google.android.play.core.install.InstallStateUpdatedListener;
import com.google.android.play.core.install.model.AppUpdateType;
import com.google.android.play.core.install.model.InstallErrorCode;
import com.google.android.play.core.install.model.InstallStatus;
import com.google.android.play.core.install.model.UpdateAvailability;

/**
 * Two-tier Play in-app updates for the Android shell (issue #24).
 *
 * IMMEDIATE shows the blocking Play flow; FLEXIBLE downloads in the background and notifies
 * the web UI when the update is ready to install. Sideloaded APKs, missing Play Services and
 * any Play Core failure fall back to opening the Play Store instead of leaving the user stuck.
 */
@CapacitorPlugin(name = "AuraAppUpdate")
public class AuraAppUpdatePlugin extends Plugin {

    private static final String TAG = "AuraAppUpdate";
    private static final String DEFAULT_STORE_URL = "https://play.google.com/store/apps/details?id=gr.lnf.budget";
    private static final String MARKET_URI = "market://details?id=gr.lnf.budget";
    private static final int REQUEST_CODE_APP_UPDATE = 4811;

    private AppUpdateManager appUpdateManager;
    private InstallStateUpdatedListener flexibleListener;

    private AppUpdateManager manager() {
        if (appUpdateManager == null) {
            appUpdateManager = AppUpdateManagerFactory.create(getContext());
        }
        return appUpdateManager;
    }

    private boolean isSafeStoreUrl(String value) {
        if (value == null) return false;
        String trimmed = value.trim();
        if (trimmed.isEmpty()) return false;
        try {
            String scheme = Uri.parse(trimmed).getScheme();
            return "https".equalsIgnoreCase(scheme)
                    || "http".equalsIgnoreCase(scheme)
                    || "market".equalsIgnoreCase(scheme);
        } catch (Exception error) {
            return false;
        }
    }

    private boolean openStoreIntent(String storeUrl) {
        Context context = getContext();
        Intent market = new Intent(Intent.ACTION_VIEW, Uri.parse(MARKET_URI));
        market.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            context.startActivity(market);
            return true;
        } catch (ActivityNotFoundException | SecurityException error) {
            Log.w(TAG, "Play Store app unavailable, falling back to the web store", error);
        }

        String safeUrl = isSafeStoreUrl(storeUrl) ? storeUrl.trim() : DEFAULT_STORE_URL;
        Intent web = new Intent(Intent.ACTION_VIEW, Uri.parse(safeUrl));
        web.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try {
            context.startActivity(web);
            return true;
        } catch (ActivityNotFoundException | SecurityException error) {
            Log.w(TAG, "No activity can open the app store", error);
            return false;
        }
    }

    private void resolveStoreFallback(PluginCall call, String storeUrl) {
        JSObject result = new JSObject();
        result.put("method", "store_intent");
        result.put("started", openStoreIntent(storeUrl));
        call.resolve(result);
    }

    private void registerFlexibleListener() {
        AppUpdateManager manager = manager();
        if (flexibleListener != null) {
            manager.unregisterListener(flexibleListener);
            flexibleListener = null;
        }

        flexibleListener = (InstallState state) -> {
            if (state.installStatus() == InstallStatus.DOWNLOADED) {
                JSObject payload = new JSObject();
                payload.put("versionCode", state.availableVersionCode());
                notifyListeners("flexibleUpdateDownloaded", payload);
                cleanupFlexibleListener();
            }
        };
        manager.registerListener(flexibleListener);
    }

    private void cleanupFlexibleListener() {
        if (appUpdateManager != null && flexibleListener != null) {
            appUpdateManager.unregisterListener(flexibleListener);
        }
        flexibleListener = null;
    }

    @PluginMethod
    public void startUpdate(PluginCall call) {
        String mode = call.getString("mode", "FLEXIBLE");
        String storeUrl = call.getString("storeUrl", DEFAULT_STORE_URL);
        if (!isSafeStoreUrl(storeUrl)) storeUrl = DEFAULT_STORE_URL;

        final String resolvedStoreUrl = storeUrl;
        final String resolvedMode = mode == null ? "FLEXIBLE" : mode;
        final AppUpdateManager manager = manager();

        manager.getAppUpdateInfo()
                .addOnSuccessListener((AppUpdateInfo appUpdateInfo) -> {
                    int updateType = "IMMEDIATE".equals(resolvedMode)
                            ? AppUpdateType.IMMEDIATE
                            : AppUpdateType.FLEXIBLE;

                    boolean available = appUpdateInfo.updateAvailability() == UpdateAvailability.UPDATE_AVAILABLE
                            && appUpdateInfo.isUpdateTypeAllowed(updateType);
                    if (!available || getActivity() == null) {
                        resolveStoreFallback(call, resolvedStoreUrl);
                        return;
                    }

                    if (updateType == AppUpdateType.FLEXIBLE) {
                        registerFlexibleListener();
                    }

                    try {
                        boolean started = manager.startUpdateFlowForResult(
                                appUpdateInfo,
                                getActivity(),
                                AppUpdateOptions.newBuilder(updateType).build(),
                                REQUEST_CODE_APP_UPDATE
                        );
                        if (!started) {
                            resolveStoreFallback(call, resolvedStoreUrl);
                            return;
                        }
                        JSObject result = new JSObject();
                        result.put("method", "play_in_app");
                        result.put("started", true);
                        call.resolve(result);
                    } catch (Exception error) {
                        Log.w(TAG, "Play update flow could not start", error);
                        resolveStoreFallback(call, resolvedStoreUrl);
                    }
                })
                .addOnFailureListener((Exception error) -> {
                    int code = error instanceof InstallException
                            ? ((InstallException) error).getErrorCode()
                            : InstallErrorCode.ERROR_UNKNOWN;
                    Log.w(TAG, "Play app update unavailable (" + code + ")", error);
                    resolveStoreFallback(call, resolvedStoreUrl);
                });
    }

    @PluginMethod
    public void completeFlexibleUpdate(PluginCall call) {
        try {
            manager().completeUpdate();
            cleanupFlexibleListener();
            call.resolve();
        } catch (Exception error) {
            cleanupFlexibleListener();
            call.reject("Unable to complete the update", error);
        }
    }

    @PluginMethod
    public void openStore(PluginCall call) {
        String storeUrl = call.getString("storeUrl", DEFAULT_STORE_URL);
        if (!isSafeStoreUrl(storeUrl)) storeUrl = DEFAULT_STORE_URL;
        JSObject result = new JSObject();
        result.put("opened", openStoreIntent(storeUrl));
        call.resolve(result);
    }

    @Override
    protected void handleOnActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == REQUEST_CODE_APP_UPDATE && appUpdateManager != null) {
            appUpdateManager.onActivityResult(requestCode, resultCode, data);
        }
        super.handleOnActivityResult(requestCode, resultCode, data);
    }

    @Override
    protected void handleOnDestroy() {
        cleanupFlexibleListener();
        super.handleOnDestroy();
    }
}
