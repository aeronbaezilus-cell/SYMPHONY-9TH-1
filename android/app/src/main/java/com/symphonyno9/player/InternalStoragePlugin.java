package com.symphonyno9.player;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.Settings;
import android.webkit.MimeTypeMap;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

@CapacitorPlugin(name = "InternalStorage")
public class InternalStoragePlugin extends Plugin {
    private static final int STORAGE_REQ_CODE = 9211;
    private static final Set<String> SUPPORTED_EXTS = new HashSet<>();

    static {
        String[] exts = new String[] {
            "mp3", "flac", "m4a", "m4b", "aax", "aac", "wav", "ogg", "oga", "opus", "weba", "wma", "mpga", "alac",
            "pdf",
            "jpg", "jpeg", "png", "gif", "webp", "avif", "bmp", "svg",
            "mp4", "webm", "mkv", "mov", "m4v", "avi",
            "srt", "vtt", "ass", "ssa"
        };
        Collections.addAll(SUPPORTED_EXTS, exts);
    }

    private boolean hasMediaReadPermissions() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R && Environment.isExternalStorageManager()) {
            return true;
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            boolean audio = ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_MEDIA_AUDIO) == PackageManager.PERMISSION_GRANTED;
            boolean video = ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_MEDIA_VIDEO) == PackageManager.PERMISSION_GRANTED;
            boolean images = ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_MEDIA_IMAGES) == PackageManager.PERMISSION_GRANTED;
            return audio || video || images;
        }
        return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean hasAllFilesAccess() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            return Environment.isExternalStorageManager();
        }
        return ContextCompat.checkSelfPermission(getContext(), Manifest.permission.READ_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED;
    }

    @PluginMethod
    public void checkPermissions(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", hasMediaReadPermissions());
        ret.put("allFilesGranted", hasAllFilesAccess());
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
        call.resolve(ret);
    }

    @PluginMethod
    public void scanInternalStorage(PluginCall call) {
        getBridge().execute(() -> {
            File root = Environment.getExternalStorageDirectory();
            JSArray filesArr = new JSArray();
            Set<String> folderSet = new HashSet<>();
            if (root != null && root.exists() && root.isDirectory()) {
                String rootPath = root.getAbsolutePath();
                walkDir(root, rootPath, filesArr, folderSet, 0);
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

    private void walkDir(File dir, String rootPath, JSArray filesArr, Set<String> folderSet, int depth) {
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
                walkDir(f, rootPath, filesArr, folderSet, depth + 1);
            } else if (f.isFile()) {
                String ext = getExtension(name);
                if (!SUPPORTED_EXTS.contains(ext)) continue;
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
}
