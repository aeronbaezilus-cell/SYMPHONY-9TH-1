from pathlib import Path
from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "www/assets/app-icon.png"
RES = ROOT / "android/app/src/main/res"
sizes = {"mdpi":48,"hdpi":72,"xhdpi":96,"xxhdpi":144,"xxxhdpi":192}
for density, size in sizes.items():
    folder = RES / f"mipmap-{density}"
    folder.mkdir(parents=True, exist_ok=True)
    icon = ImageOps.fit(Image.open(SOURCE).convert("RGBA"), (size,size), method=Image.Resampling.LANCZOS)
    icon.save(folder / "ic_launcher.png")
    icon.save(folder / "ic_launcher_round.png")
# Android 8+ adaptive icon foreground with safe inset.
folder = RES / "drawable"
folder.mkdir(parents=True, exist_ok=True)
canvas = Image.new("RGBA", (432,432), (9,9,11,255))
art = ImageOps.fit(Image.open(SOURCE).convert("RGBA"), (300,300), method=Image.Resampling.LANCZOS)
canvas.alpha_composite(art, ((432-300)//2,(432-300)//2))
canvas.save(folder / "ic_launcher_foreground.png")
(RES / "values").mkdir(parents=True, exist_ok=True)
(RES / "values/ic_launcher_background.xml").write_text(
    '<resources><color name="ic_launcher_background">#09090b</color></resources>\n'
)
adaptive = RES / "mipmap-anydpi-v26"
adaptive.mkdir(parents=True, exist_ok=True)
(adaptive / "ic_launcher.xml").write_text(
    '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
    '  <background android:drawable="@color/ic_launcher_background"/>\n'
    '  <foreground android:drawable="@drawable/ic_launcher_foreground"/>\n'
    '</adaptive-icon>\n'
)
(adaptive / "ic_launcher_round.xml").write_text(
    '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n'
    '  <background android:drawable="@color/ic_launcher_background"/>\n'
    '  <foreground android:drawable="@drawable/ic_launcher_foreground"/>\n'
    '</adaptive-icon>\n'
)
print("Launcher icons installed.")
