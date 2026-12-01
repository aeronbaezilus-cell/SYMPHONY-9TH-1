package com.symphonyno9.player;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Shader;
import android.graphics.drawable.Drawable;
import android.media.AudioManager;
import android.media.MediaCodecInfo;
import android.media.MediaCodecList;
import android.os.Build;
import android.os.Bundle;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.SystemClock;
import android.provider.Settings;
import android.support.v4.media.MediaMetadataCompat;
import android.support.v4.media.session.MediaControllerCompat;
import android.support.v4.media.session.MediaSessionCompat;
import android.support.v4.media.session.PlaybackStateCompat;
import android.text.TextUtils;
import android.util.Base64;
import androidx.annotation.Nullable;
import androidx.core.app.NotificationCompat;
import androidx.core.app.ServiceCompat;
import androidx.core.content.ContextCompat;
import androidx.media.app.NotificationCompat.MediaStyle;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

public class MediaPlaybackService extends Service {
    public static final String CHANNEL_ID = "symphony_no9_media";
    public static final int NOTIFICATION_ID = 9001;

    public static final String ACTION_UPDATE = "com.symphonyno9.player.ACTION_UPDATE";
    public static final String ACTION_UPDATE_POSITION = "com.symphonyno9.player.ACTION_UPDATE_POSITION";
    public static final String ACTION_CONFIGURE_PLAYBACK = "com.symphonyno9.player.ACTION_CONFIGURE_PLAYBACK";
    public static final String ACTION_PLAY = "com.symphonyno9.player.ACTION_PLAY";
    public static final String ACTION_PAUSE = "com.symphonyno9.player.ACTION_PAUSE";
    public static final String ACTION_PREV = "com.symphonyno9.player.ACTION_PREV";
    public static final String ACTION_NEXT = "com.symphonyno9.player.ACTION_NEXT";
    public static final String ACTION_FAVORITE = "com.symphonyno9.player.ACTION_FAVORITE";
    public static final String ACTION_STOP = "com.symphonyno9.player.ACTION_STOP";
    public static final String ACTION_SET_OVERLAY = "com.symphonyno9.player.ACTION_SET_OVERLAY";

    private static final String CUSTOM_ACTION_FAVORITE = "com.symphonyno9.player.CUSTOM_FAVORITE";
    private static final String CUSTOM_ACTION_CLOSE = "com.symphonyno9.player.CUSTOM_CLOSE";

    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_ARTIST = "artist";
    public static final String EXTRA_ALBUM = "album";
    public static final String EXTRA_IS_PLAYING = "isPlaying";
    public static final String EXTRA_IS_FAVORITE = "isFavorite";
    public static final String EXTRA_DURATION_MS = "durationMs";
    public static final String EXTRA_POSITION_MS = "positionMs";
    public static final String EXTRA_PLAYBACK_SPEED = "playbackSpeed";
    public static final String EXTRA_ARTWORK_BASE64 = "artworkBase64";
    public static final String EXTRA_OVERLAY_ENABLED = "overlayEnabled";
    public static final String EXTRA_PREFER_HW_DECODER = "preferHardwareDecoder";
    public static final String EXTRA_DECODER_MODE = "decoderMode";
    public static final String EXTRA_IS_VIDEO = "isVideo";
    public static final String EXTRA_IS_4K = "is4k";
    public static final String EXTRA_VIDEO_WIDTH = "videoWidth";
    public static final String EXTRA_VIDEO_HEIGHT = "videoHeight";

    private static volatile String pendingArtworkBase64 = null;

    public static void setPendingArtworkBase64(@Nullable String base64) {
        pendingArtworkBase64 = (base64 != null && !base64.isEmpty()) ? base64 : null;
    }

    private MediaSessionCompat mediaSession;
    private MediaControllerCompat mediaController;
    private PowerManager.WakeLock playbackWakeLock;
    private Bitmap lastArtworkBitmap;
    private Bitmap defaultArtworkBitmap;
    private String lastArtworkSignature = "";

    private String currentTitle = "Symphony No. 9";
    private String currentArtist = "<unknown>";
    private String currentAlbum = "Symphony No. 9";
    private boolean currentIsPlaying = false;
    private boolean currentIsFavorite = false;
    private long currentDurationMs = 0L;
    private long currentPositionMs = 0L;
    private float currentPlaybackSpeed = 1.0f;
    private boolean hasActiveForeground = false;
    private boolean overlayEnabled = false;

    private boolean preferHardwareDecoder = true;
    private String currentDecoderMode = "HW";
    private boolean currentIsVideo = false;
    private boolean currentIs4k = false;
    private int currentVideoWidth = 0;
    private int currentVideoHeight = 0;
    private List<String> cached4kHardwareDecoders = new ArrayList<>();

    public static List<String> probe4kHardwareDecodersList() {
        Set<String> found = new LinkedHashSet<>();
        String[] targetMimes = new String[] {
            "video/hevc",
            "video/avc",
            "video/x-vnd.on2.vp9",
            "video/x-vnd.on2.vp8",
            "video/av01",
            "video/mp4v-es",
            "video/mpeg2",
            "video/3gpp",
            "video/x-ms-wmv",
            "video/wvc1"
        };
        try {
            MediaCodecList codecList = new MediaCodecList(MediaCodecList.REGULAR_CODECS);
            for (MediaCodecInfo info : codecList.getCodecInfos()) {
                if (info.isEncoder()) continue;
                boolean isHw;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    isHw = info.isHardwareAccelerated() && !info.isSoftwareOnly();
                } else {
                    String lower = info.getName().toLowerCase(Locale.US);
                    isHw = !lower.startsWith("omx.google.") && !lower.startsWith("c2.android.") && !lower.contains(".sw.");
                }
                if (!isHw) continue;
                for (String mime : targetMimes) {
                    for (String supportedType : info.getSupportedTypes()) {
                        if (!mime.equalsIgnoreCase(supportedType)) continue;
                        try {
                            MediaCodecInfo.CodecCapabilities caps = info.getCapabilitiesForType(supportedType);
                            MediaCodecInfo.VideoCapabilities vCaps = caps != null ? caps.getVideoCapabilities() : null;
                            if (vCaps != null && vCaps.isSizeSupported(3840, 2160)) {
                                found.add(info.getName() + " (" + mime + ")");
                            }
                        } catch (Exception ignored) {
                            // Ignore codec capability edge cases
                        }
                    }
                }
            }
        } catch (Exception ignored) {
            // Return discovered decoders
        }
        return new ArrayList<>(found);
    }

    @Override
    public void onCreate() {
        super.onCreate();
        createNotificationChannel();
        cached4kHardwareDecoders = probe4kHardwareDecodersList();

        mediaSession = new MediaSessionCompat(this, "SymphonyNo9Session");
        mediaSession.setFlags(
            MediaSessionCompat.FLAG_HANDLES_MEDIA_BUTTONS |
            MediaSessionCompat.FLAG_HANDLES_TRANSPORT_CONTROLS
        );
        try {
            mediaSession.setPlaybackToLocal(AudioManager.STREAM_MUSIC);
        } catch (Exception ignored) {
            // Ignore stream routing fallback
        }

        mediaSession.setCallback(new MediaSessionCompat.Callback() {
            @Override
            public void onPrepare() {
                configureNativeMediaControllerExtras();
            }

            @Override
            public void onPlay() {
                MediaNotificationPlugin.dispatchMediaAction("play", -1);
            }

            @Override
            public void onPause() {
                MediaNotificationPlugin.dispatchMediaAction("pause", -1);
            }

            @Override
            public void onSkipToPrevious() {
                MediaNotificationPlugin.dispatchMediaAction("previous", -1);
            }

            @Override
            public void onSkipToNext() {
                MediaNotificationPlugin.dispatchMediaAction("next", -1);
            }

            @Override
            public void onSeekTo(long pos) {
                MediaNotificationPlugin.dispatchMediaAction("seekto", pos);
                updatePlaybackStateOnly(currentIsPlaying, pos, currentPlaybackSpeed);
            }

            @Override
            public void onSetPlaybackSpeed(float speed) {
                if (speed > 0f) {
                    currentPlaybackSpeed = speed;
                    updatePlaybackStateOnly(currentIsPlaying, currentPositionMs, currentPlaybackSpeed);
                }
            }

            @Override
            public void onCustomAction(String action, Bundle extras) {
                if (CUSTOM_ACTION_FAVORITE.equals(action)) {
                    MediaNotificationPlugin.dispatchMediaAction("favorite", -1);
                } else if (CUSTOM_ACTION_CLOSE.equals(action)) {
                    MediaNotificationPlugin.dispatchMediaAction("stop", -1);
                    hasActiveForeground = false;
                    updateWakeLock(false);
                    syncFloatingOverlay(false);
                    stopForegroundCompat();
                    stopSelf();
                }
            }

            @Override
            public void onStop() {
                MediaNotificationPlugin.dispatchMediaAction("stop", -1);
                hasActiveForeground = false;
                updateWakeLock(false);
                syncFloatingOverlay(false);
                stopForegroundCompat();
                stopSelf();
            }
        });

        try {
            mediaController = new MediaControllerCompat(this, mediaSession.getSessionToken());
        } catch (Exception ignored) {
            mediaController = null;
        }
        configureNativeMediaControllerExtras();
        mediaSession.setActive(true);
    }

    private void configureNativeMediaControllerExtras() {
        if (mediaSession == null) return;
        if (cached4kHardwareDecoders.isEmpty()) {
            cached4kHardwareDecoders = probe4kHardwareDecodersList();
        }
        String preferredDecoder = cached4kHardwareDecoders.isEmpty() ? "" : cached4kHardwareDecoders.get(0);
        Bundle extras = new Bundle();
        extras.putBoolean("symphony.prefer_hw_decoder", preferHardwareDecoder);
        extras.putString("symphony.decoder_mode", currentDecoderMode);
        extras.putBoolean("symphony.high_res_priority", preferHardwareDecoder);
        extras.putString("symphony.max_target_resolution", "3840x2160");
        extras.putBoolean("symphony.is_video_surface", currentIsVideo);
        extras.putBoolean("symphony.is_4k", currentIs4k);
        extras.putInt("symphony.video_width", currentVideoWidth);
        extras.putInt("symphony.video_height", currentVideoHeight);
        extras.putString("symphony.preferred_4k_decoder", preferredDecoder);
        extras.putString("symphony.hw_decoders_4k", TextUtils.join(", ", cached4kHardwareDecoders));
        mediaSession.setExtras(extras);
        if (mediaController == null) {
            try {
                mediaController = new MediaControllerCompat(this, mediaSession.getSessionToken());
            } catch (Exception ignored) {
                // ignore
            }
        }
    }

    private void updateWakeLock(boolean active) {
        try {
            if (active) {
                if (playbackWakeLock == null) {
                    PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
                    if (pm != null) {
                        playbackWakeLock = pm.newWakeLock(
                            PowerManager.PARTIAL_WAKE_LOCK,
                            "SymphonyNo9::HighResPlaybackWakeLock"
                        );
                        playbackWakeLock.setReferenceCounted(false);
                    }
                }
                if (playbackWakeLock != null && !playbackWakeLock.isHeld()) {
                    playbackWakeLock.acquire(6 * 60 * 60 * 1000L);
                }
            } else if (playbackWakeLock != null && playbackWakeLock.isHeld()) {
                playbackWakeLock.release();
            }
        } catch (Exception ignored) {
            // Wake lock is optional
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) {
            return START_NOT_STICKY;
        }
        String action = intent.getAction();
        if (ACTION_PLAY.equals(action)) {
            MediaNotificationPlugin.dispatchMediaAction("play", -1);
            return START_STICKY;
        }
        if (ACTION_PAUSE.equals(action)) {
            MediaNotificationPlugin.dispatchMediaAction("pause", -1);
            return START_STICKY;
        }
        if (ACTION_PREV.equals(action)) {
            MediaNotificationPlugin.dispatchMediaAction("previous", -1);
            return START_STICKY;
        }
        if (ACTION_NEXT.equals(action)) {
            MediaNotificationPlugin.dispatchMediaAction("next", -1);
            return START_STICKY;
        }
        if (ACTION_FAVORITE.equals(action)) {
            MediaNotificationPlugin.dispatchMediaAction("favorite", -1);
            return START_STICKY;
        }
        if (ACTION_STOP.equals(action)) {
            MediaNotificationPlugin.dispatchMediaAction("stop", -1);
            hasActiveForeground = false;
            updateWakeLock(false);
            syncFloatingOverlay(false);
            stopForegroundCompat();
            stopSelf();
            return START_NOT_STICKY;
        }

        if (ACTION_CONFIGURE_PLAYBACK.equals(action)) {
            preferHardwareDecoder = intent.getBooleanExtra(EXTRA_PREFER_HW_DECODER, true);
            String modeExtra = intent.getStringExtra(EXTRA_DECODER_MODE);
            if (modeExtra != null && !modeExtra.isEmpty()) {
                currentDecoderMode = modeExtra;
            } else {
                currentDecoderMode = preferHardwareDecoder ? "HW" : "SW";
            }
            currentIsVideo = intent.getBooleanExtra(EXTRA_IS_VIDEO, currentIsVideo);
            currentIs4k = intent.getBooleanExtra(EXTRA_IS_4K, currentIs4k);
            int vw = intent.getIntExtra(EXTRA_VIDEO_WIDTH, 0);
            int vh = intent.getIntExtra(EXTRA_VIDEO_HEIGHT, 0);
            if (vw > 0) currentVideoWidth = vw;
            if (vh > 0) currentVideoHeight = vh;
            String optTitle = intent.getStringExtra(EXTRA_TITLE);
            if (optTitle != null && !optTitle.isEmpty()) {
                currentTitle = optTitle;
            }
            configureNativeMediaControllerExtras();
            if (hasActiveForeground) {
                Bitmap art = lastArtworkBitmap != null ? lastArtworkBitmap : getDefaultArtworkBitmap();
                updateSessionMetadata(currentTitle, currentArtist, currentAlbum, currentDurationMs, art);
                updatePlaybackStateOnly(currentIsPlaying, currentPositionMs, currentPlaybackSpeed);
            }
            return START_STICKY;
        }

        if (ACTION_SET_OVERLAY.equals(action)) {
            overlayEnabled = intent.getBooleanExtra(EXTRA_OVERLAY_ENABLED, false);
            syncFloatingOverlay(overlayEnabled && hasActiveForeground);
            return START_STICKY;
        }

        if (ACTION_UPDATE_POSITION.equals(action)) {
            if (!hasActiveForeground) {
                return START_NOT_STICKY;
            }
            boolean isPlaying = intent.getBooleanExtra(EXTRA_IS_PLAYING, currentIsPlaying);
            long durationMs = intent.getLongExtra(EXTRA_DURATION_MS, currentDurationMs);
            long positionMs = intent.getLongExtra(EXTRA_POSITION_MS, currentPositionMs);
            float speed = intent.getFloatExtra(EXTRA_PLAYBACK_SPEED, currentPlaybackSpeed);

            boolean playChanged = (isPlaying != currentIsPlaying);
            boolean durationUpdated = (durationMs > 0L && Math.abs(durationMs - currentDurationMs) > 500L);
            currentIsPlaying = isPlaying;
            currentPositionMs = Math.max(0L, positionMs);
            currentPlaybackSpeed = speed > 0f ? speed : 1.0f;
            updateWakeLock(currentIsPlaying);

            if (durationUpdated) {
                currentDurationMs = durationMs;
                Bitmap art = lastArtworkBitmap != null ? lastArtworkBitmap : getDefaultArtworkBitmap();
                updateSessionAndNotification(
                    currentTitle,
                    currentArtist,
                    currentAlbum,
                    currentIsPlaying,
                    currentIsFavorite,
                    currentDurationMs,
                    currentPositionMs,
                    currentPlaybackSpeed,
                    art
                );
            } else {
                updatePlaybackStateOnly(currentIsPlaying, currentPositionMs, currentPlaybackSpeed);
            }
            if (playChanged && overlayEnabled) {
                syncFloatingOverlay(true);
            }
            return START_STICKY;
        }

        if (ACTION_UPDATE.equals(action)) {
            String title = intent.getStringExtra(EXTRA_TITLE);
            String artist = intent.getStringExtra(EXTRA_ARTIST);
            String album = intent.getStringExtra(EXTRA_ALBUM);
            boolean isPlaying = intent.getBooleanExtra(EXTRA_IS_PLAYING, false);
            boolean isFavorite = intent.getBooleanExtra(EXTRA_IS_FAVORITE, false);
            long durationMs = intent.getLongExtra(EXTRA_DURATION_MS, 0L);
            long positionMs = intent.getLongExtra(EXTRA_POSITION_MS, 0L);
            float speed = intent.getFloatExtra(EXTRA_PLAYBACK_SPEED, 1.0f);
            if (intent.hasExtra(EXTRA_PREFER_HW_DECODER)) {
                preferHardwareDecoder = intent.getBooleanExtra(EXTRA_PREFER_HW_DECODER, true);
            }
            if (intent.hasExtra(EXTRA_IS_VIDEO)) {
                currentIsVideo = intent.getBooleanExtra(EXTRA_IS_VIDEO, false);
            }
            String artData = intent.getStringExtra(EXTRA_ARTWORK_BASE64);
            if (artData == null || artData.isEmpty()) {
                artData = pendingArtworkBase64;
            }

            currentTitle = (title != null && !title.isEmpty()) ? title : "Symphony No. 9";
            currentArtist = (artist != null && !artist.isEmpty()) ? artist : "<unknown>";
            currentAlbum = (album != null && !album.isEmpty()) ? album : "Symphony No. 9";
            currentIsPlaying = isPlaying;
            currentIsFavorite = isFavorite;
            currentDurationMs = Math.max(0L, durationMs);
            currentPositionMs = Math.max(0L, positionMs);
            currentPlaybackSpeed = speed > 0f ? speed : 1.0f;

            configureNativeMediaControllerExtras();
            updateWakeLock(currentIsPlaying);

            Bitmap artBitmap = resolveArtworkBitmap(artData);
            updateSessionAndNotification(
                currentTitle,
                currentArtist,
                currentAlbum,
                currentIsPlaying,
                currentIsFavorite,
                currentDurationMs,
                currentPositionMs,
                currentPlaybackSpeed,
                artBitmap
            );
            if (overlayEnabled) {
                syncFloatingOverlay(true);
            }
        }

        return START_STICKY;
    }

    private void syncFloatingOverlay(boolean show) {
        try {
            boolean canDraw = Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(this);
            Intent overlayIntent = new Intent(this, FloatingOverlayService.class);
            if (show && canDraw) {
                overlayIntent.setAction(FloatingOverlayService.ACTION_SHOW_OR_UPDATE);
                overlayIntent.putExtra(FloatingOverlayService.EXTRA_TITLE, currentTitle);
                overlayIntent.putExtra(FloatingOverlayService.EXTRA_ARTIST, currentArtist);
                overlayIntent.putExtra(FloatingOverlayService.EXTRA_IS_PLAYING, currentIsPlaying);
                startService(overlayIntent);
            } else {
                overlayIntent.setAction(FloatingOverlayService.ACTION_HIDE);
                startService(overlayIntent);
            }
        } catch (Exception ignored) {
            // ignore overlay start failures
        }
    }

    private Bitmap createDefaultArtworkBitmap() {
        int size = 512;
        Bitmap bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(bmp);

        Paint bgPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        bgPaint.setShader(new LinearGradient(
            0f, 0f, size, size,
            new int[] { Color.parseColor("#1e1b2e"), Color.parseColor("#0f172a"), Color.parseColor("#09090b") },
            new float[] { 0f, 0.55f, 1f },
            Shader.TileMode.CLAMP
        ));
        canvas.drawRect(0f, 0f, size, size, bgPaint);

        Paint glowPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        glowPaint.setColor(Color.argb(44, 249, 115, 22));
        canvas.drawCircle(size * 0.5f, size * 0.5f, size * 0.32f, glowPaint);

        Drawable noteDrawable = ContextCompat.getDrawable(this, R.drawable.ic_stat_music);
        if (noteDrawable != null) {
            int pad = Math.round(size * 0.28f);
            noteDrawable.setBounds(pad, pad, size - pad, size - pad);
            noteDrawable.setTint(Color.parseColor("#FDE68A"));
            noteDrawable.draw(canvas);
        }
        return bmp;
    }

    private Bitmap getDefaultArtworkBitmap() {
        if (defaultArtworkBitmap == null || defaultArtworkBitmap.isRecycled()) {
            defaultArtworkBitmap = createDefaultArtworkBitmap();
        }
        return defaultArtworkBitmap;
    }

    private Bitmap resolveArtworkBitmap(@Nullable String artData) {
        if (artData != null && !artData.isEmpty()) {
            String sig = artData.length() + ":" + artData.hashCode();
            if (sig.equals(lastArtworkSignature) && lastArtworkBitmap != null && !lastArtworkBitmap.isRecycled()) {
                return lastArtworkBitmap;
            }
            try {
                String clean = artData;
                int comma = clean.indexOf(',');
                if (comma >= 0) {
                    clean = clean.substring(comma + 1);
                }
                byte[] decoded = Base64.decode(clean, Base64.DEFAULT);
                Bitmap bmp = BitmapFactory.decodeByteArray(decoded, 0, decoded.length);
                if (bmp != null) {
                    lastArtworkSignature = sig;
                    lastArtworkBitmap = bmp;
                    return bmp;
                }
            } catch (Exception ignored) {
                // Fall back to crisp generated cover below
            }
        }
        lastArtworkSignature = "";
        lastArtworkBitmap = null;
        return getDefaultArtworkBitmap();
    }

    private void updateSessionMetadata(
        String title,
        String artist,
        String album,
        long durationMs,
        Bitmap artBitmap
    ) {
        MediaMetadataCompat.Builder metaBuilder = new MediaMetadataCompat.Builder()
            .putString(MediaMetadataCompat.METADATA_KEY_TITLE, title)
            .putString(MediaMetadataCompat.METADATA_KEY_DISPLAY_TITLE, title)
            .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, artist)
            .putString(MediaMetadataCompat.METADATA_KEY_DISPLAY_SUBTITLE, artist)
            .putString(MediaMetadataCompat.METADATA_KEY_ALBUM, album)
            .putLong(MediaMetadataCompat.METADATA_KEY_DURATION, Math.max(0L, durationMs));

        if (!cached4kHardwareDecoders.isEmpty() && preferHardwareDecoder) {
            metaBuilder.putString(
                MediaMetadataCompat.METADATA_KEY_DISPLAY_DESCRIPTION,
                "HW Decoder: " + cached4kHardwareDecoders.get(0)
            );
        }

        if (artBitmap != null && !artBitmap.isRecycled()) {
            metaBuilder.putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, artBitmap);
            metaBuilder.putBitmap(MediaMetadataCompat.METADATA_KEY_ART, artBitmap);
            metaBuilder.putBitmap(MediaMetadataCompat.METADATA_KEY_DISPLAY_ICON, artBitmap);
        }
        mediaSession.setMetadata(metaBuilder.build());
    }

    private void updatePlaybackStateOnly(boolean isPlaying, long positionMs, float playbackSpeed) {
        long actions =
            PlaybackStateCompat.ACTION_PREPARE |
            PlaybackStateCompat.ACTION_PLAY |
            PlaybackStateCompat.ACTION_PAUSE |
            PlaybackStateCompat.ACTION_PLAY_PAUSE |
            PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS |
            PlaybackStateCompat.ACTION_SKIP_TO_NEXT |
            PlaybackStateCompat.ACTION_SEEK_TO |
            PlaybackStateCompat.ACTION_SET_PLAYBACK_SPEED |
            PlaybackStateCompat.ACTION_STOP;

        int state = isPlaying ? PlaybackStateCompat.STATE_PLAYING : PlaybackStateCompat.STATE_PAUSED;
        float effectiveSpeed = isPlaying ? (playbackSpeed > 0f ? playbackSpeed : 1.0f) : 0.0f;

        Bundle stateExtras = new Bundle();
        stateExtras.putBoolean("symphony.prefer_hw_decoder", preferHardwareDecoder);
        stateExtras.putString("symphony.decoder_mode", currentDecoderMode);
        stateExtras.putBoolean("symphony.is_4k", currentIs4k);

        PlaybackStateCompat.Builder stateBuilder = new PlaybackStateCompat.Builder()
            .setActions(actions)
            .setExtras(stateExtras)
            .setState(state, Math.max(0L, positionMs), effectiveSpeed, SystemClock.elapsedRealtime())
            .addCustomAction(
                new PlaybackStateCompat.CustomAction.Builder(
                    CUSTOM_ACTION_FAVORITE,
                    currentIsFavorite ? "Unfavorite" : "Favorite",
                    currentIsFavorite ? R.drawable.ic_media_favorite : R.drawable.ic_media_favorite_border
                ).build()
            )
            .addCustomAction(
                new PlaybackStateCompat.CustomAction.Builder(
                    CUSTOM_ACTION_CLOSE,
                    "Close",
                    R.drawable.ic_media_close
                ).build()
            );

        mediaSession.setPlaybackState(stateBuilder.build());
    }

    private void updateSessionAndNotification(
        String title,
        String artist,
        String album,
        boolean isPlaying,
        boolean isFavorite,
        long durationMs,
        long positionMs,
        float playbackSpeed,
        Bitmap artBitmap
    ) {
        currentIsFavorite = isFavorite;
        updateSessionMetadata(title, artist, album, durationMs, artBitmap);
        updatePlaybackStateOnly(isPlaying, positionMs, playbackSpeed);

        Intent launchIntent = new Intent(this, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(
            this,
            0,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        PendingIntent favIntent = serviceActionIntent(ACTION_FAVORITE, 10);
        PendingIntent prevIntent = serviceActionIntent(ACTION_PREV, 11);
        PendingIntent toggleIntent = serviceActionIntent(isPlaying ? ACTION_PAUSE : ACTION_PLAY, 12);
        PendingIntent nextIntent = serviceActionIntent(ACTION_NEXT, 13);
        PendingIntent closeIntent = serviceActionIntent(ACTION_STOP, 14);

        Notification notification = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle(title)
            .setContentText(artist)
            .setSubText(album)
            .setSmallIcon(R.drawable.ic_stat_music)
            .setLargeIcon(artBitmap)
            .setContentIntent(contentIntent)
            .setDeleteIntent(closeIntent)
            .setOngoing(isPlaying)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .addAction(
                isFavorite ? R.drawable.ic_media_favorite : R.drawable.ic_media_favorite_border,
                isFavorite ? "Unfavorite" : "Favorite",
                favIntent
            )
            .addAction(R.drawable.ic_media_prev, "Previous", prevIntent)
            .addAction(
                isPlaying ? R.drawable.ic_media_pause : R.drawable.ic_media_play,
                isPlaying ? "Pause" : "Play",
                toggleIntent
            )
            .addAction(R.drawable.ic_media_next, "Next", nextIntent)
            .addAction(R.drawable.ic_media_close, "Close", closeIntent)
            .setStyle(
                new MediaStyle()
                    .setMediaSession(mediaSession.getSessionToken())
                    .setShowActionsInCompactView(1, 2, 3)
            )
            .build();

        ServiceCompat.startForeground(
            this,
            NOTIFICATION_ID,
            notification,
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                ? ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK
                : 0
        );
        hasActiveForeground = true;
    }

    private PendingIntent serviceActionIntent(String action, int requestCode) {
        Intent i = new Intent(this, MediaPlaybackService.class);
        i.setAction(action);
        return PendingIntent.getService(
            this,
            requestCode,
            i,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private void stopForegroundCompat() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE);
        } else {
            stopForeground(true);
        }
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Symphony No. 9 Playback",
                NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Lock screen artwork and media playback controls");
            channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }
    }

    @Override
    public void onDestroy() {
        hasActiveForeground = false;
        updateWakeLock(false);
        if (mediaSession != null) {
            mediaSession.setActive(false);
            mediaSession.release();
        }
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
