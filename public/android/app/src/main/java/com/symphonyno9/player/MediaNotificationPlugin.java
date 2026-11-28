package com.symphonyno9.player;

import android.content.Context;
import android.content.Intent;
import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.lang.ref.WeakReference;

@CapacitorPlugin(name = "MediaNotification")
public class MediaNotificationPlugin extends Plugin {
    private static WeakReference<MediaNotificationPlugin> instanceRef = new WeakReference<>(null);

    @Override
    public void load() {
        instanceRef = new WeakReference<>(this);
    }

    public static void dispatchMediaAction(String action, long positionMs) {
        MediaNotificationPlugin plugin = instanceRef.get();
        if (plugin == null) return;
        JSObject data = new JSObject();
        data.put("action", action);
        if (positionMs >= 0) {
            data.put("positionMs", positionMs);
        }
        plugin.notifyListeners("mediaAction", data);
    }

    private long getLongCompat(PluginCall call, String key, long fallback) {
        Object raw = call.getData().opt(key);
        if (raw instanceof Number) {
            double val = ((Number) raw).doubleValue();
            if (!Double.isNaN(val) && !Double.isInfinite(val)) {
                return Math.max(0L, Math.round(val));
            }
        }
        return fallback;
    }

    private float getFloatCompat(PluginCall call, String key, float fallback) {
        Object raw = call.getData().opt(key);
        if (raw instanceof Number) {
            float val = ((Number) raw).floatValue();
            if (!Float.isNaN(val) && !Float.isInfinite(val) && val > 0f) {
                return val;
            }
        }
        return fallback;
    }

    @PluginMethod
    public void updateMedia(PluginCall call) {
        Context ctx = getContext();
        Intent intent = new Intent(ctx, MediaPlaybackService.class);
        intent.setAction(MediaPlaybackService.ACTION_UPDATE);
        intent.putExtra(MediaPlaybackService.EXTRA_TITLE, call.getString("title", "Symphony No. 9"));
        intent.putExtra(MediaPlaybackService.EXTRA_ARTIST, call.getString("artist", "<unknown>"));
        intent.putExtra(MediaPlaybackService.EXTRA_ALBUM, call.getString("album", "Symphony No. 9"));
        intent.putExtra(MediaPlaybackService.EXTRA_IS_PLAYING, Boolean.TRUE.equals(call.getBoolean("isPlaying", false)));
        intent.putExtra(MediaPlaybackService.EXTRA_IS_FAVORITE, Boolean.TRUE.equals(call.getBoolean("isFavorite", false)));
        intent.putExtra(MediaPlaybackService.EXTRA_DURATION_MS, getLongCompat(call, "durationMs", 0L));
        intent.putExtra(MediaPlaybackService.EXTRA_POSITION_MS, getLongCompat(call, "positionMs", 0L));
        intent.putExtra(MediaPlaybackService.EXTRA_PLAYBACK_SPEED, getFloatCompat(call, "playbackRate", 1.0f));

        String artwork = call.getString("artworkBase64", "");
        MediaPlaybackService.setPendingArtworkBase64(artwork);

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ctx.startForegroundService(intent);
            } else {
                ctx.startService(intent);
            }
        } catch (Exception ignored) {
            // ignore foreground restriction fallback
        }
        call.resolve();
    }

    @PluginMethod
    public void updatePosition(PluginCall call) {
        Context ctx = getContext();
        Intent intent = new Intent(ctx, MediaPlaybackService.class);
        intent.setAction(MediaPlaybackService.ACTION_UPDATE_POSITION);
        intent.putExtra(MediaPlaybackService.EXTRA_IS_PLAYING, Boolean.TRUE.equals(call.getBoolean("isPlaying", false)));
        intent.putExtra(MediaPlaybackService.EXTRA_DURATION_MS, getLongCompat(call, "durationMs", 0L));
        intent.putExtra(MediaPlaybackService.EXTRA_POSITION_MS, getLongCompat(call, "positionMs", 0L));
        intent.putExtra(MediaPlaybackService.EXTRA_PLAYBACK_SPEED, getFloatCompat(call, "playbackRate", 1.0f));
        try {
            ctx.startService(intent);
        } catch (Exception ignored) {
            // ignore if service not started yet
        }
        call.resolve();
    }

    @PluginMethod
    public void setFloatingOverlay(PluginCall call) {
        Context ctx = getContext();
        boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
        Intent intent = new Intent(ctx, MediaPlaybackService.class);
        intent.setAction(MediaPlaybackService.ACTION_SET_OVERLAY);
        intent.putExtra(MediaPlaybackService.EXTRA_OVERLAY_ENABLED, enabled);
        try {
            ctx.startService(intent);
        } catch (Exception ignored) {
            // ignore if service not started yet
        }
        call.resolve();
    }

    @PluginMethod
    public void clearMedia(PluginCall call) {
        MediaPlaybackService.setPendingArtworkBase64(null);
        Context ctx = getContext();
        Intent intent = new Intent(ctx, MediaPlaybackService.class);
        intent.setAction(MediaPlaybackService.ACTION_STOP);
        try {
            ctx.startService(intent);
        } catch (Exception ignored) {
            // ignore
        }
        call.resolve();
    }
}
