package gr.lnf.budget;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Lists installed Greek banking apps and opens one with the payment RF code already on the
 * clipboard. The app is opened through its normal launcher intent; the RF code is plain text in the
 * shared clipboard, never injected into another app's private storage.
 */
@CapacitorPlugin(name = "BankLauncher")
public class BankLauncherPlugin extends Plugin {

    @PluginMethod
    public void listInstalledBanks(PluginCall call) {
        JSArray packages = call.getArray("packages");
        JSArray installed = new JSArray();
        if (packages != null) {
            PackageManager packageManager = getContext().getPackageManager();
            for (int index = 0; index < packages.length(); index++) {
                String packageName;
                try {
                    packageName = packages.getString(index);
                } catch (Exception error) {
                    continue;
                }
                if (packageName == null || packageName.isEmpty()) continue;
                if (packageManager.getLaunchIntentForPackage(packageName) != null) {
                    installed.put(packageName);
                }
            }
        }

        JSObject result = new JSObject();
        result.put("installedPackages", installed);
        call.resolve(result);
    }

    @PluginMethod
    public void launchBank(PluginCall call) {
        String packageName = call.getString("packageName");
        String rfCode = call.getString("rfCode");

        boolean copiedToClipboard = false;
        if (rfCode != null && !rfCode.isEmpty()) {
            ClipboardManager clipboard =
                    (ClipboardManager) getContext().getSystemService(Context.CLIPBOARD_SERVICE);
            if (clipboard != null) {
                clipboard.setPrimaryClip(ClipData.newPlainText("RF", rfCode));
                copiedToClipboard = true;
            }
        }

        boolean launched = false;
        if (packageName != null && !packageName.isEmpty()) {
            Intent intent = getContext().getPackageManager().getLaunchIntentForPackage(packageName);
            if (intent != null) {
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
                launched = true;
            }
        }

        JSObject result = new JSObject();
        result.put("launched", launched);
        result.put("copiedToClipboard", copiedToClipboard);
        call.resolve(result);
    }
}
