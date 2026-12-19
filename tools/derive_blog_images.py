"""
Stage 1 (P0) Non-Destructive Responsive WebP Image Tier Generator for D:\qizl19.github.io.
NEVER modifies or deletes any original image file!
Creates:
  1. *-card.webp  (<=1200px, q=85) for every post heroImage (homepage cards)
  2. *-thumb.webp (<=420px,  q=82) for every post heroImage (archives/categories/tags/aside)
  3. *-web.webp   (<=1800px, q=85) for article body photos & model posters > 450 KB
  4. /img/topimg.webp (<=2000px, q=84) replacing 3.86 MB /img/topimg.jpg
  5. /img/web_bg.webp (<=1920px, q=84) localizing images.alphacoders.com/986/986566.jpg
"""
from __future__ import annotations

import json
import urllib.request
from pathlib import Path
from PIL import Image, ImageOps

ROOT = Path(r"D:\qizl19.github.io")
OLD_HERO_LOCAL = "/p/ed3590dd/dbb44aed2e738bd4c1841401ad8b87d6277ff95d.webp"


def make_variant(src: Path, dst: Path, max_dim: int, quality: int, method: int = 5) -> bool:
    if not src.is_file():
        return False
    if dst.is_file() and dst.stat().st_mtime >= src.stat().st_mtime and dst.stat().st_size > 1000:
        return False
    with Image.open(src) as im:
        im = ImageOps.exif_transpose(im)
        if im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info):
            im = im.convert("RGBA")
        else:
            im = im.convert("RGB")
        im.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)
        dst.parent.mkdir(parents=True, exist_ok=True)
        im.save(dst, "WEBP", quality=quality, method=method)
    return True


def variant_path(rel_url: str, suffix: str) -> tuple[Path, Path]:
    p = ROOT / rel_url.lstrip("/")
    return p, p.with_name(f"{p.stem}-{suffix}.webp")


def main() -> None:
    aircraft = json.loads((ROOT / "data" / "aircraft_posts.json").read_text("utf-8"))
    weekly = json.loads((ROOT / "data" / "cad_cae_weekly_posts.json").read_text("utf-8"))
    aero = json.loads((ROOT / "data" / "aeroengine_posts.json").read_text("utf-8"))

    hero_urls: set[str] = {OLD_HERO_LOCAL}
    body_urls: set[str] = set()

    for p in aircraft:
        if p.get("heroImage"):
            hero_urls.add(p["heroImage"])
        for ph in p.get("photos", []):
            if ph.get("src"):
                body_urls.add(ph["src"])
        m = p.get("model") or {}
        if m.get("poster"):
            body_urls.add(m["poster"])

    for p in weekly + aero:
        if p.get("heroImage"):
            hero_urls.add(p["heroImage"])
        for fig in p.get("figures", []):
            if fig.get("src"):
                body_urls.add(fig["src"])

    # Also include /p/ed3590dd/ & /images/欧洲直升机/ large images
    for d in (ROOT / "p" / "ed3590dd", ROOT / "images" / "欧洲直升机"):
        if d.is_dir():
            for f in d.iterdir():
                if f.is_file() and f.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp"}:
                    if not f.stem.endswith(("-card", "-thumb", "-web")):
                        body_urls.add("/" + f.relative_to(ROOT).as_posix())

    cards_made = thumbs_made = webs_made = 0
    saved_card_bytes = 0
    orig_hero_bytes = 0
    card_bytes = 0

    for u in sorted(hero_urls):
        src, card_dst = variant_path(u, "card")
        _, thumb_dst = variant_path(u, "thumb")
        if not src.is_file():
            print(f"  [WARN] missing hero: {src}")
            continue
        if make_variant(src, card_dst, 1200, 85, method=5):
            cards_made += 1
        if make_variant(src, thumb_dst, 420, 82, method=4):
            thumbs_made += 1
        orig_hero_bytes += src.stat().st_size
        card_bytes += card_dst.stat().st_size

    for u in sorted(body_urls):
        src, web_dst = variant_path(u, "web")
        if not src.is_file():
            continue
        if src.suffix.lower() not in {".jpg", ".jpeg", ".png", ".webp"}:
            continue
        if src.stat().st_size > 450 * 1024:
            if make_variant(src, web_dst, 1800, 85, method=5):
                webs_made += 1

    # 4. /img/topimg.jpg -> /img/topimg.webp
    top_src = ROOT / "img" / "topimg.jpg"
    top_dst = ROOT / "img" / "topimg.webp"
    if top_src.is_file():
        make_variant(top_src, top_dst, 2000, 84, method=5)
        print(f"topimg: {top_src.stat().st_size/1024:.1f} KB -> {top_dst.stat().st_size/1024:.1f} KB")

    # 5. Localize #web_bg (images.alphacoders.com/986/986566.jpg -> /img/web_bg.webp)
    bg_dst = ROOT / "img" / "web_bg.webp"
    if not bg_dst.is_file() or bg_dst.stat().st_size < 5000:
        tmp_bg = ROOT / "img" / "_tmp_web_bg.jpg"
        downloaded = False
        try:
            req = urllib.request.Request(
                "https://images.alphacoders.com/986/986566.jpg",
                headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"},
            )
            with urllib.request.urlopen(req, timeout=15) as resp:
                data = resp.read()
                if len(data) > 20000:
                    tmp_bg.write_bytes(data)
                    make_variant(tmp_bg, bg_dst, 1920, 84, method=5)
                    downloaded = True
                    print(f"web_bg downloaded & converted: {len(data)/1024:.1f} KB -> {bg_dst.stat().st_size/1024:.1f} KB")
        except Exception as exc:
            print(f"web_bg download failed ({exc}), generating soft sky-paper fallback from topimg...")
        finally:
            if tmp_bg.exists():
                tmp_bg.unlink()
        if not downloaded and top_src.is_file():
            # Soft pale frosted version of topimg so background stays tasteful & 100% local
            with Image.open(top_src) as im:
                im = im.convert("RGB")
                im.thumbnail((1600, 1600), Image.Resampling.LANCZOS)
                from PIL import ImageFilter, ImageEnhance
                im = im.filter(ImageFilter.GaussianBlur(radius=18))
                im = Image.blend(im, Image.new("RGB", im.size, (242, 246, 250)), 0.72)
                im.save(bg_dst, "WEBP", quality=82, method=5)
            print(f"web_bg soft fallback generated: {bg_dst.stat().st_size/1024:.1f} KB")

    print(
        f"Derived blog WebP tiers: +{cards_made} cards, +{thumbs_made} thumbs, +{webs_made} web-body | "
        f"67 hero originals = {orig_hero_bytes/1048576:.2f} MB -> card WebPs = {card_bytes/1048576:.2f} MB"
    )


if __name__ == "__main__":
    main()
