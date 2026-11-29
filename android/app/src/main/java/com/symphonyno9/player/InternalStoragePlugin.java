package com.symphonyno9.player;

import android.Manifest;
import android.app.Activity;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaCodecInfo;
import android.media.MediaCodecList;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.MimeTypeMap;
import android.webkit.WebView;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

@CapacitorPlugin(name = "InternalStorage")
public class InternalStoragePlugin extends Plugin {
    private static final int STORAGE_REQ_CODE = 9211;
    private static final Set<String> SUPPORTED_NON_VIDEO_EXTS = new HashSet<>();
    private static final Set<String> VIDEO_EXTS = new HashSet<>();

    static {
        String[] exts = new String[] {
            "mp3", "flac", "m4a", "m4b", "aax", "aac", "wav", "ogg", "oga", "opus", "weba", "wma", "mpga", "alac",
            "pdf",
            "jpg", "jpeg", "png", "gif", "webp", "avif", "bmp", "svg",
            "srt", "vtt", "ass", "ssa"
        };
        Collections.addAll(SUPPORTED_NON_VIDEO_EXTS, exts);

        String[] vExts = new String[] { "mp4", "webm", "mkv", "mov", "m4v", "avi", "ts", "m2ts", "3gp", "flv" };
        Collections.addAll(VIDEO_EXTS, vExts);
    }

    private static class VideoScanMeta {
        int width;
        int height;
        double durationSec;
        String mimeType;
    }

    private boolean hasMediaReadPermissions() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && Environment.isExternalStorageManager()) {
            return true;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            boolean audio = ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_MEDIA_AUDIO) == PackageManager.PERMISSION_GRANTED;
            boolean images = ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_MEDIA_IMAGES) == PackageManager.PERMISSION_GRANTED;
            return audio || images;
        }
        return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean hasAllFilesAccess() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            return Environment.isExternalStorageManager();
        }
        return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean hasOverlayPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            return Settings.canDrawOverlays(getContext());
        }
        return true;
    }

    @PluginMethod
    public void checkPermissions(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", hasMediaReadPermissions());
        ret.put("allFilesGranted", hasAllFilesAccess());
        ret.put("overlayGranted", hasOverlayPermission());
        call.resolve(ret);
    }

    @PluginMethod
    public void requestOverlayPermission(PluginCall call) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(getContext()) && getActivity() != null) {
            try {
                Intent intent = new Intent(
                    Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                    Uri.parse("package:" + getContext().getPackageName())
                );
                getActivity().startActivity(intent);
            } catch (Exception e) {
                try {
                    Intent intent = new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION);
                    getActivity().startActivity(intent);
                } catch (Exception ignored) {
                }
            }
        }
        JSObject ret = new JSObject();
        ret.put("overlayGranted", hasOverlayPermission());
        call.resolve(ret);
    }

    @PluginMethod
    public void requestAllStoragePermissions(PluginCall call) {
        boolean openSettings = call.getBoolean("openAllFilesSettings", true);

        List<String> needed = new ArrayList<>();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_MEDIA_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.READ_MEDIA_AUDIO);
            }
            if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_MEDIA_VIDEO) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.READ_MEDIA_VIDEO);
            }
            if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_MEDIA_IMAGES) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.READ_MEDIA_IMAGES);
            }
        } else {
            if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.READ_EXTERNAL_STORAGE);
            }
            if (ContextCompat.checkSelfPermission(getContext(), Manifest.permission.WRITE_EXTERNAL_STORAGE) != PackageManager.PERMISSION_GRANTED) {
                needed.add(Manifest.permission.WRITE_EXTERNAL_STORAGE);
            }
        }

        if (!needed.isEmpty() && getActivity() != null) {
            ActivityCompat.requestPermissions(getActivity(), needed.toArray(new String[0]), STORAGE_REQ_CODE);
        }

        if (openSettings && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && !Environment.isExternalStorageManager() && getActivity() != null) {
            try {
                Intent intent = new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION);
                intent.setData(Uri.parse("package:" + getContext().getPackageName()));
                getActivity().startActivity(intent);
            } catch (Exception e) {
                try {
                    Intent intent = new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION);
                    getActivity().startActivity(intent);
                } catch (Exception ignored) {
                }
            }
        }

        JSObject ret = new JSObject();
        ret.put("granted", hasMediaReadPermissions());
        ret.put("allFilesGranted", hasAllFilesAccess());
        ret.put("overlayGranted", hasOverlayPermission());
        call.resolve(ret);
    }

    @PluginMethod
    public void scanInternalStorage(PluginCall call) {
        final boolean includeVideos = Boolean.TRUE.equals(call.getBoolean("includeVideos", false));
        getBridge().execute(() -> {
            File root = Environment.getExternalStorageDirectory();
            JSArray filesArr = new JSArray();
            Set<String> folderSet = new HashSet<>();
            Map<String, VideoScanMeta> videoMetaMap = includeVideos ? queryMediaStoreVideos() : Collections.emptyMap();
            if (root != null && root.exists() && root.isDirectory()) {
                String rootPath = root.getAbsolutePath();
                walkDir(root, rootPath, filesArr, folderSet, 0, includeVideos, videoMetaMap);
            }
            List<String> sortedFolders = new ArrayList<>(folderSet);
            Collections.sort(sortedFolders, String::compareToIgnoreCase);
            JSArray foldersArr = new JSArray();
            for (String f : sortedFolders) {
                foldersArr.put(f);
            }
            JSObject ret = new JSObject();
            ret.put("files", filesArr);
            ret.put("folders", foldersArr);
            ret.put("rootName", "Internal Storage");
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void requestHardwareAcceleration(PluginCall call) {
        final boolean keepScreenOn = Boolean.TRUE.equals(call.getBoolean("keepScreenOn", false));
        final boolean preferHighRes = Boolean.TRUE.equals(call.getBoolean("preferHighRes", true));

        getBridge().execute(() -> {
            final JSObject ret = new JSObject();
            final Activity activity = getActivity();
            final WebView webView = getBridge() != null ? getBridge().getWebView() : null;

            final boolean[] windowHw = new boolean[] { false };
            final boolean[] webViewHw = new boolean[] { false };
            final boolean[] layerHw = new boolean[] { false };
            final boolean[] keepScreenApplied = new boolean[] { false };

            if (activity != null) {
                CountDownLatch latch = new CountDownLatch(1);
                activity.runOnUiThread(() -> {
                    try {
                        Window window = activity.getWindow();
                        if (window != null) {
                            if (preferHighRes) {
                                window.setFlags(
                                    WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED,
                                    WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED
                                );
                            }
                            if (keepScreenOn) {
                                window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                            } else {
                                window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                            }
                            windowHw[0] = (window.getAttributes().flags & WindowManager.LayoutParams.FLAG_HARDWARE_ACCELERATED) != 0;
                        }
                        if (webView != null) {
                            if (preferHighRes && webView.getLayerType() != View.LAYER_TYPE_HARDWARE) {
                                webView.setLayerType(View.LAYER_TYPE_HARDWARE, null);
                            }
                            webView.setKeepScreenOn(keepScreenOn);
                            webViewHw[0] = webView.isHardwareAccelerated();
                            layerHw[0] = webView.getLayerType() == View.LAYER_TYPE_HARDWARE;
                            keepScreenApplied[0] = webView.getKeepScreenOn();
                        }
                    } catch (Exception ignored) {
                        // Keep safe defaults
                    } finally {
                        latch.countDown();
                    }
                });
                try {
                    latch.await(1500, TimeUnit.MILLISECONDS);
                } catch (InterruptedException ignored) {
                    Thread.currentThread().interrupt();
                }
            }

            List<String> decoders4k = probe4kHardwareDecoders();
            JSArray decodersArr = new JSArray();
            for (String d : decoders4k) {
                decodersArr.put(d);
            }

            ret.put("requested", true);
            ret.put("windowHardwareAccelerated", windowHw[0]);
            ret.put("webViewHardwareAccelerated", webViewHw[0]);
            ret.put("layerTypeHardware", layerHw[0]);
            ret.put("keepScreenOnApplied", keepScreenApplied[0]);
            ret.put("supports4kHardwareDecoding", !decoders4k.isEmpty());
            ret.put("decoders4K", decodersArr);
            ret.put("preferredDecoder", decoders4k.isEmpty() ? "" : decoders4k.get(0));
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void getAudioMetadata(PluginCall call) {
        final String abs = call.getString("absolutePath");
        if (abs == null || abs.isEmpty()) {
            call.resolve(new JSObject());
            return;
        }
        getBridge().execute(() -> {
            JSObject ret = new JSObject();
            MediaMetadataRetriever retriever = new MediaMetadataRetriever();
            try {
                retriever.setDataSource(abs);
                String title = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE);
                String artist = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST);
                if (artist == null || artist.trim().isEmpty()) {
                    artist = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUMARTIST);
                }
                String album = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUM);
                String genre = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_GENRE);
                String yearStr = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_YEAR);
                String durStr = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);

                if (title != null && !title.trim().isEmpty()) ret.put("title", title.trim());
                if (artist != null && !artist.trim().isEmpty()) ret.put("artist", artist.trim());
                if (album != null && !album.trim().isEmpty()) ret.put("album", album.trim());
                if (genre != null && !genre.trim().isEmpty()) ret.put("genre", genre.trim());
                if (yearStr != null && !yearStr.trim().isEmpty()) {
                    try {
                        String digits = yearStr.replaceAll("[^0-9]", "");
                        if (digits.length() >= 4) {
                            int y = Integer.parseInt(digits.substring(0, 4));
                            if (y >= 1900 && y <= 2099) ret.put("year", y);
                        }
                    } catch (Exception ignored) {
                    }
                }
                if (durStr != null && !durStr.trim().isEmpty()) {
                    try {
                        long ms = Long.parseLong(durStr.trim());
                        if (ms > 0L) ret.put("durationSec", ms / 1000.0);
                    } catch (Exception ignored) {
                    }
                }
                byte[] embedded = retriever.getEmbeddedPicture();
                if (embedded != null && embedded.length > 0 && embedded.length <= 16 * 1024 * 1024) {
                    String artMime = detectImageMime(embedded);
                    String b64 = Base64.encodeToString(embedded, Base64.NO_WRAP);
                    ret.put("artworkDataUrl", "data:" + artMime + ";base64," + b64);
                }
            } catch (Exception ignored) {
                // Fallback to JS parsing if needed
            } finally {
                try {
                    retriever.release();
                } catch (Exception ignored) {
                }
            }
            call.resolve(ret);
        });
    }

    @PluginMethod
    public void getVideoMetadata(PluginCall call) {
        final String abs = call.getString("absolutePath");
        final boolean skipThumbnail = Boolean.TRUE.equals(call.getBoolean("skipThumbnail", false));
        if (abs == null || abs.isEmpty()) {
            call.resolve(new JSObject());
            return;
        }
        getBridge().execute(() -> {
            JSObject ret = new JSObject();
            MediaMetadataRetriever retriever = new MediaMetadataRetriever();
            try {
                retriever.setDataSource(abs);
                String durStr = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION);
                String wStr = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_WIDTH);
                String hStr = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_HEIGHT);
                String rotStr = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_VIDEO_ROTATION);
                String mimeStr = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_MIMETYPE);
                String bitrateStr = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_BITRATE);

                long durationMs = 0L;
                if (durStr != null && !durStr.trim().isEmpty()) {
                    try {
                        durationMs = Long.parseLong(durStr.trim());
                        if (durationMs > 0L) ret.put("durationSec", durationMs / 1000.0);
                    } catch (Exception ignored) {
                    }
                }

                int vw = 0;
                int vh = 0;
                int rot = 0;
                try {
                    if (wStr != null) vw = Integer.parseInt(wStr.trim());
                } catch (Exception ignored) {
                }
                try {
                    if (hStr != null) vh = Integer.parseInt(hStr.trim());
                } catch (Exception ignored) {
                }
                try {
                    if (rotStr != null) rot = Integer.parseInt(rotStr.trim());
                } catch (Exception ignored) {
                }
                if ((rot == 90 || rot == 270) && vw > 0 && vh > 0) {
                    int tmp = vw;
                    vw = vh;
                    vh = tmp;
                }
                if (vw > 0) ret.put("videoWidth", vw);
                if (vh > 0) ret.put("videoHeight", vh);
                if (vw > 0 && vh > 0) {
                    ret.put("is4k", Math.max(vw, vh) >= 3800 || Math.min(vw, vh) >= 2100);
                }
                if (mimeStr != null && !mimeStr.trim().isEmpty()) {
                    ret.put("mimeType", mimeStr.trim());
                }
                if (bitrateStr != null && !bitrateStr.trim().isEmpty()) {
                    try {
                        long bps = Long.parseLong(bitrateStr.trim());
                        if (bps > 0L) ret.put("bitrateBps", bps);
                    } catch (Exception ignored) {
                    }
                }

                if (!skipThumbnail) {
                    long frameUs = durationMs > 1200L ? Math.min(1_500_000L, durationMs * 250L) : 0L;
                    Bitmap frame = null;
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
                        try {
                            frame = retriever.getScaledFrameAtTime(
                                frameUs,
                                MediaMetadataRetriever.OPTION_CLOSEST_SYNC,
                                1080,
                                1080
                            );
                        } catch (Exception ignored) {
                        }
                    }
                    if (frame == null) {
                        frame = retriever.getFrameAtTime(frameUs, MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
                    }
                    if (frame == null && frameUs > 0L) {
                        frame = retriever.getFrameAtTime(0L, MediaMetadataRetriever.OPTION_CLOSEST_SYNC);
                    }
                    if (frame != null) {
                        int maxDim = 1080;
                        int fw = frame.getWidth();
                        int fh = frame.getHeight();
                        Bitmap scaled = frame;
                        if (fw > maxDim || fh > maxDim) {
                            float ratio = Math.min((float) maxDim / fw, (float) maxDim / fh);
                            int nw = Math.max(1, Math.round(fw * ratio));
                            int nh = Math.max(1, Math.round(fh * ratio));
                            scaled = Bitmap.createScaledBitmap(frame, nw, nh, true);
                        }
                        ByteArrayOutputStream baos = new ByteArrayOutputStream();
                        scaled.compress(Bitmap.CompressFormat.JPEG, 90, baos);
                        String b64 = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
                        ret.put("artworkDataUrl", "data:image/jpeg;base64," + b64);
                        if (scaled != frame) scaled.recycle();
                        frame.recycle();
                    }
                }
            } catch (Exception ignored) {
                // Fallback to JS video element extraction if needed
            } finally {
                try {
                    retriever.release();
                } catch (Exception ignored) {
                }
            }
            call.resolve(ret);
        });
    }

    private void walkDir(
        File dir,
        String rootPath,
        JSArray filesArr,
        Set<String> folderSet,
        int depth,
        boolean includeVideos,
        Map<String, VideoScanMeta> videoMetaMap
    ) {
        if (depth > 14) return;
        File[] children = dir.listFiles();
        if (children == null) return;
        java.util.Arrays.sort(children, (a, b) -> {
            boolean aDir = a.isDirectory();
            boolean bDir = b.isDirectory();
            if (aDir != bDir) return aDir ? 1 : -1;
            return a.getName().compareToIgnoreCase(b.getName());
        });
        for (File f : children) {
            String name = f.getName();
            if (name.startsWith(".")) continue;
            if (f.isDirectory()) {
                if (depth == 0 && ("Android".equals(name) || "LOST.DIR".equals(name))) {
                    continue;
                }
                String relFolder = getRelativePath(f.getAbsolutePath(), rootPath);
                if (!relFolder.isEmpty()) {
                    folderSet.add(relFolder);
                }
                walkDir(f, rootPath, filesArr, folderSet, depth + 1, includeVideos, videoMetaMap);
            } else if (f.isFile()) {
                String ext = getExtension(name);
                boolean isVideo = VIDEO_EXTS.contains(ext);
                boolean supported = SUPPORTED_NON_VIDEO_EXTS.contains(ext) || (includeVideos && isVideo);
                if (!supported) continue;
                String abs = f.getAbsolutePath();
                String rel = getRelativePath(abs, rootPath);
                String folderPath = "";
                int slash = rel.lastIndexOf('/');
                if (slash > 0) {
                    folderPath = rel.substring(0, slash);
                }
                VideoScanMeta vMeta = isVideo ? videoMetaMap.get(abs) : null;
                String mime = resolveMimeType(ext, isVideo, vMeta != null ? vMeta.mimeType : null);
                JSObject obj = new JSObject();
                obj.put("name", name);
                obj.put("relativePath", rel);
                obj.put("folderPath", folderPath);
                obj.put("absolutePath", abs);
                obj.put("size", f.length());
                obj.put("lastModified", f.lastModified());
                obj.put("mimeType", mime);
                if (vMeta != null) {
                    if (vMeta.width > 0) obj.put("videoWidth", vMeta.width);
                    if (vMeta.height > 0) obj.put("videoHeight", vMeta.height);
                    if (vMeta.durationSec > 0) obj.put("durationSec", vMeta.durationSec);
                    if (vMeta.width > 0 && vMeta.height > 0) {
                        obj.put("is4k", Math.max(vMeta.width, vMeta.height) >= 3800 || Math.min(vMeta.width, vMeta.height) >= 2100);
                    }
                }
                filesArr.put(obj);
            }
        }
    }

    private Map<String, VideoScanMeta> queryMediaStoreVideos() {
        Map<String, VideoScanMeta> map = new HashMap<>();
        try {
            ContentResolver resolver = getContext().getContentResolver();
            String[] projection = new String[] {
                MediaStore.Video.Media.DATA,
                MediaStore.Video.Media.WIDTH,
                MediaStore.Video.Media.HEIGHT,
                MediaStore.Video.Media.DURATION,
                MediaStore.Video.Media.MIME_TYPE
            };
            try (Cursor cursor = resolver.query(
                MediaStore.Video.Media.EXTERNAL_CONTENT_URI,
                projection,
                null,
                null,
                null
            )) {
                if (cursor != null) {
                    int dataIdx = cursor.getColumnIndex(MediaStore.Video.Media.DATA);
                    int wIdx = cursor.getColumnIndex(MediaStore.Video.Media.WIDTH);
                    int hIdx = cursor.getColumnIndex(MediaStore.Video.Media.HEIGHT);
                    int durIdx = cursor.getColumnIndex(MediaStore.Video.Media.DURATION);
                    int mimeIdx = cursor.getColumnIndex(MediaStore.Video.Media.MIME_TYPE);
                    while (cursor.moveToNext()) {
                        String path = dataIdx >= 0 ? cursor.getString(dataIdx) : null;
                        if (path == null || path.isEmpty()) continue;
                        VideoScanMeta meta = new VideoScanMeta();
                        meta.width = wIdx >= 0 ? cursor.getInt(wIdx) : 0;
                        meta.height = hIdx >= 0 ? cursor.getInt(hIdx) : 0;
                        long durMs = durIdx >= 0 ? cursor.getLong(durIdx) : 0L;
                        meta.durationSec = durMs > 0L ? (durMs / 1000.0) : 0.0;
                        meta.mimeType = mimeIdx >= 0 ? cursor.getString(mimeIdx) : "";
                        map.put(path, meta);
                    }
                }
            }
        } catch (Exception ignored) {
            // MediaStore query is optional enrichment
        }
        return map;
    }

    private String resolveMimeType(String ext, boolean isVideo, String storeMime) {
        if (storeMime != null && !storeMime.trim().isEmpty()) {
            return storeMime.trim();
        }
        String mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
        if (mime != null && !mime.isEmpty()) {
            return mime;
        }
        if (isVideo) {
            switch (ext) {
                case "mkv":
                    return "video/x-matroska";
                case "mov":
                    return "video/quicktime";
                case "m4v":
                    return "video/x-m4v";
                case "avi":
                    return "video/x-msvideo";
                case "ts":
                case "m2ts":
                    return "video/mp2t";
                case "3gp":
                    return "video/3gpp";
                case "flv":
                    return "video/x-flv";
                case "webm":
                    return "video/webm";
                case "mp4":
                default:
                    return "video/mp4";
            }
        }
        return "";
    }

    private List<String> probe4kHardwareDecoders() {
        Set<String> found = new LinkedHashSet<>();
        String[] targetMimes = new String[] {
            "video/hevc",
            "video/avc",
            "video/x-vnd.on2.vp9",
            "video/av01"
        };
        try {
            MediaCodecList codecList = new MediaCodecList(MediaCodecList.REGULAR_CODECS);
            for (MediaCodecInfo info : codecList.getCodecInfos()) {
                if (info.isEncoder()) continue;
                boolean isHw = false;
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
                            // Ignore codec query quirks
                        }
                    }
                }
            }
        } catch (Exception ignored) {
            // Return whatever decoders were detected
        }
        return new ArrayList<>(found);
    }

    private String getRelativePath(String absPath, String rootPath) {
        if (absPath.startsWith(rootPath)) {
            String sub = absPath.substring(rootPath.length());
            while (sub.startsWith("/")) sub = sub.substring(1);
            return sub;
        }
        return absPath;
    }

    private String getExtension(String name) {
        int idx = name.lastIndexOf('.');
        if (idx > 0 && idx + 1 < name.length()) {
            return name.substring(idx + 1).toLowerCase(Locale.US);
        }
        return "";
    }

    @PluginMethod
    public void deleteFileAtPath(PluginCall call) {
        String abs = call.getString("absolutePath");
        boolean ok = false;
        if (abs != null && !abs.isEmpty()) {
            File f = new File(abs);
            if (f.exists()) {
                ok = f.delete();
            }
        }
        JSObject ret = new JSObject();
        ret.put("deleted", ok);
        call.resolve(ret);
    }

    @PluginMethod
    public void renameFileAtPath(PluginCall call) {
        String abs = call.getString("absolutePath");
        String newName = call.getString("newName");
        boolean ok = false;
        String newPath = null;
        if (abs != null && newName != null && !newName.isEmpty()) {
            File src = new File(abs);
            if (src.exists() && src.getParentFile() != null) {
                File dst = new File(src.getParentFile(), newName);
                ok = src.renameTo(dst);
                if (ok) newPath = dst.getAbsolutePath();
            }
        }
        JSObject ret = new JSObject();
        ret.put("renamed", ok);
        if (newPath != null) ret.put("newPath", newPath);
        call.resolve(ret);
    }

    @PluginMethod
    public void createFolderAtPath(PluginCall call) {
        String parentRel = call.getString("parentRelativePath", "");
        String folderName = call.getString("folderName", "");
        boolean ok = false;
        File root = Environment.getExternalStorageDirectory();
        if (root != null && folderName != null && !folderName.isEmpty()) {
            File parent = (parentRel == null || parentRel.isEmpty()) ? root : new File(root, parentRel);
            File target = new File(parent, folderName);
            ok = target.exists() || target.mkdirs();
        }
        JSObject ret = new JSObject();
        ret.put("created", ok);
        call.resolve(ret);
    }

    @PluginMethod
    public void saveTextFileToDownloads(PluginCall call) {
        String rawName = call.getString("fileName", "symphony-no-9-backup.json");
        String content = call.getString("content", "");
        String mimeType = call.getString("mimeType", "application/json");
        String safeName = (rawName == null || rawName.trim().isEmpty())
            ? "symphony-no-9-backup.json"
            : rawName.replaceAll("[\\\\/:*?\"<>|]", "_").trim();
        byte[] bytes = (content == null ? "" : content).getBytes(StandardCharsets.UTF_8);

        boolean saved = false;
        String location = "";

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            try {
                ContentResolver resolver = getContext().getContentResolver();
                ContentValues values = new ContentValues();
                values.put(MediaStore.Downloads.DISPLAY_NAME, safeName);
                values.put(MediaStore.Downloads.MIME_TYPE, mimeType);
                values.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
                Uri uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
                if (uri != null) {
                    try (OutputStream out = resolver.openOutputStream(uri)) {
                        if (out != null) {
                            out.write(bytes);
                            out.flush();
                            saved = true;
                            location = "Downloads/" + safeName;
                        }
                    }
                }
            } catch (Exception ignored) {
                saved = false;
            }
        }

        if (!saved) {
            try {
                File dir = Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS);
                if (dir != null && (dir.exists() || dir.mkdirs())) {
                    File outFile = new File(dir, safeName);
                    try (FileOutputStream fos = new FileOutputStream(outFile)) {
                        fos.write(bytes);
                        fos.flush();
                    }
                    saved = true;
                    location = outFile.getAbsolutePath();
                }
            } catch (Exception ignored) {
                saved = false;
            }
        }

        JSObject ret = new JSObject();
        ret.put("saved", saved);
        ret.put("location", location);
        call.resolve(ret);
    }

    @PluginMethod
    public void openVideoExternal(PluginCall call) {
        String abs = call.getString("absolutePath");
        boolean opened = false;
        if (abs != null && !abs.isEmpty()) {
            try {
                File f = new File(abs);
                if (f.exists()) {
                    Uri uri = androidx.core.content.FileProvider.getUriForFile(
                        getContext(),
                        getContext().getPackageName() + ".fileprovider",
                        f
                    );
                    String ext = getExtension(f.getName());
                    String mime = resolveMimeType(ext, true, null);
                    if (mime == null || !mime.startsWith("video/")) {
                        mime = "video/*";
                    }
                    Intent intent = new Intent(Intent.ACTION_VIEW);
                    intent.setDataAndType(uri, mime);
                    intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                    getContext().startActivity(Intent.createChooser(intent, "Open video with"));
                    opened = true;
                }
            } catch (Exception ignored) {
                opened = false;
            }
        }
        JSObject ret = new JSObject();
        ret.put("opened", opened);
        call.resolve(ret);
    }

    private String detectImageMime(byte[] bytes) {
        if (bytes.length >= 3 && (bytes[0] & 0xFF) == 0xFF && (bytes[1] & 0xFF) == 0xD8 && (bytes[2] & 0xFF) == 0xFF) {
            return "image/jpeg";
        }
        if (bytes.length >= 4 && (bytes[0] & 0xFF) == 0x89 && bytes[1] == 0x50 && bytes[2] == 0x4E && bytes[3] == 0x47) {
            return "image/png";
        }
        if (bytes.length >= 4 && bytes[0] == 0x47 && bytes[1] == 0x49 && bytes[2] == 0x46 && bytes[3] == 0x38) {
            return "image/gif";
        }
        if (bytes.length >= 12 && bytes[0] == 0x52 && bytes[1] == 0x49 && bytes[2] == 0x46 && bytes[3] == 0x46
            && bytes[8] == 0x57 && bytes[9] == 0x45 && bytes[10] == 0x42 && bytes[11] == 0x50) {
            return "image/webp";
        }
        if (bytes.length >= 2 && bytes[0] == 0x42 && bytes[1] == 0x4D) {
            return "image/bmp";
        }
        return "image/jpeg";
    }
}
