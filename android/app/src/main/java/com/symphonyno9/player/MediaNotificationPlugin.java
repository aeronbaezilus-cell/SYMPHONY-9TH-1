package com.symphonyno9.player;

import android.app.Activity;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.database.ContentObserver;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.audiofx.AudioEffect;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.lang.ref.WeakReference;
import java.util.List;

@CapacitorPlugin(name = "MediaNotification")
public class MediaNotificationPlugin extends Plugin {
    private static WeakReference<MediaNotificationPlugin> instanceRef = new WeakReference<>(null);
    private static final String ACTION_VOLUME_CHANGED = "android.media.VOLUME_CHANGED_ACTION";

    private AudioManager audioManager;
    private AudioFocusRequest focusRequest;
    private int audioFocusLevel = 4;
    private boolean hasAudioFocus = false;
    private int lastObservedMusicVol = -1;
    private ContentObserver volumeObserver;
    private BroadcastReceiver volumeReceiver;

    private final AudioManager.OnAudioFocusChangeListener focusChangeListener = new AudioManager.OnAudioFocusChangeListener() {
        @Override
        public void onAudioFocusChange(int focusChange) {
            if (audioFocusLevel <= 1) {
                return;
            }
            if (focusChange == AudioManager.AUDIOFOCUS_LOSS) {
                hasAudioFocus = false;
                if (audioFocusLevel >= 3) {
                    dispatchMediaAction("focus_pause", -1);
                }
            } else if (focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) {
                if (audioFocusLevel >= 3) {
                    dispatchMediaAction("focus_pause", -1);
                } else {
                    dispatchMediaAction("focus_duck", -1);
                }
            } else if (focusChange == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK) {
                dispatchMediaAction("focus_duck", -1);
            } else if (focusChange == AudioManager.AUDIOFOCUS_GAIN) {
                hasAudioFocus = true;
                dispatchMediaAction("focus_unduck", -1);
                if (audioFocusLevel >= 4) {
                    dispatchMediaAction("focus_regain", -1);
                }
            }
        }
    };

    @Override
    public void load() {
        instanceRef = new WeakReference<>(this);
        Context ctx = getContext();
        if (ctx != null) {
            audioManager = (AudioManager) ctx.getSystemService(Context.AUDIO_SERVICE);
            registerVolumeObservers(ctx);
        }
    }

    @Override
    protected void handleOnDestroy() {
        Context ctx = getContext();
        if (ctx != null) {
            if (volumeObserver != null) {
                try {
                    ctx.getContentResolver().unregisterContentObserver(volumeObserver);
                } catch (Exception ignored) {
                    // ignore
                }
                volumeObserver = null;
            }
            if (volumeReceiver != null) {
                try {
                    ctx.unregisterReceiver(volumeReceiver);
                } catch (Exception ignored) {
                    // ignore
                }
                volumeReceiver = null;
            }
        }
        abandonSystemAudioFocus();
        super.handleOnDestroy();
    }

    private void registerVolumeObservers(Context ctx) {
        emitCurrentSystemVolume();

        volumeObserver = new ContentObserver(new Handler(Looper.getMainLooper())) {
            @Override
            public void onChange(boolean selfChange) {
                super.onChange(selfChange);
                emitCurrentSystemVolume();
            }
        };
        try {
            ctx.getContentResolver().registerContentObserver(
                Settings.System.CONTENT_URI,
                true,
                volumeObserver
            );
        } catch (Exception ignored) {
            // ignore
        }

        volumeReceiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context context, Intent intent) {
                emitCurrentSystemVolume();
            }
        };
        try {
            IntentFilter filter = new IntentFilter(ACTION_VOLUME_CHANGED);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                ctx.registerReceiver(volumeReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
            } else {
                ctx.registerReceiver(volumeReceiver, filter);
            }
        } catch (Exception ignored) {
            // ignore
        }
    }

    private void emitCurrentSystemVolume() {
        if (audioManager == null) return;
        try {
            int cur = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC);
            int max = Math.max(1, audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
            if (cur == lastObservedMusicVol) return;
            lastObservedMusicVol = cur;
            JSObject data = new JSObject();
            data.put("volume", cur);
            data.put("maxVolume", max);
            data.put("ratio", (double) cur / (double) max);
            data.put("isMuted", cur <= 0);
            notifyListeners("systemVolume", data);
        } catch (Exception ignored) {
            // ignore
        }
    }

    private void requestSystemAudioFocus() {
        if (audioManager == null || audioFocusLevel <= 1) return;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                AudioAttributes attrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                    .build();
                focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                    .setAudioAttributes(attrs)
                    .setWillPauseWhenDucked(false)
                    .setOnAudioFocusChangeListener(focusChangeListener, new Handler(Looper.getMainLooper()))
                    .build();
                int res = audioManager.requestAudioFocus(focusRequest);
                hasAudioFocus = (res == AudioManager.AUDIOFOCUS_REQUEST_GRANTED);
            } else {
                @SuppressWarnings("deprecation")
                int res = audioManager.requestAudioFocus(
                    focusChangeListener,
                    AudioManager.STREAM_MUSIC,
                    AudioManager.AUDIOFOCUS_GAIN
                );
                hasAudioFocus = (res == AudioManager.AUDIOFOCUS_REQUEST_GRANTED);
            }
        } catch (Exception ignored) {
            // ignore
        }
    }

    private void abandonSystemAudioFocus() {
        if (audioManager == null || !hasAudioFocus) return;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && focusRequest != null) {
                audioManager.abandonAudioFocusRequest(focusRequest);
            } else {
                @SuppressWarnings("deprecation")
                int ignoredRes = audioManager.abandonAudioFocus(focusChangeListener);
            }
        } catch (Exception ignored) {
            // ignore
        }
        hasAudioFocus = false;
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
    public void setAudioFocusConfig(PluginCall call) {
        int nextLevel = (int) getLongCompat(call, "level", 4L);
        if (nextLevel < 1) nextLevel = 1;
        if (nextLevel > 4) nextLevel = 4;
        boolean isPlaying = Boolean.TRUE.equals(call.getBoolean("isPlaying", false));

        audioFocusLevel = nextLevel;
        if (audioFocusLevel <= 1) {
            abandonSystemAudioFocus();
        } else if (isPlaying) {
            requestSystemAudioFocus();
        }

        JSObject ret = new JSObject();
        ret.put("level", audioFocusLevel);
        ret.put("hasFocus", hasAudioFocus);
        call.resolve(ret);
    }

    @PluginMethod
    public void getSystemVolume(PluginCall call) {
        JSObject ret = new JSObject();
        if (audioManager == null && getContext() != null) {
            audioManager = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        }
        if (audioManager != null) {
            int cur = audioManager.getStreamVolume(AudioManager.STREAM_MUSIC);
            int max = Math.max(1, audioManager.getStreamMaxVolume(AudioManager.STREAM_MUSIC));
            ret.put("volume", cur);
            ret.put("maxVolume", max);
            ret.put("ratio", (double) cur / (double) max);
            ret.put("isMuted", cur <= 0);
        } else {
            ret.put("volume", 1);
            ret.put("maxVolume", 1);
            ret.put("ratio", 1.0);
            ret.put("isMuted", false);
        }
        call.resolve(ret);
    }

    @PluginMethod
    public void openSystemEqualizer(PluginCall call) {
        Activity activity = getActivity();
        Context ctx = getContext();
        JSObject ret = new JSObject();
        if (activity == null || ctx == null) {
            ret.put("opened", false);
            call.resolve(ret);
            return;
        }

        Intent intent = new Intent(AudioEffect.ACTION_DISPLAY_AUDIO_EFFECT_CONTROL_PANEL);
        intent.putExtra(AudioEffect.EXTRA_PACKAGE_NAME, ctx.getPackageName());
        intent.putExtra(AudioEffect.EXTRA_CONTENT_TYPE, AudioEffect.CONTENT_TYPE_MUSIC);
        intent.putExtra(AudioEffect.EXTRA_AUDIO_SESSION, 0);

        if (intent.resolveActivity(ctx.getPackageManager()) != null) {
            try {
                activity.startActivityForResult(intent, 9130);
                ret.put("opened", true);
                call.resolve(ret);
                return;
            } catch (Exception ignored) {
                // fallback below
            }
        }
        ret.put("opened", false);
        call.resolve(ret);
    }

    @PluginMethod
    public void updateMedia(PluginCall call) {
        Context ctx = getContext();
        boolean playing = Boolean.TRUE.equals(call.getBoolean("isPlaying", false));
        if (playing && audioFocusLevel > 1) {
            requestSystemAudioFocus();
        } else if (!playing) {
            // Keep focus level ready unless explicitly stopped
        }

        Intent intent = new Intent(ctx, MediaPlaybackService.class);
        intent.setAction(MediaPlaybackService.ACTION_UPDATE);
        intent.putExtra(MediaPlaybackService.EXTRA_TITLE, call.getString("title", "Symphony No. 9"));
        intent.putExtra(MediaPlaybackService.EXTRA_ARTIST, call.getString("artist", "<unknown>"));
        intent.putExtra(MediaPlaybackService.EXTRA_ALBUM, call.getString("album", "Symphony No. 9"));
        intent.putExtra(MediaPlaybackService.EXTRA_IS_PLAYING, playing);
        intent.putExtra(MediaPlaybackService.EXTRA_IS_FAVORITE, Boolean.TRUE.equals(call.getBoolean("isFavorite", false)));
        intent.putExtra(MediaPlaybackService.EXTRA_DURATION_MS, getLongCompat(call, "durationMs", 0L));
        intent.putExtra(MediaPlaybackService.EXTRA_POSITION_MS, getLongCompat(call, "positionMs", 0L));
        intent.putExtra(MediaPlaybackService.EXTRA_PLAYBACK_SPEED, getFloatCompat(call, "playbackRate", 1.0f));
        if (call.getData().has("preferHardwareDecoder")) {
            intent.putExtra(
                MediaPlaybackService.EXTRA_PREFER_HW_DECODER,
                Boolean.TRUE.equals(call.getBoolean("preferHardwareDecoder", true))
            );
        }
        if (call.getData().has("isVideo")) {
            intent.putExtra(
                MediaPlaybackService.EXTRA_IS_VIDEO,
                Boolean.TRUE.equals(call.getBoolean("isVideo", false))
            );
        }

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
    public void configureMediaController(PluginCall call) {
        Context ctx = getContext();
        boolean preferHw = Boolean.TRUE.equals(call.getBoolean("preferHardwareDecoder", true));
        String decoderMode = call.getString("decoderMode", preferHw ? "HW" : "SW");
        boolean isVideo = Boolean.TRUE.equals(call.getBoolean("isVideo", false));
        boolean is4k = Boolean.TRUE.equals(call.getBoolean("is4k", false));
        int videoWidth = (int) getLongCompat(call, "videoWidth", 0L);
        int videoHeight = (int) getLongCompat(call, "videoHeight", 0L);
        String title = call.getString("title", "");

        Intent intent = new Intent(ctx, MediaPlaybackService.class);
        intent.setAction(MediaPlaybackService.ACTION_CONFIGURE_PLAYBACK);
        intent.putExtra(MediaPlaybackService.EXTRA_PREFER_HW_DECODER, preferHw);
        intent.putExtra(MediaPlaybackService.EXTRA_DECODER_MODE, decoderMode != null ? decoderMode : "HW");
        intent.putExtra(MediaPlaybackService.EXTRA_IS_VIDEO, isVideo);
        intent.putExtra(MediaPlaybackService.EXTRA_IS_4K, is4k);
        intent.putExtra(MediaPlaybackService.EXTRA_VIDEO_WIDTH, videoWidth);
        intent.putExtra(MediaPlaybackService.EXTRA_VIDEO_HEIGHT, videoHeight);
        if (title != null && !title.isEmpty()) {
            intent.putExtra(MediaPlaybackService.EXTRA_TITLE, title);
        }

        try {
            ctx.startService(intent);
        } catch (Exception ignored) {
            // Ignore background start restriction if app hasn't entered foreground service yet
        }

        List<String> decoders = MediaPlaybackService.probe4kHardwareDecodersList();
        JSArray decodersArr = new JSArray();
        for (String d : decoders) {
            decodersArr.put(d);
        }

        JSObject ret = new JSObject();
        ret.put("controllerConfigured", true);
        ret.put("preferHardwareDecoder", preferHw);
        ret.put("decoderMode", decoderMode != null ? decoderMode : "HW");
        ret.put("supports4kHardwareDecoding", !decoders.isEmpty());
        ret.put("preferred4kDecoder", decoders.isEmpty() ? "" : decoders.get(0));
        ret.put("decoders4K", decodersArr);
        call.resolve(ret);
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
        abandonSystemAudioFocus();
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
