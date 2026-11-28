package com.symphonyno9.player;

import android.annotation.SuppressLint;
import android.app.Service;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.IBinder;
import android.provider.Settings;
import android.text.TextUtils;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.TextView;
import androidx.annotation.Nullable;

public class FloatingOverlayService extends Service {
    public static final String ACTION_SHOW_OR_UPDATE = "com.symphonyno9.player.OVERLAY_UPDATE";
    public static final String ACTION_HIDE = "com.symphonyno9.player.OVERLAY_HIDE";

    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_ARTIST = "artist";
    public static final String EXTRA_IS_PLAYING = "isPlaying";

    private WindowManager windowManager;
    private View overlayView;
    private WindowManager.LayoutParams layoutParams;

    private TextView titleView;
    private TextView artistView;
    private ImageButton playPauseBtn;

    private boolean isPlayingState = false;

    private int dp(int value) {
        return Math.round(
            TypedValue.applyDimension(
                TypedValue.COMPLEX_UNIT_DIP,
                value,
                getResources().getDisplayMetrics()
            )
        );
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null || ACTION_HIDE.equals(intent.getAction())) {
            removeOverlayView();
            stopSelf();
            return START_NOT_STICKY;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(this)) {
            removeOverlayView();
            stopSelf();
            return START_NOT_STICKY;
        }

        String title = intent.getStringExtra(EXTRA_TITLE);
        String artist = intent.getStringExtra(EXTRA_ARTIST);
        isPlayingState = intent.getBooleanExtra(EXTRA_IS_PLAYING, false);

        ensureOverlayView();
        if (titleView != null) {
            titleView.setText((title != null && !title.isEmpty()) ? title : "Symphony No. 9");
        }
        if (artistView != null) {
            artistView.setText((artist != null && !artist.isEmpty()) ? artist : "<unknown>");
        }
        if (playPauseBtn != null) {
            playPauseBtn.setImageResource(
                isPlayingState ? R.drawable.ic_media_pause : R.drawable.ic_media_play
            );
        }

        return START_STICKY;
    }

    @SuppressLint("ClickableViewAccessibility")
    private void ensureOverlayView() {
        if (overlayView != null) return;
        windowManager = (WindowManager) getSystemService(WINDOW_SERVICE);
        if (windowManager == null) return;

        int type = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
            : WindowManager.LayoutParams.TYPE_PHONE;

        layoutParams = new WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            type,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
            PixelFormat.TRANSLUCENT
        );
        layoutParams.gravity = Gravity.TOP | Gravity.START;
        layoutParams.x = dp(16);
        layoutParams.y = dp(120);

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.HORIZONTAL);
        root.setGravity(Gravity.CENTER_VERTICAL);
        root.setPadding(dp(12), dp(8), dp(8), dp(8));

        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.parseColor("#E6141418"));
        bg.setCornerRadius(dp(18));
        bg.setStroke(dp(1), Color.parseColor("#4DFFFFFF"));
        root.setBackground(bg);

        LinearLayout textCol = new LinearLayout(this);
        textCol.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams textColLp = new LinearLayout.LayoutParams(dp(146), WindowManager.LayoutParams.WRAP_CONTENT);
        textColLp.setMarginEnd(dp(6));
        textCol.setLayoutParams(textColLp);

        titleView = new TextView(this);
        titleView.setTextColor(Color.WHITE);
        titleView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f);
        titleView.setMaxLines(1);
        titleView.setEllipsize(TextUtils.TruncateAt.END);
        titleView.setText("Symphony No. 9");

        artistView = new TextView(this);
        artistView.setTextColor(Color.parseColor("#B4B4BE"));
        artistView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f);
        artistView.setMaxLines(1);
        artistView.setEllipsize(TextUtils.TruncateAt.END);
        artistView.setText("<unknown>");

        textCol.addView(titleView);
        textCol.addView(artistView);

        ImageButton prevBtn = makeIconButton(R.drawable.ic_media_prev, "Previous");
        prevBtn.setOnClickListener(v -> sendMediaServiceAction(MediaPlaybackService.ACTION_PREV));

        playPauseBtn = makeIconButton(R.drawable.ic_media_play, "Play or Pause");
        playPauseBtn.setOnClickListener(v ->
            sendMediaServiceAction(
                isPlayingState ? MediaPlaybackService.ACTION_PAUSE : MediaPlaybackService.ACTION_PLAY
            )
        );

        ImageButton nextBtn = makeIconButton(R.drawable.ic_media_next, "Next");
        nextBtn.setOnClickListener(v -> sendMediaServiceAction(MediaPlaybackService.ACTION_NEXT));

        ImageButton closeBtn = makeIconButton(R.drawable.ic_media_close, "Close overlay");
        closeBtn.setOnClickListener(v -> {
            removeOverlayView();
            stopSelf();
        });

        root.addView(textCol);
        root.addView(prevBtn);
        root.addView(playPauseBtn);
        root.addView(nextBtn);
        root.addView(closeBtn);

        root.setOnTouchListener(new View.OnTouchListener() {
            private int initialX;
            private int initialY;
            private float initialTouchX;
            private float initialTouchY;
            private boolean moved;

            @Override
            public boolean onTouch(View v, MotionEvent event) {
                switch (event.getAction()) {
                    case MotionEvent.ACTION_DOWN:
                        initialX = layoutParams.x;
                        initialY = layoutParams.y;
                        initialTouchX = event.getRawX();
                        initialTouchY = event.getRawY();
                        moved = false;
                        return true;
                    case MotionEvent.ACTION_MOVE:
                        int dx = Math.round(event.getRawX() - initialTouchX);
                        int dy = Math.round(event.getRawY() - initialTouchY);
                        if (Math.abs(dx) > 6 || Math.abs(dy) > 6) {
                            moved = true;
                        }
                        layoutParams.x = initialX + dx;
                        layoutParams.y = initialY + dy;
                        if (overlayView != null && windowManager != null) {
                            windowManager.updateViewLayout(overlayView, layoutParams);
                        }
                        return true;
                    case MotionEvent.ACTION_UP:
                        if (!moved) {
                            Intent launchIntent = new Intent(FloatingOverlayService.this, MainActivity.class);
                            launchIntent.setFlags(
                                Intent.FLAG_ACTIVITY_NEW_TASK |
                                Intent.FLAG_ACTIVITY_SINGLE_TOP |
                                Intent.FLAG_ACTIVITY_CLEAR_TOP
                            );
                            startActivity(launchIntent);
                        }
                        return true;
                }
                return false;
            }
        });

        overlayView = root;
        try {
            windowManager.addView(overlayView, layoutParams);
        } catch (Exception ignored) {
            overlayView = null;
        }
    }

    private ImageButton makeIconButton(int iconRes, String contentDesc) {
        ImageButton btn = new ImageButton(this);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(34), dp(34));
        btn.setLayoutParams(lp);
        btn.setBackgroundColor(Color.TRANSPARENT);
        btn.setImageResource(iconRes);
        btn.setColorFilter(Color.WHITE);
        btn.setContentDescription(contentDesc);
        return btn;
    }

    private void sendMediaServiceAction(String action) {
        Intent i = new Intent(this, MediaPlaybackService.class);
        i.setAction(action);
        try {
            startService(i);
        } catch (Exception ignored) {
            // ignore
        }
    }

    private void removeOverlayView() {
        if (overlayView != null && windowManager != null) {
            try {
                windowManager.removeView(overlayView);
            } catch (Exception ignored) {
                // ignore
            }
        }
        overlayView = null;
    }

    @Override
    public void onDestroy() {
        removeOverlayView();
        super.onDestroy();
    }

    @Nullable
    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
