"""
Non-Destructive Responsive WebP Image Tier Generator for D:\\qizl19.github.io.
NEVER modifies or deletes any original image file!
Creates:
  1. *-card.webp  (<=1200px, q=85) for every post heroImage (homepage cards & post headers)
  2. *-thumb.webp (<=420px,  q=82) for every post heroImage (archives/categories/tags/aside)
  3. *-web.webp   (100% ORIGINAL pixel resolution, q=82, method=6) for ALL article body
     JPG/PNG photos & model posters whenever WebP is smaller than the original!
"""
from __future__ import annotations

import json
from pathlib import Path
from PIL import Image, ImageOps

ROOT = Path(r"D:\qizl19.github.io")
OLD_HERO_LOCAL = "/p/ed3590dd/dbb44aed2e738bd4c1841401ad8b87d6277ff95d.webp"


def make_variant(src: Path, dst: Path, max_dim: int | None, quality: int, method: int = 5, force: bool = False) -> bool:
    if not src.is_file():
        return False
    if not force and dst.is_file() and dst.stat().st_mtime >= src.stat().st_mtime and dst.stat().st_size > 1000:
        return False
    with Image.open(src) as im:
        im = ImageOps.exif_transpose(im)
        has_alpha = im.mode in ("RGBA", "LA") or (im.mode == "P" and "transparency" in im.info)
        if has_alpha:
            im = im.convert("RGBA")
        else:
            im = im.convert("RGB")
        if max_dim is not None:
            im.thumbnail((max_dim, max_dim), Image.Resampling.LANCZOS)
        dst.parent.mkdir(parents=True, exist_ok=True)
        # For same-resolution PNG schematics/diagrams, try lossless too and pick smaller
        if max_dim is None and src.suffix.lower() == ".png":
            tmp_lossless = dst.with_suffix(".lossless.tmp.webp")
            im.save(dst, "WEBP", quality=quality, method=method)
            im.save(tmp_lossless, "WEBP", lossless=True, method=6)
            if tmp_lossless.stat().st_size < dst.stat().st_size:
                tmp_lossless.replace(dst)
            else:
                tmp_lossless.unlink()
        else:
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

    # Also include /p/ed3590dd/ & /images/欧洲直升机/ body images
    for d in (ROOT / "p" / "ed3590dd", ROOT / "images" / "欧洲直升机"):
        if d.is_dir():
            for f in d.iterdir():
                if f.is_file() and f.suffix.lower() in {".jpg", ".jpeg", ".png", ".webp"}:
                    if not f.stem.endswith(("-card", "-thumb", "-web")):
                        body_urls.add("/" + f.relative_to(ROOT).as_posix())

    cards_made = thumbs_made = webs_made = webs_skipped_larger = 0
    orig_hero_bytes = card_bytes = 0
    orig_body_bytes = web_body_bytes = 0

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

    # Phase 3 (P1-5): Convert ALL body JPG/PNG images at 100% ORIGINAL pixel resolution (max_dim=None).
    # Force-refresh previously downscaled LEAP engine images (p/13fe59c2) to full original resolution.
    for u in sorted(body_urls):
        src, web_dst = variant_path(u, "web")
        if not src.is_file():
            continue
        if src.suffix.lower() not in {".jpg", ".jpeg", ".png"}:
            continue
        force_full_res = False
        if web_dst.is_file():
            try:
                with Image.open(src) as s_im, Image.open(web_dst) as w_im:
                    s_sz = ImageOps.exif_transpose(s_im).size
                    if s_sz != w_im.size and u.startswith("/p/13fe59c2/"):
                        force_full_res = True
            except Exception:
                pass
        if not web_dst.is_file() or force_full_res:
            if make_variant(src, web_dst, max_dim=None, quality=82, method=6, force=force_full_res):
                # Only keep -web.webp if strictly smaller than original (at least 5% savings)
                if web_dst.stat().st_size >= int(src.stat().st_size * 0.95):
                    web_dst.unlink()
                    webs_skipped_larger += 1
                else:
                    webs_made += 1
        if web_dst.is_file():
            orig_body_bytes += src.stat().st_size
            web_body_bytes += web_dst.stat().st_size

    # Also ensure same-resolution /p/eacebbb9/y20-000.webp exists for CSS category/random card backgrounds
    y20_src = ROOT / "p" / "eacebbb9" / "y20-000.jpg"
    y20_webp = ROOT / "p" / "eacebbb9" / "y20-000.webp"
    if y20_src.is_file() and not y20_webp.is_file():
        make_variant(y20_src, y20_webp, max_dim=None, quality=82, method=6)

    print(
        f"Derived blog WebP tiers: +{cards_made} cards, +{thumbs_made} thumbs, "
        f"+{webs_made} full-res web-body (skipped {webs_skipped_larger} where original smaller)\n"
        f"  Hero originals = {orig_hero_bytes/1048576:.2f} MB -> card WebPs = {card_bytes/1048576:.2f} MB\n"
        f"  Body originals (covered by -web.webp) = {orig_body_bytes/1048576:.2f} MB -> -web.webp = {web_body_bytes/1048576:.2f} MB "
        f"(saved {(orig_body_bytes - web_body_bytes)/1048576:.2f} MB)"
    )


if __name__ == "__main__":
    main()
