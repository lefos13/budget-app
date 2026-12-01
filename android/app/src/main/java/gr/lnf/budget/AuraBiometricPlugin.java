package gr.lnf.budget;

import androidx.annotation.NonNull;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.concurrent.Executor;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Optional biometric app-entry lock backed by AndroidX BiometricPrompt.
 *
 * The plugin only answers two questions: whether a biometric credential is enrolled, and whether
 * the user can pass the system prompt. The web layer owns the preference and the grace period;
 * the prompt itself runs entirely inside Android's own trusted UI.
 *
 * `onAuthenticationFailed` is deliberately not overridden: the system prompt keeps the user on
 * the sheet for another attempt, so resolving the bridge call there would abort a recoverable try.
 * Only success or a terminal error resolves the call, at most once.
 */
@CapacitorPlugin(name = "AuraBiometric")
public class AuraBiometricPlugin extends Plugin {

    private final AtomicBoolean promptInFlight = new AtomicBoolean(false);

    private int allowedAuthenticators() {
        return BiometricManager.Authenticators.BIOMETRIC_STRONG
                | BiometricManager.Authenticators.BIOMETRIC_WEAK;
    }

    @PluginMethod
    public void isAvailable(PluginCall call) {
        int result;
        try {
            result = BiometricManager.from(getContext()).canAuthenticate(allowedAuthenticators());
        } catch (Exception error) {
            resolveAvailability(call, false, "unsupported");
            return;
        }

        if (result == BiometricManager.BIOMETRIC_SUCCESS) {
            resolveAvailability(call, true, "ok");
            return;
        }

        String reason;
        switch (result) {
            case BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE:
                reason = "no_hardware";
                break;
            case BiometricManager.BIOMETRIC_ERROR_HW_UNAVAILABLE:
                reason = "hw_unavailable";
                break;
            case BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED:
                reason = "none_enrolled";
                break;
            case BiometricManager.BIOMETRIC_ERROR_SECURITY_UPDATE_REQUIRED:
                reason = "security_update_required";
                break;
            default:
                reason = "unsupported";
                break;
        }
        resolveAvailability(call, false, reason);
    }

    @PluginMethod
    public void authenticate(PluginCall call) {
        String title = call.getString("title");
        if (title == null || title.trim().isEmpty()) {
            title = "Unlock";
        }
        String subtitle = call.getString("subtitle");
        String negativeButtonText = call.getString("negativeButtonText");
        if (negativeButtonText == null || negativeButtonText.trim().isEmpty()) {
            negativeButtonText = "Cancel";
        }

        FragmentActivity activity = getActivity();
        if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
            resolveFailure(call, -1, "error");
            return;
        }
        if (!promptInFlight.compareAndSet(false, true)) {
            resolveFailure(call, -2, "error");
            return;
        }

        final String promptTitle = title;
        final String promptSubtitle = subtitle;
        final String promptNegativeButton = negativeButtonText;

        activity.runOnUiThread(() -> {
            try {
                Executor executor = ContextCompat.getMainExecutor(getContext());
                BiometricPrompt prompt = new BiometricPrompt(
                        activity,
                        executor,
                        new BiometricPrompt.AuthenticationCallback() {
                            @Override
                            public void onAuthenticationSucceeded(
                                    @NonNull BiometricPrompt.AuthenticationResult result
                            ) {
                                promptInFlight.set(false);
                                JSObject resolved = new JSObject();
                                resolved.put("authenticated", true);
                                call.resolve(resolved);
                            }

                            @Override
                            public void onAuthenticationError(
                                    int errorCode,
                                    @NonNull CharSequence errString
                            ) {
                                promptInFlight.set(false);
                                resolveFailure(call, errorCode, mapError(errorCode));
                            }
                        }
                );

                BiometricPrompt.PromptInfo.Builder builder = new BiometricPrompt.PromptInfo.Builder()
                        .setTitle(promptTitle)
                        .setNegativeButtonText(promptNegativeButton)
                        .setAllowedAuthenticators(allowedAuthenticators());
                if (promptSubtitle != null && !promptSubtitle.trim().isEmpty()) {
                    builder.setSubtitle(promptSubtitle);
                }

                prompt.authenticate(builder.build());
            } catch (Exception error) {
                promptInFlight.set(false);
                resolveFailure(call, -1, "error");
            }
        });
    }

    private void resolveAvailability(PluginCall call, boolean available, String reason) {
        JSObject result = new JSObject();
        result.put("available", available);
        result.put("biometryType", available ? "biometric" : "none");
        result.put("reason", reason);
        call.resolve(result);
    }

    private void resolveFailure(PluginCall call, int errorCode, String reason) {
        JSObject result = new JSObject();
        result.put("authenticated", false);
        result.put("errorCode", errorCode);
        result.put("reason", reason);
        call.resolve(result);
    }

    private String mapError(int errorCode) {
        switch (errorCode) {
            case BiometricPrompt.ERROR_USER_CANCELED:
            case BiometricPrompt.ERROR_NEGATIVE_BUTTON:
            case BiometricPrompt.ERROR_CANCELED:
                return "cancelled";
            case BiometricPrompt.ERROR_LOCKOUT:
            case BiometricPrompt.ERROR_LOCKOUT_PERMANENT:
                return "lockout";
            case BiometricPrompt.ERROR_NO_BIOMETRICS:
            case BiometricPrompt.ERROR_HW_NOT_PRESENT:
            case BiometricPrompt.ERROR_HW_UNAVAILABLE:
                return "not_enrolled";
            default:
                return "error";
        }
    }
}
