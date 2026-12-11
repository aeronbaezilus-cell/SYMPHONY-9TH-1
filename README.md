# Symphony No. 9 — Android / GitHub APK build

This repository wraps the supplied Symphony No. 9 HTML app in Capacitor for Android. The supplied artwork is used for the app launcher icon and in-app cover art.

## Build the APK on GitHub

1. Create a new GitHub repository.
2. Upload the **contents** of this ZIP (not the ZIP file itself).
3. Commit to `main` (or `master`).
4. Open **Actions** → **Build Symphony No. 9 APK**.
5. When the workflow finishes, open its run and download the artifact named **Symphony-No-9-debug-APK**.
6. Extract the artifact ZIP; install `app-debug.apk` on your Android device. For Play Store distribution, a signed release build is required.

You can also start a build manually from Actions → Build Symphony No. 9 APK → Run workflow.

## EAC3 / Dolby Digital Plus 5.1 changes

- The app's existing FFmpeg video remux path now treats E-AC-3 (`eac3` / `ec3`) and AC-3 as copy-compatible audio streams. When the video stream can be remuxed, the app avoids needlessly decoding and re-encoding the EAC3 soundtrack, which also avoids the old stereo AAC downmix on that fast path.
- FFmpeg's software H.264 fallback is configured to use the thread count exposed by its build (`-threads 0`).

**Important limitation:** This is an optimization, not a guarantee of hardware EAC3 decoding or 5.1 output. Android device support depends on the phone's codecs, WebView/MediaCodec implementation, the media container, and the connected audio route. If the video itself must be transcoded, the existing fallback audio path may still convert audio to stereo AAC. A fully native Media3/ExoPlayer playback engine with a native FFmpeg decoder would require a deeper player integration and is not silently substituted here.

## Project files

- `www/index.html` — your supplied app, retained as the web app.
- `www/assets/cover-art.jpg` — cleaned portrait cover artwork.
- `www/assets/app-icon.png` — launcher icon source.
- `.github/workflows/build-apk.yml` — GitHub Actions APK build.
- `capacitor.config.json` — Capacitor Android wrapper configuration.
