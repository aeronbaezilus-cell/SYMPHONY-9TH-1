package com.symphonyno9.player;

import android.Manifest;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.WebSettings;
import android.webkit.WebView;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {
    private static final int PERMISSION_REQUEST_CODE = 9102;
    private boolean permissionsPrompted = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(MediaNotificationPlugin.class);
        registerPlugin(InternalStoragePlugin.class);
        super.onCreate(savedInstanceState);

        try {
            if (getWindow() != null) {
                getWindow().setFlags(
                    WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
                    WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED
                );
            }
        } catch (Exception ignored) {
            // Ignore if window flags are unavailable
        }

        try {
            if (this.bridge != null && this.bridge.getWebView() != null) {
                WebView webView = this.bridge.getWebView();
                webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
                WebSettings settings = webView.getSettings();
                settings.setMediaPlaybackRequiresUserGesture(false);
                settings.setDomStorageEnabled(true);
                settings.setAllowFileAccess(true);
            }
        } catch (Exception ignored) {
            // Ignore if WebView settings are unavailable
        }

        clearKeepScreenOnFlags();

        // Let the Capacitor WebView initialize and paint its first frame
        // before presenting Android runtime permission dialogs.
        new Handler(Looper.getMainLooper()).postDelayed(
            this::requestAndroidPermissionsIfNeeded,
            650
        );
    }

    @Override
    public void onResume() {
        super.onResume();
        clearKeepScreenOnFlags();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) {
            clearKeepScreenOnFlags();
        }
    }

    @Override
    public void onUserInteraction() {
        super.onUserInteraction();
        clearKeepScreenOnFlags();
    }

    private void clearKeepScreenOnFlags() {
        try {
            if (getWindow() != null) {
                getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            }
        } catch (Exception ignored) {
            // Ignore window flag errors
        }
        try {
            if (this.bridge != null && this.bridge.getWebView() != null) {
                clearViewKeepScreenOnRecursive(this.bridge.getWebView());
            }
        } catch (Exception ignored) {
            // Ignore WebView errors
        }
    }

    private void clearViewKeepScreenOnRecursive(View view) {
        if (view == null) return;
        if (view.getKeepScreenOn()) {
            view.setKeepScreenOn(false);
        }
        if (view instanceof ViewGroup) {
            ViewGroup group = (ViewGroup) view;
            for (int i = 0; i < group.getChildCount(); i++) {
                clearViewKeepScreenOnRecursive(group.getChildAt(i));
            }
        }
    }

    private void requestAndroidPermissionsIfNeeded() {
        if (permissionsPrompted || isFinishing() || isDestroyed()) {
            return;
        }
        permissionsPrompted = true;

        List<String> needed = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            addIfMissing(needed, Manifest.permission.POST_NOTIFICATIONS);
            addIfMissing(needed, Manifest.permission.READ_MEDIA_AUDIO);
            addIfMissing(needed, Manifest.permission.READ_MEDIA_IMAGES);
        } else {
            addIfMissing(needed, Manifest.permission.READ_EXTERNAL_STORAGE);
        }
        if (!needed.isEmpty()) {
            ActivityCompat.requestPermissions(
                this,
                needed.toArray(new String[0]),
                PERMISSION_REQUEST_CODE
            );
        }
    }

    private void addIfMissing(List<String> list, String permission) {
        if (ContextCompat.checkSelfPermission(this, permission) != PackageManager.PERMISSION_GRANTED) {
            list.add(permission);
        }
    }
}
