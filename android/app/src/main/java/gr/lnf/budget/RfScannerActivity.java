package gr.lnf.budget;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.camera.core.Camera;
import androidx.camera.core.CameraSelector;
import androidx.camera.core.ImageAnalysis;
import androidx.camera.core.ImageProxy;
import androidx.camera.core.Preview;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.camera.view.PreviewView;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;

import com.google.android.gms.tasks.Tasks;
import com.google.mlkit.vision.barcode.common.Barcode;
import com.google.mlkit.vision.barcode.BarcodeScanner;
import com.google.mlkit.vision.barcode.BarcodeScannerOptions;
import com.google.mlkit.vision.barcode.BarcodeScanning;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.Text;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;

import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicReference;

/**
 * Full-screen, on-device RF scanner: CameraX preview + ML Kit barcode/OCR.
 *
 * The activity never talks to the network and never touches the WebView directly. It resolves with
 * {@code RESULT_OK} and the first valid RF code (barcode preferred over OCR), or
 * {@code RESULT_CANCELED} on Back / Close. {@link RfScannerPlugin} turns that into a Capacitor
 * result, so the JS side only sees a small, typed object.
 */
public class RfScannerActivity extends AppCompatActivity {

    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_HINT = "hint";
    public static final String EXTRA_CANCEL_LABEL = "cancelLabel";
    public static final String EXTRA_TORCH_LABEL = "torchLabel";

    private static final int REQUEST_CAMERA = 4100;

    private final AtomicBoolean resolved = new AtomicBoolean(false);

    private PreviewView previewView;
    private Button torchButton;
    private ProcessCameraProvider cameraProvider;
    private Camera camera;
    private boolean torchOn = false;

    private BarcodeScanner barcodeScanner;
    private TextRecognizer textRecognizer;
    private ExecutorService cameraExecutor;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
                != PackageManager.PERMISSION_GRANTED) {
            // The plugin requests the permission first; a direct launch without it is a clean cancel.
            setResult(RESULT_CANCELED);
            finish();
            return;
        }

        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        getWindow().setNavigationBarColor(Color.TRANSPARENT);

        barcodeScanner = BarcodeScanning.getClient(
                new BarcodeScannerOptions.Builder()
                        .setBarcodeFormats(Barcode.FORMAT_QR_CODE, Barcode.FORMAT_CODE_128)
                        .build());
        textRecognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);
        cameraExecutor = Executors.newSingleThreadExecutor();

        setContentView(buildContentView());
        startCamera();
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics()));
    }

    private String stringExtra(String key, String fallback) {
        String value = getIntent().getStringExtra(key);
        return value == null || value.trim().isEmpty() ? fallback : value;
    }

    private View buildContentView() {
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);

        previewView = new PreviewView(this);
        previewView.setImplementationMode(PreviewView.ImplementationMode.COMPATIBLE);
        root.addView(previewView, new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));

        // Viewfinder: a simple square outline, centred, so the bill's code lands inside it.
        FrameLayout finder = new FrameLayout(this);
        GradientDrawable outline = new GradientDrawable();
        outline.setColor(Color.TRANSPARENT);
        outline.setStroke(dp(2), Color.argb(220, 255, 255, 255));
        outline.setCornerRadius(dp(18));
        finder.setBackground(outline);
        FrameLayout.LayoutParams finderParams = new FrameLayout.LayoutParams(dp(260), dp(260));
        finderParams.gravity = Gravity.CENTER;
        root.addView(finder, finderParams);

        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.VERTICAL);
        topBar.setBackgroundColor(Color.argb(180, 0, 0, 0));
        int pad = dp(20);
        topBar.setPadding(pad, pad, pad, dp(16));

        TextView title = new TextView(this);
        title.setText(stringExtra(EXTRA_TITLE, "Scan the RF code"));
        title.setTextColor(Color.WHITE);
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 20);
        title.setTypeface(Typeface.DEFAULT_BOLD);
        topBar.addView(title);

        TextView hint = new TextView(this);
        hint.setText(stringExtra(EXTRA_HINT,
                "Point the camera at the QR code or the printed RF code on the bill."));
        hint.setTextColor(Color.argb(220, 255, 255, 255));
        hint.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        hint.setPadding(0, dp(6), 0, 0);
        topBar.addView(hint);

        FrameLayout.LayoutParams topParams = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        topParams.gravity = Gravity.TOP;
        root.addView(topBar, topParams);

        LinearLayout bottomBar = new LinearLayout(this);
        bottomBar.setOrientation(LinearLayout.HORIZONTAL);
        bottomBar.setGravity(Gravity.CENTER_VERTICAL);
        bottomBar.setBackgroundColor(Color.argb(180, 0, 0, 0));
        bottomBar.setPadding(pad, dp(12), pad, dp(12));

        torchButton = new Button(this);
        torchButton.setText(stringExtra(EXTRA_TORCH_LABEL, "Flashlight"));
        torchButton.setAllCaps(false);
        torchButton.setMinHeight(dp(48));
        torchButton.setVisibility(View.GONE);
        torchButton.setOnClickListener(view -> toggleTorch());
        LinearLayout.LayoutParams torchParams = new LinearLayout.LayoutParams(
                ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        bottomBar.addView(torchButton, torchParams);

        View spacer = new View(this);
        bottomBar.addView(spacer, new LinearLayout.LayoutParams(0, 1, 1f));

        Button close = new Button(this);
        close.setText(stringExtra(EXTRA_CANCEL_LABEL, "Close"));
        close.setAllCaps(false);
        close.setMinHeight(dp(48));
        close.setMinWidth(dp(88));
        close.setOnClickListener(view -> cancelScan());
        bottomBar.addView(close);

        FrameLayout.LayoutParams bottomParams = new FrameLayout.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        bottomParams.gravity = Gravity.BOTTOM;
        root.addView(bottomBar, bottomParams);

        // Edge-to-edge: keep the native chrome clear of the status and navigation bars.
        ViewCompat.setOnApplyWindowInsetsListener(root, (view, windowInsets) -> {
            Insets bars = windowInsets.getInsets(WindowInsetsCompat.Type.systemBars());
            topBar.setPadding(pad, pad + bars.top, pad, dp(16));
            bottomBar.setPadding(pad, dp(12), pad, dp(12) + bars.bottom);
            return windowInsets;
        });

        return root;
    }

    private void startCamera() {
        com.google.common.util.concurrent.ListenableFuture<ProcessCameraProvider> future =
                ProcessCameraProvider.getInstance(this);
        future.addListener(() -> {
            try {
                cameraProvider = future.get();
                bindUseCases();
            } catch (Exception error) {
                cancelScan();
            }
        }, ContextCompat.getMainExecutor(this));
    }

    private void bindUseCases() {
        if (cameraProvider == null) return;

        Preview preview = new Preview.Builder().build();
        preview.setSurfaceProvider(previewView.getSurfaceProvider());

        ImageAnalysis analysis = new ImageAnalysis.Builder()
                .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                .build();
        analysis.setAnalyzer(cameraExecutor, new FrameAnalyzer());

        try {
            cameraProvider.unbindAll();
            camera = cameraProvider.bindToLifecycle(
                    this, CameraSelector.DEFAULT_BACK_CAMERA, preview, analysis);
            boolean hasFlash = camera.getCameraInfo().hasFlashUnit();
            torchButton.setVisibility(hasFlash ? View.VISIBLE : View.GONE);
        } catch (Exception error) {
            cancelScan();
        }
    }

    private void toggleTorch() {
        if (camera == null) return;
        torchOn = !torchOn;
        camera.getCameraControl().enableTorch(torchOn);
        torchButton.setSelected(torchOn);
        torchButton.setAlpha(torchOn ? 1f : 0.75f);
    }

    private void cancelScan() {
        if (!resolved.compareAndSet(false, true)) return;
        setResult(RESULT_CANCELED);
        finish();
    }

    @Override
    public void onBackPressed() {
        cancelScan();
    }

    private void finishWithResult(RfCodeParser.ExtractionResult result, String rawText, String source) {
        runOnUiThread(() -> {
            if (!resolved.compareAndSet(false, true)) return;
            Intent data = new Intent();
            data.putExtra("rfCode", result.rfCode);
            data.putExtra("rawText", rawText == null ? result.rawText : rawText);
            data.putExtra("source", source);
            if (result.amount != null) data.putExtra("amount", result.amount);
            setResult(RESULT_OK, data);
            finish();
        });
    }

    /**
     * One frame at a time: both ML Kit tasks read the same {@link android.media.Image}, and the
     * proxy closes only after both complete (Tasks.whenAllComplete), so the buffer is never reused
     * under a detector. A barcode hit wins over OCR in the same frame.
     */
    private final class FrameAnalyzer implements ImageAnalysis.Analyzer {
        @Override
        @androidx.camera.core.ExperimentalGetImage
        public void analyze(@NonNull ImageProxy imageProxy) {
            if (resolved.get() || imageProxy.getImage() == null) {
                imageProxy.close();
                return;
            }

            final android.media.Image mediaImage = imageProxy.getImage();
            final int rotation = imageProxy.getImageInfo().getRotationDegrees();
            AtomicReference<List<Barcode>> barcodeResult = new AtomicReference<>();
            AtomicReference<Text> textResult = new AtomicReference<>();

            com.google.android.gms.tasks.Task<List<Barcode>> barcodeTask = barcodeScanner
                    .process(InputImage.fromMediaImage(mediaImage, rotation))
                    .addOnSuccessListener(barcodeResult::set)
                    .addOnFailureListener(error -> { /* keep OCR as the fallback */ });

            com.google.android.gms.tasks.Task<Text> textTask = textRecognizer
                    .process(InputImage.fromMediaImage(mediaImage, rotation))
                    .addOnSuccessListener(textResult::set)
                    .addOnFailureListener(error -> { /* a missed frame is fine */ });

            Tasks.whenAllComplete(barcodeTask, textTask).addOnCompleteListener(task -> {
                try {
                    handleFrame(barcodeResult.get(), textResult.get());
                } finally {
                    imageProxy.close();
                }
            });
        }
    }

    private void handleFrame(List<Barcode> barcodes, Text text) {
        if (resolved.get()) return;

        if (barcodes != null) {
            for (Barcode barcode : barcodes) {
                String value = barcode.getRawValue() != null
                        ? barcode.getRawValue()
                        : barcode.getDisplayValue();
                RfCodeParser.ExtractionResult parsed = RfCodeParser.extract(value);
                if (parsed != null) {
                    finishWithResult(parsed, value, "barcode");
                    return;
                }
            }
        }

        if (text != null) {
            String value = text.getText();
            RfCodeParser.ExtractionResult parsed = RfCodeParser.extract(value);
            if (parsed != null) {
                finishWithResult(parsed, value, "ocr");
            }
        }
    }

    @Override
    protected void onDestroy() {
        super.onDestroy();
        if (cameraProvider != null) cameraProvider.unbindAll();
        if (cameraExecutor != null) cameraExecutor.shutdown();
        if (barcodeScanner != null) barcodeScanner.close();
        if (textRecognizer != null) textRecognizer.close();
    }
}
