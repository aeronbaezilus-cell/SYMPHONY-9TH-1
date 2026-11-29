package com.symphonyno9.player;

import android.Manifest;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaMetadataRetriever;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.provider.Settings;
import android.util.Base64;
import android.webkit.MimeTypeMap;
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
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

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

        String[] vExts = new String[] { "mp4", "webm", "mkv", "mov", "m4v", "avi" };
        Collections.addAll(VIDEO_EXTS, vExts);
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
            if (root != null && root.exists() && root.isDirectory()) {
                String rootPath = root.getAbsolutePath();
                walkDir(root, rootPath, filesArr, folderSet, 0, includeVideos);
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
                if (embedded != null && embedded.length > 0) {
                    Bitmap raw = BitmapFactory.decodeByteArray(embedded, 0, embedded.length);
                    if (raw != null) {
                        int maxDim = 384;
                        int w = raw.getWidth();
                        int h = raw.getHeight();
                        Bitmap scaled = raw;
                        if (w > maxDim || h > maxDim) {
                            float ratio = Math.min((float) maxDim / w, (float) maxDim / h);
                            int nw = Math.max(1, Math.round(w * ratio));
                            int nh = Math.max(1, Math.round(h * ratio));
                            scaled = Bitmap.createScaledBitmap(raw, nw, nh, true);
                        }
                        ByteArrayOutputStream baos = new ByteArrayOutputStream();
                        scaled.compress(Bitmap.CompressFormat.JPEG, 84, baos);
                        String b64 = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
                        ret.put("artworkDataUrl", "data:image/jpeg;base64," + b64);
                        if (scaled != raw) scaled.recycle();
                        raw.recycle();
                    }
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

                long frameUs = durationMs > 1200L ? Math.min(1_500_000L, durationMs * 250L) : 0L;
                Bitmap frame = null;
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
                    try {
                        frame = retriever.getScaledFrameAtTime(
                            frameUs,
                            MediaMetadataRetriever.OPTION_CLOSEST_SYNC,
                            384,
                            384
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
                    int maxDim = 384;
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
                    scaled.compress(Bitmap.CompressFormat.JPEG, 82, baos);
                    String b64 = Base64.encodeToString(baos.toByteArray(), Base64.NO_WRAP);
                    ret.put("artworkDataUrl", "data:image/jpeg;base64," + b64);
                    if (scaled != frame) scaled.recycle();
                    frame.recycle();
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

    private void walkDir(File dir, String rootPath, JSArray filesArr, Set<String> folderSet, int depth, boolean includeVideos) {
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
                walkDir(f, rootPath, filesArr, folderSet, depth + 1, includeVideos);
            } else if (f.isFile()) {
                String ext = getExtension(name);
                boolean supported = SUPPORTED_NON_VIDEO_EXTS.contains(ext) || (includeVideos && VIDEO_EXTS.contains(ext));
                if (!supported) continue;
                String abs = f.getAbsolutePath();
                String rel = getRelativePath(abs, rootPath);
                String folderPath = "";
                int slash = rel.lastIndexOf('/');
                if (slash > 0) {
                    folderPath = rel.substring(0, slash);
                }
                String mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext);
                if (mime == null) mime = "";
                JSObject obj = new JSObject();
                obj.put("name", name);
                obj.put("relativePath", rel);
                obj.put("folderPath", folderPath);
                obj.put("absolutePath", abs);
                obj.put("size", f.length());
                obj.put("lastModified", f.lastModified());
                obj.put("mimeType", mime);
                filesArr.put(obj);
            }
        }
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
}
