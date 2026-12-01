package gr.lnf.budget;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** Exposes the installed build's version and Gradle flavor to the bundled web UI. */
@CapacitorPlugin(name = "AuraShell")
public class AuraShellPlugin extends Plugin {

    @PluginMethod
    public void getBuildInfo(PluginCall call) {
        JSObject result = new JSObject();
        result.put("versionName", BuildConfig.VERSION_NAME);
        result.put("versionCode", BuildConfig.VERSION_CODE);
        result.put("flavor", BuildConfig.APP_FLAVOR);
        result.put("platform", "android");
        call.resolve(result);
    }
}
