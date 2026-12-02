package gr.lnf.budget;

import android.os.Bundle;

import androidx.core.view.WindowCompat;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // App-local plugins must be registered before the bridge starts.
        registerPlugin(AuraSecureStoragePlugin.class);
        registerPlugin(AuraShellPlugin.class);
        registerPlugin(AuraBiometricPlugin.class);
        registerPlugin(AuraAppUpdatePlugin.class);
        registerPlugin(RfScannerPlugin.class);
        registerPlugin(BankLauncherPlugin.class);
        // Flavor seam: `play` is a no-op, `full` adds the payment inbox plugin.
        FlavorPluginRegistrar.register(this);

        super.onCreate(savedInstanceState);

        // Edge-to-edge: the web UI owns safe-area padding through env(safe-area-inset-*).
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
    }
}
