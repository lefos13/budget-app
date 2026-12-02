package gr.lnf.budget;

import android.Manifest;
import android.content.Intent;

import androidx.activity.result.ActivityResult;
import androidx.core.app.ActivityCompat;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

/**
 * Bridge for {@link RfScannerActivity}.
 *
 * Camera permission is asked through Capacitor so the WebView sees one consistent answer
 * (`permission_denied` with `permanentlyDenied`) instead of a rejected promise. A successful scan
 * resolves `{ status: "scanned", rfCode, rawText, source, amount? }`; Back / Close resolves
 * `{ status: "cancelled" }` and never throws.
 */
@CapacitorPlugin(
        name = "RfScanner",
        permissions = {
                @Permission(alias = "camera", strings = { Manifest.permission.CAMERA })
        })
public class RfScannerPlugin extends Plugin {

    @PluginMethod
    public void scan(PluginCall call) {
        if (getPermissionState("camera") != PermissionState.GRANTED) {
            requestPermissionForAlias("camera", call, "cameraPermissionsCallback");
            return;
        }
        openScanner(call);
    }

    @PermissionCallback
    private void cameraPermissionsCallback(PluginCall call) {
        if (getPermissionState("camera") != PermissionState.GRANTED) {
            JSObject result = new JSObject();
            result.put("status", "permission_denied");
            boolean permanentlyDenied = getActivity() != null
                    && !ActivityCompat.shouldShowRequestPermissionRationale(
                            getActivity(), Manifest.permission.CAMERA);
            result.put("permanentlyDenied", permanentlyDenied);
            call.resolve(result);
            return;
        }
        openScanner(call);
    }

    private void openScanner(PluginCall call) {
        Intent intent = new Intent(getContext(), RfScannerActivity.class);
        intent.putExtra(RfScannerActivity.EXTRA_TITLE, call.getString("title", "Scan the RF code"));
        intent.putExtra(RfScannerActivity.EXTRA_HINT, call.getString("hint",
                "Point the camera at the QR code or the printed RF code on the bill."));
        intent.putExtra(RfScannerActivity.EXTRA_CANCEL_LABEL, call.getString("cancelLabel", "Close"));
        intent.putExtra(RfScannerActivity.EXTRA_TORCH_LABEL, call.getString("torchLabel", "Flashlight"));
        startActivityForResult(call, intent, "handleScanResult");
    }

    @ActivityCallback
    private void handleScanResult(PluginCall call, ActivityResult result) {
        if (call == null) return;

        if (result.getResultCode() == android.app.Activity.RESULT_OK && result.getData() != null) {
            Intent data = result.getData();
            JSObject resolved = new JSObject();
            resolved.put("status", "scanned");
            resolved.put("rfCode", data.getStringExtra("rfCode"));
            resolved.put("rawText", data.getStringExtra("rawText"));
            resolved.put("source", data.getStringExtra("source"));
            if (data.hasExtra("amount")) {
                resolved.put("amount", data.getDoubleExtra("amount", 0d));
            }
            call.resolve(resolved);
            return;
        }

        JSObject cancelled = new JSObject();
        cancelled.put("status", "cancelled");
        call.resolve(cancelled);
    }
}
