"""
P0-3 FontAwesome 6.5.2 Subsetter & Validator for D:\\qizl19.github.io.

- Backs up full FontAwesome 6.5.2 master (CSS + WOFF2/TTF) to E:\\pic\\backups\\fa-6.5.2\\
  on first run so subsetting is 100% reproducible and reversible.
- Scans all site HTML, custom JS, CSS, and build tools for used `fa-*` icon classes
  and direct CSS PUA codepoints (e.g. `content: '\\f05a'`).
- Subsets `fa-solid-900.woff2`, `fa-regular-400.woff2`, and `fa-brands-400.woff2` via
  `fontTools.subset --flavor=woff2 --no-hinting`.
- Emits a slim `lib/fontawesome/css/all.min.css` (~4-5 KB) with `font-display: swap;`
  and full FA6 / FA5 / FontAwesome family aliases.
- Exposes `verify_fa_subset(root)` for integration into `tools/build_aircraft_posts.py`
  so adding a new icon without re-running the subsetter is caught immediately.
"""
from __future__ import annotations

import argparse
import re
import shutil
import subprocess
import sys
from pathlib import Path

FA_ASSET_VER = "20261222p3"
DEFAULT_BACKUP_DIR = Path(r"E:\pic\backups\fa-6.5.2")
PY311_WITH_BROTLI = Path(r"C:\Users\Administrator\AppData\Local\Programs\Python\Python311\python.exe")

SKIP_DIRS = {
    ".git",
    "tmp",
    "node_modules",
    "reports",
    "photos",
    "aircraft",
    "gallery",
    "data",
}

SKIP_LIB_SUBDIRS = {
    "fontawesome",
    "aircraft",
    "fancybox",
    "fjgallery",
    "snackbar",
    "social-share",
    "typed",
}

# Utility / modifier classes (not icon glyph names)
FA_UTILITY_CLASSES = {
    "fa-1x", "fa-2x", "fa-3x", "fa-4x", "fa-5x", "fa-6x", "fa-7x", "fa-8x", "fa-9x", "fa-10x",
    "fa-2xs", "fa-xs", "fa-sm", "fa-lg", "fa-xl", "fa-2xl",
    "fa-fw", "fa-ul", "fa-li", "fa-border", "fa-pull-left", "fa-pull-right",
    "fa-beat", "fa-bounce", "fa-fade", "fa-beat-fade", "fa-flip", "fa-shake",
    "fa-spin", "fa-spin-reverse", "fa-pulse", "fa-spin-pulse",
    "fa-rotate-90", "fa-rotate-180", "fa-rotate-270", "fa-rotate-by",
    "fa-flip-horizontal", "fa-flip-vertical", "fa-flip-both",
    "fa-stack", "fa-stack-1x", "fa-stack-2x", "fa-inverse",
    "fa-solid", "fa-regular", "fa-brands", "fa-classic", "fa-sharp",
    "fa-light", "fa-thin", "fa-duotone",
    # Non-FA CSS custom property / token false positives
    "fa-style", "fa-style-family", "fa-style-family-classic", "fa-style-family-brands",
    "fa-display", "fa-font-solid", "fa-font-regular", "fa-font-brands",
    "fa-li-margin", "fa-li-width", "fa-border-radius", "fa-border-width",
    "fa-border-style", "fa-border-color", "fa-border-padding", "fa-pull-margin",
    "fa-animation-delay", "fa-animation-direction", "fa-animation-duration",
    "fa-animation-iteration-count", "fa-animation-timing",
    "fa-beat-scale", "fa-bounce-start-scale-x", "fa-bounce-start-scale-y",
    "fa-bounce-jump-scale-x", "fa-bounce-jump-scale-y", "fa-bounce-height",
    "fa-bounce-land-scale-x", "fa-bounce-land-scale-y", "fa-bounce-rebound",
    "fa-fade-opacity", "fa-beat-fade-opacity", "fa-beat-fade-scale",
    "fa-flip-x", "fa-flip-y", "fa-flip-z", "fa-flip-angle", "fa-stack-z-index",
}

# Safety-net Butterfly interactive state icons (copy, toggle, readmode, pagination, code-block)
SAFETY_NET_ICONS = {
    "fa-adjust",
    "fa-angle-double-down",
    "fa-angle-double-left",
    "fa-angle-double-right",
    "fa-angle-double-up",
    "fa-angle-down",
    "fa-angle-left",
    "fa-angle-right",
    "fa-angle-up",
    "fa-archive",
    "fa-arrow-circle-right",
    "fa-arrow-down",
    "fa-arrow-left",
    "fa-arrow-right",
    "fa-arrow-up",
    "fa-arrows-alt-h",
    "fa-bars",
    "fa-book",
    "fa-book-open",
    "fa-calendar-alt",
    "fa-camera-retro",
    "fa-chart-line",
    "fa-check",
    "fa-check-circle",
    "fa-chevron-down",
    "fa-chevron-left",
    "fa-chevron-right",
    "fa-chevron-up",
    "fa-clock",
    "fa-cog",
    "fa-compress",
    "fa-compress-alt",
    "fa-copy",
    "fa-copyright",
    "fa-cube",
    "fa-cut",
    "fa-envelope",
    "fa-exclamation-circle",
    "fa-exclamation-triangle",
    "fa-expand",
    "fa-expand-alt",
    "fa-external-link-alt",
    "fa-eye",
    "fa-file-word",
    "fa-folder-open",
    "fa-github",
    "fa-globe-asia",
    "fa-history",
    "fa-home",
    "fa-inbox",
    "fa-info-circle",
    "fa-link",
    "fa-list-ul",
    "fa-minus-circle",
    "fa-moon",
    "fa-mug-hot",
    "fa-paste",
    "fa-plane",
    "fa-plane-departure",
    "fa-plus-circle",
    "fa-random",
    "fa-search",
    "fa-sign-out-alt",
    "fa-spinner",
    "fa-stream",
    "fa-sun",
    "fa-tag",
    "fa-tags",
    "fa-times",
}


def find_subset_python() -> str:
    """Return a Python executable that has both fontTools and brotli."""
    try:
        import fontTools  # noqa: F401
        import brotli  # noqa: F401
        return sys.executable
    except ImportError:
        pass
    if PY311_WITH_BROTLI.is_file():
        return str(PY311_WITH_BROTLI)
    raise RuntimeError(
        "Need a Python environment with both `fontTools` and `brotli` installed to generate WOFF2 subsets."
    )


def ensure_backup(root: Path, backup_dir: Path) -> Path:
    """Back up the full FontAwesome 6.5.2 master before modifying lib/fontawesome/."""
    backup_css = backup_dir / "css" / "all.min.css"
    backup_fonts = backup_dir / "webfonts"
    src_fa = root / "lib" / "fontawesome"

    if backup_css.is_file() and (backup_fonts / "fa-solid-900.woff2").is_file():
        return backup_dir

    src_css = src_fa / "css" / "all.min.css"
    if not src_css.is_file() or src_css.stat().st_size < 50_000:
        raise RuntimeError(
            f"Cannot create FontAwesome backup: {src_css} is missing or already subsetted "
            f"and no backup exists at {backup_dir}"
        )

    backup_css.parent.mkdir(parents=True, exist_ok=True)
    backup_fonts.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src_css, backup_css)
    for font_file in (src_fa / "webfonts").iterdir():
        if font_file.is_file():
            shutil.copy2(font_file, backup_fonts / font_file.name)
    print(f"Backed up full FontAwesome 6.5.2 master to {backup_dir}")
    return backup_dir


def parse_master_css(master_css: str) -> tuple[dict[str, str], dict[str, list[str]]]:
    """
    Parse every `.fa-xxx:before{content:"\\xxxx"}` rule from master all.min.css.
    Returns:
      - class_to_hex: {'fa-home': 'f015', ...}
      - hex_to_classes: {'f015': ['fa-home', 'fa-house'], ...}
    """
    class_to_hex: dict[str, str] = {}
    hex_to_classes: dict[str, list[str]] = {}
    rule_re = re.compile(r'((?:\.fa-[a-z0-9-]+:before,?)+)\{content:"\\([0-9a-fA-F]+)"\}')
    for m in rule_re.finditer(master_css):
        selectors = m.group(1)
        code_hex = m.group(2).lower()
        classes = re.findall(r'\.(fa-[a-z0-9-]+):before', selectors)
        for cls in classes:
            class_to_hex[cls] = code_hex
            hex_to_classes.setdefault(code_hex, [])
            if cls not in hex_to_classes[code_hex]:
                hex_to_classes[code_hex].append(cls)
    return class_to_hex, hex_to_classes


def iter_site_source_files(root: Path):
    """Yield HTML, custom JS, CSS, and build tool files in the blog repo."""
    for path in root.rglob("*"):
        if not path.is_file():
            continue
        rel = path.relative_to(root)
        parts = rel.parts
        if any(p in SKIP_DIRS for p in parts):
            continue
        if len(parts) >= 2 and parts[0] == "lib" and parts[1] in SKIP_LIB_SUBDIRS:
            continue
        if path.suffix.lower() in {".html", ".js", ".css", ".py"}:
            if rel.as_posix() == "tools/subset_fontawesome.py":
                continue
            yield path


def scan_site_usage(
    root: Path,
    valid_fa_classes: set[str],
    include_safety_net: bool = True,
) -> tuple[set[str], set[str]]:
    """
    Scan site HTML/JS/CSS/tools for:
      1. Used `fa-*` icon classes (filtered against master FA icon map).
      2. Direct PUA codepoints in CSS (`content: '\\f05a'`).
    """
    used_classes: set[str] = set()
    used_pua_hex: set[str] = set()

    fa_class_re = re.compile(r'(?<![\w-])(fa-[a-z0-9-]+)(?![\w-])')
    pua_re = re.compile(r'content\s*:\s*["\']\\([efEF][0-9a-fA-F]{3})["\']')

    for path in iter_site_source_files(root):
        text = path.read_text(encoding="utf-8", errors="ignore")
        for cls in fa_class_re.findall(text):
            if cls in FA_UTILITY_CLASSES:
                continue
            if cls in valid_fa_classes:
                used_classes.add(cls)
        if path.suffix.lower() == ".css":
            for code in pua_re.findall(text):
                used_pua_hex.add(code.lower())

    if include_safety_net:
        for cls in SAFETY_NET_ICONS:
            if cls in valid_fa_classes:
                used_classes.add(cls)

    return used_classes, used_pua_hex


def get_font_cmaps(py_exe: str, font_paths: dict[str, Path]) -> dict[str, set[int]]:
    """Read Unicode cmap sets from each WOFF2 font using the brotli-enabled Python."""
    script = (
        "import json, sys\n"
        "from fontTools.ttLib import TTFont\n"
        "out = {}\n"
        "for item in sys.argv[1:]:\n"
        "    name, path = item.split('=', 1)\n"
        "    f = TTFont(path)\n"
        "    cmap = f.getBestCmap() or {}\n"
        "    out[name] = sorted(cmap.keys())\n"
        "    f.close()\n"
        "print(json.dumps(out))\n"
    )
    args = [py_exe, "-c", script] + [f"{k}={v}" for k, v in font_paths.items()]
    proc = subprocess.run(args, capture_output=True, text=True, check=True)
    import json
    raw = json.loads(proc.stdout)
    return {k: set(v) for k, v in raw.items()}


def build_slim_css(
    needed_classes: set[str],
    class_to_hex: dict[str, str],
    used_fonts: dict[str, set[int]],
) -> str:
    """Build a minimal, high-compatibility FontAwesome 6.5.2 subset CSS with font-display: swap."""
    base_css = (
        "/*! Font Awesome 6.5.2 Subset (Qzl's Blog P0-3) | Icons: CC BY 4.0, Fonts: SIL OFL 1.1, Code: MIT */\n"
        '.fa{font-family:var(--fa-style-family,"Font Awesome 6 Free");font-weight:var(--fa-style,900)}'
        '.fa,.fa-brands,.fa-classic,.fa-regular,.fa-sharp,.fa-solid,.fab,.far,.fas{'
        '-moz-osx-font-smoothing:grayscale;-webkit-font-smoothing:antialiased;'
        'display:var(--fa-display,inline-block);font-style:normal;font-variant:normal;'
        'line-height:1;text-rendering:auto}'
        '.fa-classic,.fa-regular,.fa-solid,.far,.fas{font-family:"Font Awesome 6 Free"}'
        '.fa-brands,.fab{font-family:"Font Awesome 6 Brands"}'
        '.fa-1x{font-size:1em}.fa-2x{font-size:2em}.fa-lg{font-size:1.25em;line-height:.05em;vertical-align:-.075em}'
        '.fa-sm{font-size:.875em;line-height:.07143em;vertical-align:.05357em}'
        '.fa-xs{font-size:.75em;line-height:.08333em;vertical-align:.125em}'
        '.fa-fw{text-align:center;width:1.25em}'
        '.fa-spin{-webkit-animation:fa-spin 2s linear infinite;animation:fa-spin 2s linear infinite}'
        '.fa-pulse,.fa-spin-pulse{-webkit-animation:fa-spin 1s steps(8) infinite;animation:fa-spin 1s steps(8) infinite}'
        '@media (prefers-reduced-motion:reduce){.fa-pulse,.fa-spin,.fa-spin-pulse{'
        'animation-duration:1ms;animation-iteration-count:1}}'
        '@-webkit-keyframes fa-spin{0%{transform:rotate(0deg)}to{transform:rotate(1turn)}}'
        '@keyframes fa-spin{0%{transform:rotate(0deg)}to{transform:rotate(1turn)}}'
    )

    # Group classes by codepoint to keep CSS compact
    by_hex: dict[str, list[str]] = {}
    for cls in sorted(needed_classes):
        code = class_to_hex[cls]
        by_hex.setdefault(code, []).append(cls)

    icon_rules = "".join(
        ",".join(f".{c}:before" for c in classes) + f'{{content:"\\{code}"}}'
        for code, classes in sorted(by_hex.items())
    )

    v = FA_ASSET_VER
    face_rules = [
        ':host,:root{--fa-style-family-classic:"Font Awesome 6 Free";'
        '--fa-font-solid:normal 900 1em/1 "Font Awesome 6 Free";'
        '--fa-font-regular:normal 400 1em/1 "Font Awesome 6 Free";'
        '--fa-style-family-brands:"Font Awesome 6 Brands";'
        '--fa-font-brands:normal 400 1em/1 "Font Awesome 6 Brands"}',
        '.fa-solid,.fas{font-weight:900}',
        '.fa-regular,.far{font-weight:400}',
        '.fa-brands,.fab{font-weight:400}',
    ]

    if used_fonts.get("solid"):
        face_rules.extend([
            f'@font-face{{font-family:"Font Awesome 6 Free";font-style:normal;font-weight:900;font-display:swap;'
            f'src:url(../webfonts/fa-solid-900.woff2?v={v}) format("woff2")}}',
            f'@font-face{{font-family:"Font Awesome 5 Free";font-style:normal;font-weight:900;font-display:swap;'
            f'src:url(../webfonts/fa-solid-900.woff2?v={v}) format("woff2")}}',
            f'@font-face{{font-family:"FontAwesome";font-style:normal;font-weight:900;font-display:swap;'
            f'src:url(../webfonts/fa-solid-900.woff2?v={v}) format("woff2")}}',
        ])
    if used_fonts.get("regular"):
        face_rules.extend([
            f'@font-face{{font-family:"Font Awesome 6 Free";font-style:normal;font-weight:400;font-display:swap;'
            f'src:url(../webfonts/fa-regular-400.woff2?v={v}) format("woff2")}}',
            f'@font-face{{font-family:"Font Awesome 5 Free";font-style:normal;font-weight:400;font-display:swap;'
            f'src:url(../webfonts/fa-regular-400.woff2?v={v}) format("woff2")}}',
        ])
    if used_fonts.get("brands"):
        face_rules.extend([
            f'@font-face{{font-family:"Font Awesome 6 Brands";font-style:normal;font-weight:400;font-display:swap;'
            f'src:url(../webfonts/fa-brands-400.woff2?v={v}) format("woff2")}}',
            f'@font-face{{font-family:"Font Awesome 5 Brands";font-style:normal;font-weight:400;font-display:swap;'
            f'src:url(../webfonts/fa-brands-400.woff2?v={v}) format("woff2")}}',
            f'@font-face{{font-family:"FontAwesome";font-style:normal;font-weight:400;font-display:swap;'
            f'src:url(../webfonts/fa-brands-400.woff2?v={v}) format("woff2")}}',
        ])

    return base_css + "\n" + icon_rules + "\n" + "".join(face_rules) + "\n"


def subset_fontawesome(root: Path, backup_dir: Path = DEFAULT_BACKUP_DIR) -> None:
    py_exe = find_subset_python()
    backup_dir = ensure_backup(root, backup_dir)

    master_css_path = backup_dir / "css" / "all.min.css"
    master_css = master_css_path.read_text(encoding="utf-8")
    class_to_hex, hex_to_classes = parse_master_css(master_css)

    used_classes, used_pua_hex = scan_site_usage(root, set(class_to_hex.keys()), include_safety_net=True)

    needed_codepoints: set[int] = set()
    for cls in used_classes:
        needed_codepoints.add(int(class_to_hex[cls], 16))
    for h in used_pua_hex:
        needed_codepoints.add(int(h, 16))

    master_fonts = {
        "solid": backup_dir / "webfonts" / "fa-solid-900.woff2",
        "regular": backup_dir / "webfonts" / "fa-regular-400.woff2",
        "brands": backup_dir / "webfonts" / "fa-brands-400.woff2",
    }
    cmaps = get_font_cmaps(py_exe, master_fonts)

    used_fonts: dict[str, set[int]] = {}
    covered: set[int] = set()
    for name, cmap in cmaps.items():
        subset_cps = needed_codepoints & cmap
        used_fonts[name] = subset_cps
        covered |= subset_cps

    missing_cps = needed_codepoints - covered
    if missing_cps:
        missing_str = ", ".join(f"U+{cp:04X}" for cp in sorted(missing_cps))
        raise RuntimeError(f"Some requested FontAwesome codepoints are not in solid/regular/brands: {missing_str}")

    out_fa = root / "lib" / "fontawesome"
    out_css = out_fa / "css" / "all.min.css"
    out_webfonts = out_fa / "webfonts"
    out_webfonts.mkdir(parents=True, exist_ok=True)

    # Remove bloated TTFs and unused v4compatibility fonts (safely backed up in backup_dir)
    for old_file in list(out_webfonts.iterdir()):
        if old_file.is_file() and (old_file.suffix.lower() == ".ttf" or "v4compatibility" in old_file.name):
            old_file.unlink()

    font_filenames = {
        "solid": "fa-solid-900.woff2",
        "regular": "fa-regular-400.woff2",
        "brands": "fa-brands-400.woff2",
    }
    total_before = master_css_path.stat().st_size
    total_after = 0

    for name, cps in used_fonts.items():
        src_font = master_fonts[name]
        dst_font = out_webfonts / font_filenames[name]
        total_before += src_font.stat().st_size
        if not cps:
            if dst_font.exists():
                dst_font.unlink()
            continue
        unicodes_arg = ",".join(f"U+{cp:04X}" for cp in sorted(cps))
        cmd = [
            py_exe,
            "-m",
            "fontTools.subset",
            str(src_font),
            f"--unicodes={unicodes_arg}",
            "--flavor=woff2",
            "--no-hinting",
            f"--output-file={dst_font}",
        ]
        subprocess.run(cmd, check=True)
        total_after += dst_font.stat().st_size
        print(
            f"  [{name:7s}] {len(cps):2d} glyphs: "
            f"{src_font.stat().st_size:,} B -> {dst_font.stat().st_size:,} B"
        )

    slim_css = build_slim_css(used_classes, class_to_hex, used_fonts)
    out_css.write_text(slim_css, encoding="utf-8")
    total_after += out_css.stat().st_size
    print(
        f"  [css    ] {len(used_classes):2d} classes (+{len(used_pua_hex)} CSS PUA): "
        f"{master_css_path.stat().st_size:,} B -> {out_css.stat().st_size:,} B"
    )
    print(
        f"FontAwesome total (CSS + 3 WOFF2): {total_before:,} B ({total_before/1024:.1f} KB) "
        f"-> {total_after:,} B ({total_after/1024:.1f} KB) "
        f"(-{(1 - total_after/total_before)*100:.1f}%)"
    )


def verify_fa_subset(root: Path, backup_dir: Path = DEFAULT_BACKUP_DIR) -> list[str]:
    """
    Verify that every `fa-*` icon class and CSS PUA codepoint used across the blog
    is present in `lib/fontawesome/css/all.min.css` and in the subsetted WOFF2 cmaps.
    Returns a list of error strings (empty if clean).
    """
    errors: list[str] = []
    subset_css_path = root / "lib" / "fontawesome" / "css" / "all.min.css"
    if not subset_css_path.is_file():
        return ["Missing lib/fontawesome/css/all.min.css"]

    subset_css = subset_css_path.read_text(encoding="utf-8")
    subset_class_to_hex, _ = parse_master_css(subset_css)

    # Known FA universe: prefer master backup if available, else check any `fa-*`
    master_css_path = backup_dir / "css" / "all.min.css"
    if master_css_path.is_file():
        master_class_to_hex, _ = parse_master_css(master_css_path.read_text(encoding="utf-8"))
        valid_fa_classes = set(master_class_to_hex.keys())
    else:
        valid_fa_classes = set(subset_class_to_hex.keys())

    used_classes, used_pua_hex = scan_site_usage(root, valid_fa_classes, include_safety_net=False)

    missing_classes = sorted(used_classes - set(subset_class_to_hex.keys()))
    if missing_classes:
        errors.append(
            "Un-subsetted FontAwesome classes found (re-run tools/subset_fontawesome.py): "
            + ", ".join(missing_classes)
        )

    needed_cps = {int(subset_class_to_hex[c], 16) for c in (used_classes & set(subset_class_to_hex.keys()))}
    needed_cps |= {int(h, 16) for h in used_pua_hex}

    font_paths = {
        k: root / "lib" / "fontawesome" / "webfonts" / fn
        for k, fn in (
            ("solid", "fa-solid-900.woff2"),
            ("regular", "fa-regular-400.woff2"),
            ("brands", "fa-brands-400.woff2"),
        )
        if (root / "lib" / "fontawesome" / "webfonts" / fn).is_file()
    }
    try:
        py_exe = find_subset_python()
        cmaps = get_font_cmaps(py_exe, font_paths)
        covered = set().union(*cmaps.values()) if cmaps else set()
        missing_cps = sorted(needed_cps - covered)
        if missing_cps:
            errors.append(
                "Missing FontAwesome codepoints in subset WOFF2 (re-run tools/subset_fontawesome.py): "
                + ", ".join(f"U+{cp:04X}" for cp in missing_cps)
            )
    except Exception as exc:
        errors.append(f"Could not inspect FontAwesome WOFF2 cmaps: {exc}")

    return errors


def main() -> None:
    parser = argparse.ArgumentParser(description="Subset FontAwesome 6.5.2 for Qzl's Blog.")
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parent.parent)
    parser.add_argument("--backup-dir", type=Path, default=DEFAULT_BACKUP_DIR)
    parser.add_argument("--verify-only", action="store_true")
    args = parser.parse_args()
    root = args.root.resolve()

    if args.verify_only:
        errs = verify_fa_subset(root, args.backup_dir)
        if errs:
            for e in errs:
                print(f"[ERROR] {e}")
            raise SystemExit(1)
        print("FontAwesome subset verification passed.")
        return

    subset_fontawesome(root, args.backup_dir)
    errs = verify_fa_subset(root, args.backup_dir)
    if errs:
        for e in errs:
            print(f"[ERROR] {e}")
        raise SystemExit(1)
    print("FontAwesome subset verification passed (0 missing classes, 0 missing codepoints).")


if __name__ == "__main__":
    main()
