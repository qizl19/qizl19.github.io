from __future__ import annotations

import argparse
import hashlib
import html
import json
import math
import re
import shutil
from pathlib import Path
from urllib.parse import quote

from generate_aircraft_models import write_glb
from subset_fontawesome import verify_fa_subset


SITE_URL = "https://qizl19.github.io"
GITHUB_USERNAME = "qizl19"
GITHUB_CONTRIBUTIONS_API = f"https://github-contributions-api.jogruber.de/v4/{GITHUB_USERNAME}?y=last"
CATEGORY_URL = "/categories/%E9%A3%9E%E6%9C%BA%E8%B5%84%E6%96%99%E6%95%B4%E7%90%86/"
TAG_URL = "/tags/%E8%88%AA%E7%A9%BA/"
CODE_CATEGORY_URL = "/categories/code%E8%AE%B0%E5%BD%95/"
WEEKLY_CATEGORY = "CAD/CAE 生态周报"
WEEKLY_CATEGORY_URL = "/categories/CAD-CAE%E7%94%9F%E6%80%81%E5%91%A8%E6%8A%A5/"
WEEKLY_TAG = "CAD/CAE"
WEEKLY_TAG_URL = "/tags/CAD-CAE/"
AEROENGINE_CATEGORY = "航空发动机"
AEROENGINE_CATEGORY_URL = "/categories/%E8%88%AA%E7%A9%BA%E5%8F%91%E5%8A%A8%E6%9C%BA/"
AEROENGINE_TAG = "航空发动机"
AEROENGINE_TAG_URL = "/tags/%E8%88%AA%E7%A9%BA%E5%8F%91%E5%8A%A8%E6%9C%BA/"
LAZY_PLACEHOLDER = "/img/5-160914192R3.gif"
POST_IDS = {
    "boeing-747": "ebc40a24",
    "de-havilland-mosquito": "fe7680d9",
    "concorde": "6e9a9f42",
    "y-20-kunpeng": "eacebbb9",
}
OLD_HERO = "/p/ed3590dd/dbb44aed2e738bd4c1841401ad8b87d6277ff95d.webp"
ACTIVE_ROOT: Path = Path(__file__).resolve().parent.parent
MERMAID_SVGS: dict[str, str] = {}


def _variant_url(url: str, suffix: str) -> str:
    if not url or not url.startswith("/"):
        return url
    rel = url.lstrip("/")
    p = ACTIVE_ROOT / rel
    cand = p.with_name(f"{p.stem}-{suffix}.webp")
    if cand.is_file():
        return "/" + cand.relative_to(ACTIVE_ROOT).as_posix()
    return url


def card_image_url(url: str) -> str:
    return _variant_url(url, "card")


def thumb_image_url(url: str) -> str:
    return _variant_url(url, "thumb")


def web_image_url(url: str) -> str:
    return _variant_url(url, "web")
HEADINGS = [
    "基本资料",
    "研制背景与时间线",
    "总体布局与设计特点",
    "动力系统",
    "主要型号与改型",
    "优势与局限",
    "三维外形示意",
    "飞机参数对比",
    "尺寸图表",
    "工程关系图",
    "参考资料与图片许可",
]
IDENTIFICATION_HEADINGS = [
    "本期盘点对象与核心结论",
    "三秒肉眼识别流程",
    "分部位特征对比矩阵",
    "逐型看图拆解",
    "常见混淆陷阱与进阶辨别",
    "尺寸与外观比例对比",
    "实战速认自测",
    "参考资料与图片许可",
]


def is_identification_post(post: dict) -> bool:
    return post.get("articleType") == "identification"
OLD_POSTS = [
    {
        "postId": "ed3590dd",
        "nameZh": "欧洲直升机",
        "date": "2022-03-15",
        "heroImage": OLD_HERO,
        "category": "飞机资料整理",
        "categoryUrl": CATEGORY_URL,
        "tagName": "航空",
        "tagUrl": TAG_URL,
        "summary": "欧洲主要直升机型号与技术特点整理。",
    },
]
REMOVED_POST_IDS = ("330e82f5", "4a17b156", "3694e76f")


def esc(value: object) -> str:
    return html.escape(str(value), quote=True)


def github_contributions_card() -> str:
    return (
        '<!-- GITHUB_CONTRIBUTIONS_START -->'
        f'<section class="recent-post-item github-calendar-card" id="github-contributions" '
        f'data-user="{GITHUB_USERNAME}" data-api="{esc(GITHUB_CONTRIBUTIONS_API)}" '
        'aria-labelledby="github-contributions-title">'
        '<div class="github-calendar-header">'
        '<div><h2 id="github-contributions-title"><i class="fab fa-github" aria-hidden="true"></i> GitHub 贡献日历</h2>'
        f'<p>记录 <a href="https://github.com/{GITHUB_USERNAME}" target="_blank" rel="noopener noreferrer">@{GITHUB_USERNAME}</a> 过去一年的公开贡献</p></div>'
        f'<a class="github-calendar-profile" href="https://github.com/{GITHUB_USERNAME}" target="_blank" rel="noopener noreferrer" aria-label="访问 {GITHUB_USERNAME} 的 GitHub 主页">查看主页 <i class="fas fa-external-link-alt" aria-hidden="true"></i></a>'
        '</div>'
        '<div class="github-calendar-summary" id="github-calendar-summary" aria-live="polite">正在加载贡献数据…</div>'
        '<div class="github-calendar-scroll" tabindex="0" aria-label="GitHub 过去一年贡献热力图，可横向滚动">'
        '<div class="github-calendar-months" id="github-calendar-months" aria-hidden="true"></div>'
        '<div class="github-calendar-grid" id="github-calendar-grid" role="img" aria-label="GitHub 贡献日历"></div>'
        '</div>'
        '<div class="github-calendar-footer">'
        '<span id="github-calendar-status">数据来自公开 GitHub 贡献记录</span>'
        '<span class="github-calendar-legend" aria-label="贡献强度：少到多">少 '
        '<i data-level="0"></i><i data-level="1"></i><i data-level="2"></i><i data-level="3"></i><i data-level="4"></i> 多</span>'
        '</div>'
        '</section>'
        '<!-- GITHUB_CONTRIBUTIONS_END -->'
    )


def random_aircraft_card(profiles: list[dict]) -> str:
    choices = [
        {"title": profile["nameZh"], "url": post_url(profile)}
        for profile in sorted(profiles, key=lambda item: item["date"], reverse=True)
    ]
    payload = esc(json.dumps(choices, ensure_ascii=False, separators=(",", ":")))
    return (
        '<!-- RANDOM_AIRCRAFT_START -->'
        '<section class="recent-post-item random-aircraft-card" id="random-aircraft" aria-labelledby="random-aircraft-title">'
        '<div class="random-aircraft-copy"><span class="random-aircraft-kicker">AIRCRAFT SHUFFLE</span>'
        '<h2 id="random-aircraft-title"><i class="fas fa-random" aria-hidden="true"></i> 随机看一架飞机</h2>'
        '<p>从已经整理的飞机文章中随机选择一篇；首页不会加载模型、图表或工程图脚本。</p></div>'
        f'<button type="button" class="random-aircraft-button" data-aircraft-choices="{payload}">'
        '<span>开始随机</span><i class="fas fa-plane-departure" aria-hidden="true"></i></button>'
        '<p class="random-aircraft-status" role="status" aria-live="polite">点击后直接前往随机文章。</p>'
        '</section>'
        '<!-- RANDOM_AIRCRAFT_END -->'
    )


def remove_legacy_gitcalendar(text: str) -> str:
    patterns = [
        r'<link[^>]+(?:hexo-filter-gitcalendar|gitcalendar\.css)[^>]*>',
        r'<script[^>]+(?:hexo-filter-gitcalendar|gitcalendar\.js)[^>]*></script>',
        r'<script data-pjax>\s*function gitcalendar_injector_config\(\).*?</script>',
        r'<scscrip[^>]+/js/githubcalendar\.js[^>]*></script>',
        r'<script[^>]+/js/githubcalendar\.js[^>]*></script>',
    ]
    for pattern in patterns:
        text = re.sub(pattern, "", text, flags=re.S | re.I)
    return text


def post_url(post: dict) -> str:
    return f"/p/{post['postId']}.html"


def post_title(post: dict) -> str:
    return post.get("title") or post["nameZh"]


def post_category(post: dict) -> str:
    return post.get("categoryName") or post.get("category", "")


def post_category_url(post: dict) -> str:
    if post.get("categoryUrl"):
        return post["categoryUrl"]
    if post_category(post) == "飞机资料整理":
        return CATEGORY_URL
    if post_category(post) == "code记录":
        return CODE_CATEGORY_URL
    return ""


def post_tag(post: dict) -> str:
    return post.get("tagName", "")


def post_tag_url(post: dict) -> str:
    return post.get("tagUrl", "")


def normalize_aircraft(profile: dict) -> dict:
    profile["title"] = profile.get("title") or profile["nameZh"]
    profile["categoryName"] = "飞机资料整理"
    profile["categoryUrl"] = CATEGORY_URL
    profile["tagName"] = "航空"
    profile["tagUrl"] = TAG_URL
    if is_identification_post(profile):
        profile["headings"] = [
            {"id": title, "title": title} for title in IDENTIFICATION_HEADINGS
        ]
    return profile


def updated_date(post: dict) -> str:
    return post.get("updated") or post["date"]


def normalize_weekly(post: dict) -> dict:
    post["nameZh"] = post["title"]
    post["nameEn"] = post.get("subtitle", "")
    post["categoryName"] = WEEKLY_CATEGORY
    post["categoryUrl"] = WEEKLY_CATEGORY_URL
    post["tagName"] = WEEKLY_TAG
    post["tagUrl"] = WEEKLY_TAG_URL
    return post


def normalize_aeroengine(post: dict) -> dict:
    post["nameZh"] = post["title"]
    post["nameEn"] = post.get("subtitle", "")
    post["categoryName"] = AEROENGINE_CATEGORY
    post["categoryUrl"] = AEROENGINE_CATEGORY_URL
    post["tagName"] = AEROENGINE_TAG
    post["tagUrl"] = AEROENGINE_TAG_URL
    return post


def import_archive(root: Path, data_path: Path) -> list[dict]:
    source_path = root / "aircraft" / "data" / "aircraft.json"
    if not source_path.is_file():
        raise FileNotFoundError(f"Missing migration source: {source_path}")
    profiles = json.loads(source_path.read_text(encoding="utf-8"))
    for profile in profiles:
        post_id = POST_IDS[profile["slug"]]
        profile["postId"] = post_id
        profile.pop("pdf", None)
        source_hero = root / profile["heroImage"].lstrip("/")
        asset_dir = root / "p" / post_id
        asset_dir.mkdir(parents=True, exist_ok=True)
        copied: dict[str, str] = {}
        for photo in profile["photos"]:
            source = root / photo["src"].lstrip("/")
            target = asset_dir / source.name
            shutil.copy2(source, target)
            public_path = f"/p/{post_id}/{source.name}"
            copied[str(source.resolve())] = public_path
            photo["src"] = public_path
        hero_target = copied.get(str(source_hero.resolve()))
        if not hero_target:
            hero_target = f"/p/{post_id}/{source_hero.name}"
            shutil.copy2(source_hero, root / hero_target.lstrip("/"))
        profile["heroImage"] = hero_target
    data_path.parent.mkdir(parents=True, exist_ok=True)
    data_path.write_text(
        json.dumps(profiles, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    return profiles


def heading(title: str) -> str:
    return f'<h2 id="{esc(title)}"><a href="#{esc(title)}" class="headerlink" title="{esc(title)}"></a>{esc(title)}</h2>'


def render_photo(photo: dict) -> str:
    orig_src = photo["src"]
    web_src = web_image_url(orig_src)
    return (
        f'<p><a href="{esc(orig_src)}" data-fancybox="gallery" data-caption="{esc(photo["caption"])}" data-thumb="{esc(web_src)}">'
        f'<img src="{esc(web_src)}" loading="lazy" decoding="async" alt="{esc(photo["alt"])}"></a></p>'
        f'<center style="font-size:13px;color:#666;line-height:1.8">{esc(photo["caption"])}<br>'
        f'摄影 / 作者：{esc(photo["credit"])}；'
        f'<a target="_blank" rel="noopener" href="{esc(photo["sourceUrl"])}">原始来源</a>；'
        f'<a target="_blank" rel="noopener license" href="{esc(photo["licenseUrl"])}">{esc(photo["license"])}</a></center>'
    )


def render_model_widget(profile: dict) -> str:
    model = profile["model"]
    if model.get("kind") == "unavailable":
        poster_src = web_image_url(model["poster"])
        return (
            '<section class="aircraft-widget aircraft-model-card" data-aircraft-model-unavailable>'
            '<div class="aircraft-widget-heading"><div><span class="aircraft-widget-kicker">3D QA FALLBACK</span>'
            f'<h3>{esc(profile["nameZh"])}：暂无可验证模型</h3></div><span class="aircraft-widget-badge">保留静态照片</span></div>'
            '<div class="aircraft-model-poster">'
            f'<img src="{esc(poster_src)}" loading="lazy" decoding="async" alt="{esc(profile["nameZh"])}三维模型缺席时的静态全机照片">'
            '</div><p class="aircraft-widget-status" role="status">未下载 GLB，也未初始化 WebGL。</p>'
            f'<p id="aircraft-model-note" class="aircraft-model-note"><strong>暂无可验证模型。</strong> {esc(model["note"])}</p>'
            f'<p class="aircraft-model-credit">质检方法：<a target="_blank" rel="noopener" href="{esc(model["sourceUrl"])}">{esc(model["method"])}</a>；'
            f'输入照片：{esc(model["inputCredit"])}（<a target="_blank" rel="noopener" href="{esc(model["inputSourceUrl"])}">原始来源</a>，'
            f'<a target="_blank" rel="noopener license" href="{esc(model["licenseUrl"])}">{esc(model["license"])}</a>）。</p>'
            '</section>'
        )
    reconstruction_credit = ""
    if model.get("kind") in {"triposr-image-reconstruction", "triposg-image-reconstruction"}:
        reconstruction_credit = (
            f'<br>输入照片：{esc(model["inputCredit"])}（'
            f'<a target="_blank" rel="noopener" href="{esc(model["inputSourceUrl"])}">原始来源</a>）；'
            f'重建引擎：<a target="_blank" rel="noopener" href="{esc(model["engineUrl"])}">{esc(model["engine"])}</a> '
            f'（{esc(model["engineLicense"])}）。'
        )
    poster_src = web_image_url(model["poster"])
    return (
        '<section class="aircraft-widget aircraft-model-card" data-aircraft-model>'
        '<div class="aircraft-widget-heading"><div><span class="aircraft-widget-kicker">ON-DEMAND 3D</span>'
        f'<h3>{esc(profile["nameZh"])}轻量三维外形</h3></div><span class="aircraft-widget-badge">点击后下载 GLB</span></div>'
        '<div class="aircraft-model-poster">'
        f'<img src="{esc(poster_src)}" loading="lazy" decoding="async" alt="{esc(profile["nameZh"])}三维模型加载前的静态预览">'
        f'<button class="aircraft-model-load" type="button" data-model-src="{esc(model["src"])}" data-model-title="{esc(profile["nameZh"])}" aria-describedby="aircraft-model-note">'
        '<i class="fas fa-cube" aria-hidden="true"></i><span>加载三维模型</span><small>仅在点击后初始化 WebGL</small></button>'
        '</div><div class="aircraft-model-host" hidden></div>'
        '<p class="aircraft-widget-status" role="status" aria-live="polite">当前显示静态预览，尚未下载模型。</p>'
        f'<p id="aircraft-model-note" class="aircraft-model-note"><strong>精度声明：非工程模型。</strong> {esc(model["note"])}</p>'
        f'<p class="aircraft-model-credit">建模：{esc(model["author"])}；<a target="_blank" rel="noopener" href="{esc(model["sourceUrl"])}">生成方法</a>；'
        f'<a target="_blank" rel="noopener license" href="{esc(model["licenseUrl"])}">{esc(model["license"])}</a>。{reconstruction_credit}</p>'
        '<noscript><p class="aircraft-widget-fallback">浏览器未启用 JavaScript，已保留静态预览与文字说明。</p></noscript>'
        '</section>'
    )


def render_comparison_widget(profile: dict) -> str:
    metrics = profile["metrics"]
    fallback_rows = [
        ("首飞年份", str(metrics["firstFlightYear"])),
        ("长度", f'{metrics["lengthM"]:g} m'),
        ("翼展", f'{metrics["wingspanM"]:g} m'),
        ("最大起飞重量", f'{metrics["maxTakeoffWeightT"]:g} t'),
        ("速度公开口径", metrics["speedLabel"]),
        ("航程公开口径", metrics["rangeLabel"]),
    ]
    fallback = "".join(f"<tr><th>{esc(label)}</th><td colspan=\"2\">{esc(value)}</td></tr>" for label, value in fallback_rows)
    return (
        f'<section class="aircraft-widget aircraft-comparison" data-aircraft-comparison data-current-slug="{esc(profile["slug"])}" data-source="/data/aircraft-comparison.json">'
        '<div class="aircraft-widget-heading"><div><span class="aircraft-widget-kicker">LOCAL JSON</span><h3>飞机参数对比器</h3></div><span class="aircraft-widget-badge">不进入首页首屏</span></div>'
        '<div class="aircraft-comparison-controls"><label>飞机 A<select data-compare-a aria-label="选择第一款飞机"></select></label>'
        '<label>飞机 B<select data-compare-b aria-label="选择第二款飞机"></select></label></div>'
        '<div class="aircraft-table-scroll"><table><thead><tr><th>参数</th><th>当前文章公开口径</th><th data-compare-heading>对比机型</th></tr></thead>'
        f'<tbody data-compare-body>{fallback}</tbody></table></div>'
        '<p class="aircraft-widget-status" role="status" aria-live="polite">进入本区域后才读取本地对比数据；若加载失败，上表仍保留当前机型资料。</p>'
        '</section>'
    )


def render_chart_widget(profile: dict) -> str:
    metrics = profile["metrics"]
    payload = json.dumps(
        {
            "title": f'{profile["nameZh"]}总体尺寸',
            "labels": ["长度", "翼展"],
            "values": [metrics["lengthM"], metrics["wingspanM"]],
        },
        ensure_ascii=False,
        separators=(",", ":"),
    )
    return (
        f'<section class="aircraft-widget aircraft-chart" data-aircraft-chart data-chart="{esc(payload)}">'
        '<div class="aircraft-widget-heading"><div><span class="aircraft-widget-kicker">LAZY CHART.JS</span><h3>总体尺寸图表</h3></div><span class="aircraft-widget-badge">进入视口后加载</span></div>'
        '<div class="aircraft-chart-stage"><canvas aria-label="飞机长度与翼展柱状图" role="img"></canvas></div>'
        '<table class="aircraft-chart-fallback"><thead><tr><th>长度</th><th>翼展</th></tr></thead>'
        f'<tbody><tr><td>{metrics["lengthM"]:g} m</td><td>{metrics["wingspanM"]:g} m</td></tr></tbody></table>'
        '<p class="aircraft-widget-status" role="status" aria-live="polite">图表尚未加载；下方表格始终提供相同数值。</p>'
        '</section>'
    )


def render_mermaid_widget(profile: dict, include_svg: bool = True) -> str:
    nodes = profile["diagram"]
    diagram_lines = ["flowchart LR"] + [
        f'  N{index}["{str(node).replace(chr(34), chr(39))}"] --> N{index + 1}["{str(nodes[index + 1]).replace(chr(34), chr(39))}"]'
        for index, node in enumerate(nodes[:-1])
    ]
    fallback = "".join(f"<li>{esc(node)}</li>" for node in nodes)
    svg = MERMAID_SVGS.get(profile["slug"], "") if include_svg else ""
    if svg:
        return (
            '<section class="aircraft-widget aircraft-mermaid is-rendered" data-aircraft-mermaid>'
            '<div class="aircraft-widget-heading"><div><span class="aircraft-widget-kicker">STATIC SVG</span><h3>工程关系图</h3></div><span class="aircraft-widget-badge">构建期预渲染</span></div>'
            f'<pre class="aircraft-mermaid-source" hidden>{esc(chr(10).join(diagram_lines))}</pre>'
            f'<div class="aircraft-mermaid-output" aria-label="{esc(profile["nameZh"])}工程关系图">{svg}</div>'
            f'<ol class="aircraft-mermaid-fallback">{fallback}</ol>'
            '<p class="aircraft-widget-status" role="status" aria-live="polite">工程关系图已在构建期预渲染为静态 SVG（零脚本开销；若缺失则进入视口后渲染）。</p>'
            '</section>'
        )
    return (
        '<section class="aircraft-widget aircraft-mermaid" data-aircraft-mermaid>'
        '<div class="aircraft-widget-heading"><div><span class="aircraft-widget-kicker">LAZY MERMAID</span><h3>工程关系图</h3></div><span class="aircraft-widget-badge">进入视口后渲染</span></div>'
        f'<pre class="aircraft-mermaid-source" hidden>{esc(chr(10).join(diagram_lines))}</pre><div class="aircraft-mermaid-output" aria-label="{esc(profile["nameZh"])}工程关系图"></div>'
        f'<ol class="aircraft-mermaid-fallback">{fallback}</ol>'
        '<p class="aircraft-widget-status" role="status" aria-live="polite">图形尚未渲染；上方文字链路可独立阅读。</p>'
        '</section>'
    )


def render_article(profile: dict, include_mermaid_svg: bool = True) -> str:
    facts = "".join(
        f'<tr><th>{esc(item["label"])}</th><td>{esc(item["value"])}'
        + (f'<br><small>{esc(item["note"])}</small>' if item.get("note") else "")
        + "</td></tr>"
        for item in profile["facts"]
    )
    timeline = "".join(
        f'<li><strong>{esc(item["year"])}</strong>：{esc(item["event"])}</li>'
        for item in profile["timeline"]
    )
    design = "".join(f"<li>{esc(item)}</li>" for item in profile["designPoints"])
    variants = "".join(
        f'<tr><th>{esc(item["name"])}</th><td>{esc(item["description"])}</td></tr>'
        for item in profile["variants"]
    )
    strengths = "".join(f"<li>{esc(item)}</li>" for item in profile["strengths"])
    limits = "".join(f"<li>{esc(item)}</li>" for item in profile["limits"])
    sources = "".join(
        f'<li><a target="_blank" rel="noopener" href="{esc(item["url"])}">{esc(item["label"])}</a></li>'
        for item in profile["sources"]
    )
    license_rows = "".join(
        f'<tr><td>{index}</td><td>{esc(photo["caption"])}</td><td>{esc(photo["credit"])}</td>'
        f'<td><a target="_blank" rel="noopener" href="{esc(photo["sourceUrl"])}">来源</a> / '
        f'<a target="_blank" rel="noopener license" href="{esc(photo["licenseUrl"])}">{esc(photo["license"])}</a></td></tr>'
        for index, photo in enumerate(profile["photos"], start=1)
    )

    parts = [
        f'<p>&emsp;&emsp;{esc(profile["summary"])}</p>',
        f'<blockquote><p>{esc(profile["statement"])}</p></blockquote>',
        render_photo(profile["photos"][0]),
        heading("基本资料"),
        '<table><thead><tr><th>项目</th><th>公开资料口径</th></tr></thead><tbody>' + facts + "</tbody></table>",
        f'<p>英文名称：<strong>{esc(profile["nameEn"])}</strong>；国家 / 地区：{esc(profile["nation"])}；类别：{esc(profile["category"])}；年代：{esc(profile["era"])}；当前状态：{esc(profile["status"])}。</p>',
        heading("研制背景与时间线"),
        '<p>&emsp;&emsp;下列节点用于说明该机从研制、首飞到运营或服役演进的主要脉络。不同来源日期口径存在差异时，以原始资料定义为准。</p>',
        f"<ul>{timeline}</ul>",
        heading("总体布局与设计特点"),
        f"<ul>{design}</ul>",
    ]
    if len(profile["photos"]) > 1:
        parts.append(render_photo(profile["photos"][1]))
    parts += [
        heading("动力系统"),
        f'<p>&emsp;&emsp;{esc(profile["power"])}</p>',
    ]
    if len(profile["photos"]) > 2:
        parts.append(render_photo(profile["photos"][2]))
    parts += [
        heading("主要型号与改型"),
        '<table><thead><tr><th>型号 / 称呼</th><th>定位与说明</th></tr></thead><tbody>' + variants + "</tbody></table>",
    ]
    if len(profile["photos"]) > 3:
        parts.extend(render_photo(photo) for photo in profile["photos"][3:])
    parts += [
        heading("优势与局限"),
        "<h3>主要优势</h3>",
        f"<ul>{strengths}</ul>",
        "<h3>局限与公开资料不足</h3>",
        f"<ul>{limits}</ul>",
        heading("三维外形示意"),
        render_model_widget(profile),
        heading("飞机参数对比"),
        render_comparison_widget(profile),
        heading("尺寸图表"),
        render_chart_widget(profile),
        heading("工程关系图"),
        render_mermaid_widget(profile, include_svg=include_mermaid_svg),
        heading("参考资料与图片许可"),
        '<p>主要参考资料均为可点击链接：</p>',
        f"<ol>{sources}</ol>",
        '<h3>图片来源与许可</h3>',
        '<table><thead><tr><th>图</th><th>内容</th><th>摄影 / 作者</th><th>来源与许可</th></tr></thead><tbody>' + license_rows + "</tbody></table>",
        '<p><small>本文依据公开资料整理。涉及不同型号、批次、运营条件或统计口径的数值，不应脱离来源条件直接比较。</small></p>',
    ]
    return "".join(parts)


def render_identification_mermaid_widget(guide: dict, include_svg: bool = True) -> str:
    tree = guide["decisionTree"]
    mermaid_src = str(tree["mermaid"]).strip()
    steps = tree.get("steps") or []
    fallback = "".join(f"<li>{esc(step)}</li>" for step in steps)
    svg = MERMAID_SVGS.get(guide["slug"], "") if include_svg else ""
    if svg:
        return (
            '<section class="aircraft-widget aircraft-mermaid spotter-decision-tree is-rendered" data-aircraft-mermaid>'
            '<div class="aircraft-widget-heading"><div><span class="aircraft-widget-kicker">STATIC SVG · SPOTTER FLOW</span>'
            '<h3>三秒肉眼识别决策树</h3></div><span class="aircraft-widget-badge">构建期预渲染</span></div>'
            f'<pre class="aircraft-mermaid-source" hidden>{esc(mermaid_src)}</pre>'
            f'<div class="aircraft-mermaid-output" aria-label="{esc(guide["nameZh"])}肉眼识别流程图">{svg}</div>'
            f'<ol class="aircraft-mermaid-fallback">{fallback}</ol>'
            '<p class="aircraft-widget-status" role="status" aria-live="polite">识别决策树已在构建期预渲染为静态 SVG（零脚本开销；若缺失则进入视口后渲染）。</p>'
            '</section>'
        )
    return (
        '<section class="aircraft-widget aircraft-mermaid spotter-decision-tree" data-aircraft-mermaid>'
        '<div class="aircraft-widget-heading"><div><span class="aircraft-widget-kicker">LAZY MERMAID · SPOTTER FLOW</span>'
        '<h3>三秒肉眼识别决策树</h3></div><span class="aircraft-widget-badge">进入视口后渲染</span></div>'
        f'<pre class="aircraft-mermaid-source" hidden>{esc(mermaid_src)}</pre>'
        f'<div class="aircraft-mermaid-output" aria-label="{esc(guide["nameZh"])}肉眼识别流程图"></div>'
        f'<ol class="aircraft-mermaid-fallback">{fallback}</ol>'
        '<p class="aircraft-widget-status" role="status" aria-live="polite">识别流程图尚未渲染；上方文字步骤可独立阅读。</p>'
        '</section>'
    )


def render_identification_chart_widget(guide: dict) -> str:
    models = guide["comparedModels"]
    labels = [m["nameZh"] for m in models]
    datasets = [
        {"label": "机长 (m)", "data": [m["metrics"]["lengthM"] for m in models]},
        {"label": "翼展 (m)", "data": [m["metrics"]["wingspanM"] for m in models]},
    ]
    has_height = all(m.get("metrics", {}).get("heightM") is not None for m in models)
    if has_height:
        datasets.append({"label": "机高 (m)", "data": [m["metrics"]["heightM"] for m in models]})
    payload = json.dumps(
        {
            "title": f'{guide["nameZh"]}：关键外形尺寸对比',
            "labels": labels,
            "datasets": datasets,
        },
        ensure_ascii=False,
        separators=(",", ":"),
    )
    height_th = "<th>机高</th>" if has_height else ""
    rows = []
    for m in models:
        metrics = m["metrics"]
        height_td = f'<td>{metrics["heightM"]:g} m</td>' if has_height else ""
        note_td = esc(metrics.get("note", ""))
        rows.append(
            f'<tr><th>{esc(m["nameZh"])}</th><td>{metrics["lengthM"]:g} m</td>'
            f'<td>{metrics["wingspanM"]:g} m</td>{height_td}<td>{note_td}</td></tr>'
        )
    return (
        f'<section class="aircraft-widget aircraft-chart" data-aircraft-chart data-chart="{esc(payload)}">'
        '<div class="aircraft-widget-heading"><div><span class="aircraft-widget-kicker">LAZY CHART.JS · SCALE COMPARE</span>'
        '<h3>多机型外观尺寸柱状图</h3></div><span class="aircraft-widget-badge">进入视口后加载</span></div>'
        '<div class="aircraft-chart-stage"><canvas aria-label="多机型机长与翼展尺寸对比柱状图" role="img"></canvas></div>'
        f'<div class="aircraft-table-scroll"><table class="aircraft-chart-fallback"><thead><tr><th>机型</th><th>机长</th><th>翼展</th>{height_th}<th>参考构型与口径</th></tr></thead>'
        f'<tbody>{"".join(rows)}</tbody></table></div>'
        '<p class="aircraft-widget-status" role="status" aria-live="polite">图表尚未加载；下方表格始终提供相同数值与构型口径。</p>'
        '</section>'
    )


def _matrix_cell_value(row_values: object, model: dict, index: int) -> str:
    if isinstance(row_values, dict):
        for key in (model.get("slug"), model.get("nameZh"), model.get("nameEn")):
            if key and key in row_values:
                return str(row_values[key])
        return ""
    if isinstance(row_values, list) and index < len(row_values):
        return str(row_values[index])
    return ""


def render_identification_article(
    guide: dict,
    profile_lookup: dict[str, dict] | None = None,
    include_mermaid_svg: bool = True,
) -> str:
    lookup = profile_lookup or {}
    models = guide["comparedModels"]
    photos = guide["photos"]
    referenced_photo_indices: set[int] = set()
    for m in models:
        for idx in m.get("photoIndices") or []:
            if isinstance(idx, int) and 0 <= idx < len(photos):
                referenced_photo_indices.add(idx)
    unreferenced_photos = [
        photo for idx, photo in enumerate(photos) if idx not in referenced_photo_indices
    ]

    tell_cards = []
    for m in models:
        linked = lookup.get(m.get("profileSlug") or m.get("slug", ""))
        link_html = ""
        if linked:
            link_html = (
                f'<a class="spotter-profile-link" href="{post_url(linked)}">'
                f'查看单机深度档案 <i class="fas fa-arrow-right" aria-hidden="true"></i></a>'
            )
        tell_cards.append(
            '<article class="spotter-tell-card">'
            f'<div class="spotter-tell-head"><h3>{esc(m["nameZh"])}</h3>'
            f'<span class="spotter-tell-en">{esc(m.get("nameEn", ""))}</span></div>'
            f'<p class="spotter-tell-line"><strong>一秒锁定：</strong>{esc(m["oneLineTell"])}</p>'
            f'{link_html}'
            '</article>'
        )

    matrix_headers = "".join(f'<th>{esc(m["nameZh"])}</th>' for m in models)
    matrix_rows = []
    for row in guide["featureMatrix"]:
        imp = str(row.get("importance", "标志性")).strip()
        is_subtle = "细微" in imp or "进阶" in imp
        badge_cls = "is-subtle" if is_subtle else "is-signature"
        cells = "".join(
            f'<td>{esc(_matrix_cell_value(row.get("values"), m, idx))}</td>'
            for idx, m in enumerate(models)
        )
        matrix_rows.append(
            f'<tr><th>{esc(row["part"])}</th>'
            f'<td><span class="spotter-badge {badge_cls}">{esc(imp)}</span></td>'
            f'{cells}</tr>'
        )

    model_breakdowns = []
    for m in models:
        linked = lookup.get(m.get("profileSlug") or m.get("slug", ""))
        link_html = ""
        if linked:
            link_html = (
                f'<a class="spotter-profile-link" href="{post_url(linked)}">'
                f'<i class="fas fa-plane" aria-hidden="true"></i> 延伸阅读：{esc(linked["nameZh"])} 单机档案</a>'
            )
        model_photos_html = "".join(
            render_photo(photos[idx])
            for idx in (m.get("photoIndices") or [])
            if isinstance(idx, int) and 0 <= idx < len(photos)
        )
        sig_items = "".join(f'<li>{esc(item)}</li>' for item in m.get("signatureCues", []))
        sub_items = "".join(f'<li>{esc(item)}</li>' for item in m.get("subtleCues", []))
        look_for = (
            f'<div class="spotter-lookfor"><i class="fas fa-eye" aria-hidden="true"></i> '
            f'<strong>本图实看重点：</strong>{esc(m["photoLookFor"])}</div>'
            if m.get("photoLookFor")
            else ""
        )
        model_breakdowns.append(
            '<section class="spotter-model-card">'
            '<div class="spotter-model-header">'
            f'<div><h3>{esc(m["nameZh"])}</h3><span class="spotter-model-en">{esc(m.get("nameEn", ""))}</span></div>'
            f'{link_html}'
            '</div>'
            f'{model_photos_html}'
            f'{look_for}'
            '<div class="spotter-cue-grid">'
            '<div class="spotter-cue-col is-signature">'
            '<h4><span class="spotter-badge is-signature">标志性</span> 一眼锁定硬特征</h4>'
            f'<ul>{sig_items}</ul>'
            '</div>'
            '<div class="spotter-cue-col is-subtle">'
            '<h4><span class="spotter-badge is-subtle">细微</span> 细节与近距/仰视辨别</h4>'
            f'<ul>{sub_items}</ul>'
            '</div>'
            '</div>'
            '</section>'
        )

    pitfalls_html = "".join(
        '<div class="spotter-pitfall-card">'
        f'<h3><i class="fas fa-exclamation-triangle" aria-hidden="true"></i> {esc(item["title"])}</h3>'
        f'<p>{esc(item["detail"])}</p>'
        '</div>'
        for item in guide["pitfalls"]
    )

    quizzes_html = "".join(
        '<details class="spotter-quiz-card">'
        f'<summary><span class="spotter-quiz-tag">速认题 {index}</span>'
        f'<span class="spotter-quiz-q">{esc(item["scenario"])}</span>'
        '<span class="spotter-quiz-hint">展开答案</span></summary>'
        '<div class="spotter-quiz-answer">'
        f'<p><i class="fas fa-check-circle" aria-hidden="true"></i> <strong>参考判断：</strong>{esc(item["answer"])}</p>'
        f'<p>{esc(item["explanation"])}</p>'
        '</div>'
        '</details>'
        for index, item in enumerate(guide["quizzes"], start=1)
    )

    sources = "".join(
        f'<li><a target="_blank" rel="noopener" href="{esc(item["url"])}">{esc(item["label"])}</a></li>'
        for item in guide["sources"]
    )
    license_rows = "".join(
        f'<tr><td>{index}</td><td>{esc(photo["caption"])}</td><td>{esc(photo["credit"])}</td>'
        f'<td><a target="_blank" rel="noopener" href="{esc(photo["sourceUrl"])}">来源</a> / '
        f'<a target="_blank" rel="noopener license" href="{esc(photo["licenseUrl"])}">{esc(photo["license"])}</a></td></tr>'
        for index, photo in enumerate(photos, start=1)
    )

    parts = [
        f'<p class="spotter-eyebrow">{esc(guide.get("eyebrow", "飞机资料整理 · 机型识别特辑"))}</p>',
        f'<p>&emsp;&emsp;{esc(guide["summary"])}</p>',
        f'<blockquote><p>{esc(guide["statement"])}</p></blockquote>',
    ]
    for lead_photo in unreferenced_photos:
        parts.append(render_photo(lead_photo))
    parts += [
        heading("本期盘点对象与核心结论"),
        f'<p>英文主题：<strong>{esc(guide["nameEn"])}</strong>；覆盖范围：{esc(guide["nation"])}；专题类型：{esc(guide["category"])}。</p>',
        f'<div class="spotter-tells-grid">{"".join(tell_cards)}</div>',
        heading("三秒肉眼识别流程"),
        '<p>&emsp;&emsp;在机场廊桥、停机坪或仰视起降航线时，先抓最不容易被涂装和视角干扰的几何硬特征，再逐级排查细节：</p>',
        render_identification_mermaid_widget(guide, include_svg=include_mermaid_svg),
        heading("分部位特征对比矩阵"),
        '<p>&emsp;&emsp;下表按观察部位拆解各机型差异，明确标出“<strong>标志性</strong>”（远距离即可锁定）与“<strong>细微</strong>”（同族改型或遮挡视角时的复核依据）两类特征：</p>',
        f'<div class="aircraft-table-scroll"><table class="spotter-matrix"><thead><tr><th>观察部位</th><th>区分度</th>{matrix_headers}</tr></thead><tbody>{"".join(matrix_rows)}</tbody></table></div>',
        heading("逐型看图拆解"),
        '<p>&emsp;&emsp;结合授权实拍图逐一对照“标志性特征”与“细微特征”，建议先看标注部位再回头核对全机比例：</p>',
        "".join(model_breakdowns),
        heading("常见混淆陷阱与进阶辨别"),
        '<p>&emsp;&emsp;实际看机时最容易误判的往往不是基础构型，而是后期改装件（如后装小翼）、特殊航司涂装（如“假墨镜”黑框）以及仰视/夜间光线条件：</p>',
        f'<div class="spotter-pitfall-list">{pitfalls_html}</div>',
        heading("尺寸与外观比例对比"),
        '<p>&emsp;&emsp;同一家族不同子型或不同厂商竞品在机身长细比、翼展与尾翼高度上往往存在直观比例差；所有数值均标明参考构型与官方口径：</p>',
        render_identification_chart_widget(guide),
        heading("实战速认自测"),
        '<p>&emsp;&emsp;合上对比表，按下面的真实看机场景试着自己判断机型，再点击展开核对解析：</p>',
        f'<div class="spotter-quiz-list">{quizzes_html}</div>',
        heading("参考资料与图片许可"),
        '<p>主要参考资料均为可点击链接：</p>',
        f"<ol>{sources}</ol>",
        '<h3>图片来源与许可</h3>',
        '<table><thead><tr><th>图</th><th>内容</th><th>摄影 / 作者</th><th>来源与许可</th></tr></thead><tbody>' + license_rows + "</tbody></table>",
        '<p><small>本文依据制造商机场规划手册（ACAP）、FAA/EASA 型号合格证数据单（TCDS）及公开航空资料整理。部分特征可能因航司选装构型、后期改装（如后装小翼）或批次差异而有所不同。</small></p>',
    ]
    return "".join(parts)


def render_aircraft_entry(
    profile: dict,
    profile_lookup: dict[str, dict] | None = None,
    include_mermaid_svg: bool = True,
) -> str:
    if is_identification_post(profile):
        return render_identification_article(
            profile,
            profile_lookup=profile_lookup,
            include_mermaid_svg=include_mermaid_svg,
        )
    return render_article(profile, include_mermaid_svg=include_mermaid_svg)


def render_toc(post: dict) -> str:
    items = []
    headings = post.get("headings") or [{"id": title, "title": title} for title in HEADINGS]
    for index, item in enumerate(headings, start=1):
        title = item["title"]
        heading_id = item.get("id", title)
        items.append(
            f'<li class="toc-item toc-level-2"><a class="toc-link" href="#{quote(heading_id, safe="")}">'
            f'<span class="toc-number">{index}.</span> <span class="toc-text">{esc(title)}</span></a></li>'
        )
    return '<ol class="toc">' + "".join(items) + "</ol>"


def render_post_info(profile: dict, article: str) -> str:
    published = f"{profile['date']}T01:00:00.000Z"
    modified_date = updated_date(profile)
    modified = f"{modified_date}T01:00:00.000Z"
    text_length = len(re.sub(r"<[^>]+>", "", article))
    count = f"{text_length / 1000:.1f}k" if text_length >= 1000 else str(text_length)
    minutes = max(1, math.ceil(text_length / 430))
    title = post_title(profile)
    return f"""<h1 class="post-title">{esc(title)}</h1><div id="post-meta"><div class="meta-firstline"><span class="post-meta-date"><i class="far fa-calendar-alt fa-fw post-meta-icon"></i><span class="post-meta-label">发表于</span><time class="post-meta-date-created" datetime="{published}" title="发表于 {esc(profile['date'])} 09:00:00">{esc(profile['date'])}</time><span class="post-meta-separator">|</span><i class="fas fa-history fa-fw post-meta-icon"></i><span class="post-meta-label">更新于</span><time class="post-meta-date-updated" datetime="{modified}" title="更新于 {esc(modified_date)} 09:00:00">{esc(modified_date)}</time></span><span class="post-meta-categories"><span class="post-meta-separator">|</span><i class="fas fa-inbox fa-fw post-meta-icon"></i><a class="post-meta-categories" href="{post_category_url(profile)}">{esc(post_category(profile))}</a></span></div><div class="meta-secondline"><span class="post-meta-separator">|</span><span class="post-meta-wordcount"><i class="far fa-file-word fa-fw post-meta-icon"></i><span class="post-meta-label">字数总计:</span><span class="word-count">{count}</span><span class="post-meta-separator">|</span><i class="far fa-clock fa-fw post-meta-icon"></i><span class="post-meta-label">阅读时长:</span><span>{minutes}分钟</span></span><span class="post-meta-separator">|</span><span class="post-meta-pv-cv" data-flag-title="{esc(title)}"><i class="far fa-eye fa-fw post-meta-icon"></i><span class="post-meta-label">阅读量:</span><span id="busuanzi_value_page_pv"></span></span></div></div>"""


def pagination_side(post: dict, side: str) -> str:
    css = "prev-post pull-left" if side == "prev" else "next-post pull-right"
    image_css = "prev-cover" if side == "prev" else "next-cover"
    info_css = "prev_info" if side == "prev" else "next_info"
    label = "上一篇" if side == "prev" else "下一篇"
    cover_src = thumb_image_url(post["heroImage"])
    return f'<div class="{css}"><a href="{post_url(post)}"><img class="{image_css}" src="{esc(cover_src)}" loading="lazy" decoding="async" onerror="window.__blogRetryImg(this,\'/img/404.jpg\')" alt="cover"><div class="pagination-info"><div class="label">{label}</div><div class="{info_css}">{esc(post_title(post))}</div></div></a></div>'


def render_pagination(profile: dict, ordered: list[dict]) -> str:
    index = next(i for i, item in enumerate(ordered) if item["postId"] == profile["postId"])
    previous = pagination_side(ordered[index - 1], "prev") if index > 0 else ""
    following = pagination_side(ordered[index + 1], "next") if index + 1 < len(ordered) else ""
    return f'<nav class="pagination-post" id="pagination">{previous}{following}</nav>'


def replace_meta(text: str, profile: dict, article: str) -> str:
    title = post_title(profile)
    description = profile["summary"][:220]
    url = f"{SITE_URL}{post_url(profile)}"
    published = f"{profile['date']}T01:00:00.000Z"
    modified_date = updated_date(profile)
    modified = f"{modified_date}T01:00:00.000Z"
    replacements = [
        (r"<title>.*?</title>", f"<title>{esc(title)} | Qzl's Blog</title>"),
        (r'<meta name="description" content=".*?">', f'<meta name="description" content="{esc(description)}">'),
        (r'<meta property="og:title" content=".*?">', f'<meta property="og:title" content="{esc(title)}">'),
        (r'<meta property="og:url" content=".*?">', f'<meta property="og:url" content="{url}">'),
        (r'<meta property="og:description" content=".*?">', f'<meta property="og:description" content="{esc(description)}">'),
        (r'<meta property="og:image" content=".*?">', f'<meta property="og:image" content="{SITE_URL}{esc(profile["heroImage"])}">'),
        (r'<meta property="article:published_time" content=".*?">', f'<meta property="article:published_time" content="{published}">'),
        (r'<meta property="article:modified_time" content=".*?">', f'<meta property="article:modified_time" content="{modified}">'),
        (r'<meta name="twitter:image" content=".*?">', f'<meta name="twitter:image" content="{SITE_URL}{esc(profile["heroImage"])}">'),
        (r'<link rel="canonical" href=".*?">', f'<link rel="canonical" href="{url[:-5]}">'),
    ]
    for pattern, value in replacements:
        text = re.sub(pattern, value, text, count=1, flags=re.S)
    text = re.sub(r"title: '.*?',\n  isPost", f"title: '{title}',\n  isPost", text, count=1)
    text = re.sub(r"postUpdate: '.*?'", f"postUpdate: '{modified_date} 09:00:00'", text, count=1)
    header_bg = card_image_url(profile["heroImage"])
    text = re.sub(
        r'<header class="post-bg" id="page-header" style="background-image: url\(\'.*?\'\)">',
        f'<header class="post-bg" id="page-header" style="background-image: url(\'{esc(header_bg)}\')">',
        text,
        count=1,
    )
    post_info = render_post_info(profile, article)
    text = re.sub(
        r'<div id="post-info">.*?</div></div></header>',
        f'<div id="post-info">{post_info}</div></div></header>',
        text,
        count=1,
        flags=re.S,
    )
    text = re.sub(
        r'<article class="post-content" id="article-container">.*?</article>',
        f'<article class="post-content" id="article-container">{article}</article>',
        text,
        count=1,
        flags=re.S,
    )
    text = re.sub(r'<ol class="toc">.*?</ol>', render_toc(profile), text, count=1, flags=re.S)
    text = text.replace(
        "https://qizl19.github.io/p/ed3590dd.html",
        f"{SITE_URL}{post_url(profile)}",
    )
    text = re.sub(
        r'(<div class="social-share" data-image=").*?(" data-sites=)',
        rf'\g<1>{esc(profile["heroImage"])}\g<2>',
        text,
        count=1,
    )
    text = text.replace('data-flag-title="欧洲直升机"', f'data-flag-title="{esc(title)}"')
    text = re.sub(
        r'<a class="post-meta__tags" href=".*?">.*?</a>',
        f'<a class="post-meta__tags" href="{post_tag_url(profile)}">{esc(post_tag(profile))}</a>',
        text,
        count=1,
    )
    text = re.sub(
        r'<meta property="article:tag" content=".*?">',
        f'<meta property="article:tag" content="{esc(post_tag(profile))}">',
        text,
        count=1,
    )
    return text


def render_home_card(post: dict, index: int) -> str:
    side = "left" if index % 2 == 0 else "right"
    excerpt = esc(post.get("summary", "")[:100])
    title = post_title(post)
    cover_src = card_image_url(post["heroImage"])
    img_attrs = 'loading="lazy" decoding="async"'
    tag_html = ""
    if post_tag(post):
        tag_html = f'<span class="article-meta tags"><span class="article-meta-separator">|</span><i class="fas fa-tag"></i><a class="article-meta__tags" href="{post_tag_url(post)}">{esc(post_tag(post))}</a></span>'
    return f'<div class="recent-post-item"><div class="post_cover {side}"><a href="{post_url(post)}" title="{esc(title)}"><img class="post_bg" src="{esc(cover_src)}" {img_attrs} onerror="window.__blogRetryImg(this,\'/img/404.jpg\')" alt="{esc(title)}"></a></div><div class="recent-post-info"><a class="article-title" href="{post_url(post)}" title="{esc(title)}">{esc(title)}</a><div class="article-meta-wrap"><span class="post-meta-date"><i class="far fa-calendar-alt"></i><span class="article-meta-label">发表于</span><time datetime="{esc(post["date"])}T01:00:00.000Z" title="发表于 {esc(post["date"])} 09:00:00">{esc(post["date"])}</time></span><span class="article-meta"><span class="article-meta-separator">|</span><i class="fas fa-inbox"></i><a class="article-meta__categories" href="{post_category_url(post)}">{esc(post_category(post))}</a></span>{tag_html}</div><div class="content">{excerpt}</div></div></div>'


def render_sort_item(post: dict) -> str:
    title = post_title(post)
    thumb_src = thumb_image_url(post["heroImage"])
    return f'<div class="article-sort-item"><a class="article-sort-item-img" href="{post_url(post)}" title="{esc(title)}"><img src="{esc(thumb_src)}" loading="lazy" decoding="async" alt="{esc(title)}" onerror="window.__blogRetryImg(this,\'/img/404.jpg\')"></a><div class="article-sort-item-info"><div class="article-sort-item-time"><i class="far fa-calendar-alt"></i><time class="post-meta-date-created" datetime="{esc(post["date"])}T01:00:00.000Z" title="发表于 {esc(post["date"])} 09:00:00">{esc(post["date"])}</time></div><a class="article-sort-item-title" href="{post_url(post)}" title="{esc(title)}">{esc(title)}</a></div></div>'


def render_aside_item(post: dict) -> str:
    title = post_title(post)
    thumb_src = thumb_image_url(post["heroImage"])
    return f'<div class="aside-list-item"><a class="thumbnail" href="{post_url(post)}" title="{esc(title)}"><img src="{esc(thumb_src)}" loading="lazy" decoding="async" onerror="window.__blogRetryImg(this,\'/img/404.jpg\')" alt="{esc(title)}"></a><div class="content"><a class="title" href="{post_url(post)}" title="{esc(title)}">{esc(title)}</a><time datetime="{esc(post["date"])}T01:00:00.000Z" title="发表于 {esc(post["date"])} 09:00:00">{esc(post["date"])}</time></div></div>'


def replace_block(text: str, marker: str, content: str, anchor: str) -> str:
    start = f"<!-- {marker}_START -->"
    end = f"<!-- {marker}_END -->"
    block = start + content + end
    if start in text:
        return re.sub(re.escape(start) + r".*?" + re.escape(end), block, text, count=1, flags=re.S)
    if anchor not in text:
        raise RuntimeError(f"Missing insertion anchor for {marker}")
    return text.replace(anchor, block + anchor, 1)


def remove_block(text: str, marker: str) -> str:
    start = f"<!-- {marker}_START -->"
    end = f"<!-- {marker}_END -->"
    if start not in text:
        return text
    return re.sub(re.escape(start) + r".*?" + re.escape(end), "", text, count=1, flags=re.S)


def render_grouped_listing(posts: list[dict]) -> str:
    chunks: list[str] = []
    current_year = None
    for post in sorted(posts, key=lambda item: item["date"], reverse=True):
        year = post["date"][:4]
        if year != current_year:
            chunks.append(f'<div class="article-sort-item year">{year}</div>')
            current_year = year
        chunks.append(render_sort_item(post))
    return "".join(chunks)


def legacy_category_count(category: str) -> int:
    return sum(1 for post in OLD_POSTS if post.get("category") == category)


def replace_article_sort(text: str, content: str) -> str:
    updated, count = re.subn(
        r'<div class="article-sort">.*?(?=<nav id="pagination">)',
        f'<div class="article-sort">{content}</div>',
        text,
        count=1,
        flags=re.S,
    )
    if count != 1:
        raise RuntimeError("Cannot rebuild article-sort listing")
    return updated


def remove_related_section(text: str) -> str:
    start = text.find('<div class="relatedPosts">')
    if start < 0:
        return text
    aside = text.find('<div class="aside-content"', start)
    if aside < 0:
        return text
    outer_close = text.rfind("</div>", start, aside)
    if outer_close < 0:
        return text
    section = text[start:outer_close]
    if not any(f'/p/{post_id}.html' in section for post_id in REMOVED_POST_IDS):
        return text
    return text[:start] + text[outer_close:]


def purge_removed_posts(
    root: Path,
    profiles: list[dict],
    weekly_posts: list[dict],
    aeroengine_posts: list[dict],
) -> None:
    search_path = root / "search.xml"
    search = search_path.read_text(encoding="utf-8")
    for post_id in REMOVED_POST_IDS:
        search = re.sub(
            rf'<entry>(?:(?!</entry>).)*?<link href="/p/{post_id}\.html"/>(?:(?!</entry>).)*?</entry>',
            "",
            search,
            flags=re.S,
        )
    search_path.write_text(search, encoding="utf-8")

    ordered = sorted(
        profiles + weekly_posts + aeroengine_posts,
        key=lambda item: item["date"],
        reverse=True,
    ) + OLD_POSTS
    for post in OLD_POSTS:
        path = root / "p" / f"{post['postId']}.html"
        if not path.is_file():
            continue
        text = path.read_text(encoding="utf-8")
        text = re.sub(
            r'<nav class="pagination-post" id="pagination">.*?</nav>',
            render_pagination(post, ordered),
            text,
            count=1,
            flags=re.S,
        )
        path.write_text(remove_related_section(text), encoding="utf-8")

    for path in (root / "p").glob("*.html"):
        if path.stem in REMOVED_POST_IDS:
            continue
        text = path.read_text(encoding="utf-8")
        cleaned = remove_related_section(text)
        if cleaned != text:
            path.write_text(cleaned, encoding="utf-8")

    for post_id in REMOVED_POST_IDS:
        target = root / "p" / f"{post_id}.html"
        if target.is_file():
            target.unlink()


def build_taxonomy_page(
    root: Path,
    source_relative: Path,
    target_relative: Path,
    kind: str,
    label: str,
    canonical_url: str,
    listing: str,
) -> None:
    text = (root / source_relative).read_text(encoding="utf-8")
    display = f"{kind} - {label}"
    text = re.sub(r"<title>.*? \| Qzl's Blog</title>", f"<title>{esc(display)} | Qzl's Blog</title>", text, count=1)
    text = re.sub(r'<meta property="og:title" content=".*?">', f'<meta property="og:title" content="{esc(display)}">', text, count=1)
    text = re.sub(r'<meta property="og:url" content=".*?">', f'<meta property="og:url" content="{SITE_URL}{canonical_url}index.html">', text, count=1)
    text = re.sub(r'<link rel="canonical" href=".*?">', f'<link rel="canonical" href="{SITE_URL}{canonical_url}">', text, count=1)
    text = re.sub(r"title: '.*?',\n  isPost", f"title: '{display}',\n  isPost", text, count=1)
    text = re.sub(r'<div class="article-sort-title">.*?</div>', f'<div class="article-sort-title">{esc(display)}</div>', text, count=1)
    text = re.sub(
        r'<div class="article-sort">.*?(?=<nav id="pagination">)',
        f'<div class="article-sort"><!-- CAD_CAE_POSTS_START -->{listing}<!-- CAD_CAE_POSTS_END --></div>',
        text,
        count=1,
        flags=re.S,
    )
    target = root / target_relative
    target.parent.mkdir(parents=True, exist_ok=True)
    text = "\n".join(line.rstrip() for line in text.splitlines()) + "\n"
    target.write_text(text, encoding="utf-8")


def update_index_pages(
    root: Path,
    profiles: list[dict],
    weekly_posts: list[dict],
    aeroengine_posts: list[dict],
) -> None:
    aircraft_listing = render_grouped_listing(profiles)
    weekly_listing = render_grouped_listing(weekly_posts)
    aeroengine_listing = render_grouped_listing(aeroengine_posts)
    managed_posts = sorted(
        profiles + weekly_posts + aeroengine_posts,
        key=lambda item: item["date"],
        reverse=True,
    )
    managed_listing = render_grouped_listing(managed_posts)
    homepage_path = root / "index.html"
    homepage = homepage_path.read_text(encoding="utf-8")
    old_home_anchor = '<div class="recent-post-item"><div class="post_cover left"><a href="/p/ed3590dd.html"'
    homepage = remove_block(homepage, "AIRCRAFT_POSTS")
    homepage = replace_block(
        homepage,
        "MANAGED_POSTS",
        "".join(render_home_card(post, index) for index, post in enumerate(managed_posts)),
        old_home_anchor,
    )
    managed_end = homepage.find("<!-- MANAGED_POSTS_END -->")
    legacy_end = homepage.find('</div><div class="aside-content"', managed_end)
    if managed_end < 0 or legacy_end < 0:
        raise RuntimeError("Cannot rebuild legacy homepage cards")
    managed_end += len("<!-- MANAGED_POSTS_END -->")
    legacy_cards = "".join(
        render_home_card(post, len(managed_posts) + index)
        for index, post in enumerate(OLD_POSTS)
    )
    homepage = homepage[:managed_end] + legacy_cards + homepage[legacy_end:]
    category_cards = (
        f'<li class="categoryBar-list-item category-aircraft"><a class="categoryBar-list-link" href="{CATEGORY_URL}">飞机资料整理</a><span class="categoryBar-list-count">{len(profiles) + legacy_category_count("飞机资料整理")}</span></li>'
        f'<li class="categoryBar-list-item category-cad-cae"><a class="categoryBar-list-link" href="{WEEKLY_CATEGORY_URL}">{WEEKLY_CATEGORY}</a><span class="categoryBar-list-count">{len(weekly_posts)}</span></li>'
        f'<li class="categoryBar-list-item category-aeroengine"><a class="categoryBar-list-link" href="{AEROENGINE_CATEGORY_URL}">{AEROENGINE_CATEGORY}</a><span class="categoryBar-list-count">{len(aeroengine_posts)}</span></li>'
    )
    homepage = re.sub(
        r'(<ul class="categoryBar-list">).*?(</ul>)',
        rf"\g<1>{category_cards}\g<2>",
        homepage,
        count=1,
        flags=re.S,
    )
    random_card = random_aircraft_card(profiles)
    random_start = "<!-- RANDOM_AIRCRAFT_START -->"
    random_end = "<!-- RANDOM_AIRCRAFT_END -->"
    if random_start in homepage:
        homepage = re.sub(
            re.escape(random_start) + r".*?" + re.escape(random_end),
            random_card,
            homepage,
            count=1,
            flags=re.S,
        )
    elif "<!-- MANAGED_POSTS_START -->" in homepage:
        homepage = homepage.replace("<!-- MANAGED_POSTS_START -->", random_card + "<!-- MANAGED_POSTS_START -->", 1)
    else:
        raise RuntimeError("Cannot place random aircraft card on homepage")
    calendar = github_contributions_card()
    calendar_start = "<!-- GITHUB_CONTRIBUTIONS_START -->"
    calendar_end = "<!-- GITHUB_CONTRIBUTIONS_END -->"
    if calendar_start in homepage:
        homepage = re.sub(
            re.escape(calendar_start) + r".*?" + re.escape(calendar_end),
            calendar,
            homepage,
            count=1,
            flags=re.S,
        )
    elif "<!-- MANAGED_POSTS_START -->" in homepage:
        homepage = homepage.replace("<!-- MANAGED_POSTS_START -->", calendar + "<!-- MANAGED_POSTS_START -->", 1)
    else:
        raise RuntimeError("Cannot place GitHub contributions card on homepage")
    calendar_script = '<script defer src="/js/github-contributions.js"></script>'
    if calendar_script not in homepage:
        homepage = homepage.replace("</body>", calendar_script + "</body>", 1)
    random_script = '<script defer src="/js/random-aircraft.js"></script>'
    if random_script not in homepage:
        homepage = homepage.replace("</body>", random_script + "</body>", 1)
    homepage_path.write_text(homepage, encoding="utf-8")

    archive_path = root / "archives" / "index.html"
    archive = archive_path.read_text(encoding="utf-8")
    archive = replace_article_sort(
        archive,
        f'<!-- MANAGED_POSTS_START -->{managed_listing}<!-- MANAGED_POSTS_END -->{render_grouped_listing(OLD_POSTS)}',
    )
    archive = re.sub(r"文章总览 - \d+", f"文章总览 - {len(managed_posts) + len(OLD_POSTS)}", archive, count=1)
    archive_path.write_text(archive, encoding="utf-8")

    for relative in [Path("categories/飞机资料整理/index.html"), Path("tags/航空/index.html")]:
        path = root / relative
        content = path.read_text(encoding="utf-8")
        legacy_aircraft = [post for post in OLD_POSTS if post.get("category") == "飞机资料整理"]
        content = replace_article_sort(
            content,
            f'<!-- AIRCRAFT_POSTS_START -->{aircraft_listing}<!-- AIRCRAFT_POSTS_END -->{render_grouped_listing(legacy_aircraft)}',
        )
        path.write_text(content, encoding="utf-8")

    legacy_archives = {
        Path("archives/2022/index.html"): OLD_POSTS,
        Path("archives/2022/03/index.html"): [post for post in OLD_POSTS if post["date"].startswith("2022-03")],
    }
    for relative, posts in legacy_archives.items():
        path = root / relative
        if not path.is_file():
            continue
        content = replace_article_sort(path.read_text(encoding="utf-8"), render_grouped_listing(posts))
        content = re.sub(r"文章总览 - \d+", f"文章总览 - {len(posts)}", content, count=1)
        path.write_text(content, encoding="utf-8")

    for obsolete_dir in (
        root / "categories" / "code记录",
        root / "tags" / "Matlab",
        root / "archives" / "2022" / "01",
    ):
        if obsolete_dir.exists():
            shutil.rmtree(obsolete_dir)

    build_taxonomy_page(
        root,
        Path("categories/飞机资料整理/index.html"),
        Path("categories/CAD-CAE生态周报/index.html"),
        "分类",
        WEEKLY_CATEGORY,
        WEEKLY_CATEGORY_URL,
        weekly_listing,
    )
    build_taxonomy_page(
        root,
        Path("categories/飞机资料整理/index.html"),
        Path("categories/航空发动机/index.html"),
        "分类",
        AEROENGINE_CATEGORY,
        AEROENGINE_CATEGORY_URL,
        aeroengine_listing,
    )
    build_taxonomy_page(
        root,
        Path("tags/航空/index.html"),
        Path("tags/航空发动机/index.html"),
        "标签",
        AEROENGINE_TAG,
        AEROENGINE_TAG_URL,
        aeroengine_listing,
    )
    build_taxonomy_page(
        root,
        Path("tags/航空/index.html"),
        Path("tags/CAD-CAE/index.html"),
        "标签",
        WEEKLY_TAG,
        WEEKLY_TAG_URL,
        weekly_listing,
    )

    categories_path = root / "categories" / "index.html"
    categories = categories_path.read_text(encoding="utf-8")
    categories = re.sub(
        r'<li class="category-list-item"><a class="category-list-link" href="/categories/code%E8%AE%B0%E5%BD%95/">.*?</a><span class="category-list-count">\d+</span></li>',
        "",
        categories,
    )
    categories = re.sub(
        r'(<a class="category-list-link" href="/categories/%E9%A3%9E%E6%9C%BA%E8%B5%84%E6%96%99%E6%95%B4%E7%90%86/">飞机资料整理</a><span class="category-list-count">)\d+(</span>)',
        rf"\g<1>{len(profiles) + legacy_category_count('飞机资料整理')}\g<2>",
        categories,
        count=1,
    )
    weekly_category_item = f'<li class="category-list-item"><a class="category-list-link" href="{WEEKLY_CATEGORY_URL}">{WEEKLY_CATEGORY}</a><span class="category-list-count">{len(weekly_posts)}</span></li>'
    if WEEKLY_CATEGORY_URL in categories:
        categories = re.sub(
            rf'<li class="category-list-item"><a class="category-list-link" href="{re.escape(WEEKLY_CATEGORY_URL)}">.*?</a><span class="category-list-count">\d+</span></li>',
            weekly_category_item,
            categories,
            count=1,
        )
    else:
        categories = categories.replace("</ul></div></div>", weekly_category_item + "</ul></div></div>", 1)
    aeroengine_category_item = f'<li class="category-list-item"><a class="category-list-link" href="{AEROENGINE_CATEGORY_URL}">{AEROENGINE_CATEGORY}</a><span class="category-list-count">{len(aeroengine_posts)}</span></li>'
    if AEROENGINE_CATEGORY_URL in categories:
        categories = re.sub(
            rf'<li class="category-list-item"><a class="category-list-link" href="{re.escape(AEROENGINE_CATEGORY_URL)}">.*?</a><span class="category-list-count">\d+</span></li>',
            aeroengine_category_item,
            categories,
            count=1,
        )
    else:
        categories = categories.replace("</ul></div></div>", aeroengine_category_item + "</ul></div></div>", 1)
    categories_path.write_text(categories, encoding="utf-8")


def update_search(
    root: Path,
    profiles: list[dict],
    weekly_posts: list[dict],
    aeroengine_posts: list[dict],
) -> None:
    profile_lookup = {
        p["slug"]: p for p in profiles if not is_identification_post(p)
    }
    entries = []
    for profile in profiles + weekly_posts + aeroengine_posts:
        article = profile.get("articleHtml") or render_aircraft_entry(
            profile,
            profile_lookup=profile_lookup,
            include_mermaid_svg=False,
        )
        article = article.replace("]]>", "] ]>")
        entries.append(
            f'<entry><title>{esc(post_title(profile))}</title><link href="{post_url(profile)}"/><url>{post_url(profile)}</url>'
            f'<content type="html"><![CDATA[{article}]]></content><categories><category> {esc(post_category(profile))} </category></categories>'
            f'<tags><tag> {esc(post_tag(profile))} </tag></tags></entry>'
        )
    path = root / "search.xml"
    text = path.read_text(encoding="utf-8")
    text = remove_block(text, "AIRCRAFT_POSTS")
    start = "<!-- MANAGED_POSTS_START -->"
    end = "<!-- MANAGED_POSTS_END -->"
    block = start + "".join(entries) + end
    if start in text:
        text = re.sub(re.escape(start) + r".*?" + re.escape(end), block, text, count=1, flags=re.S)
    elif "<search>" in text:
        text = text.replace("<search>", "<search>" + block, 1)
    else:
        raise RuntimeError("Missing <search> root element")
    text = "\n".join(line.rstrip() for line in text.splitlines()) + "\n"
    path.write_text(text, encoding="utf-8")


LOCAL_FOOTER_BADGES_HTML = (
    '<div id="workboard"></div>'
    '<div id="ghbdages" class="local-footer-badges">'
    '<a class="local-footer-badge b-hexo" target="_blank" rel="noopener" href="https://hexo.io/" title="博客框架为 Hexo v5.4.0"><span>Frame</span><span>Hexo</span></a>'
    '<a class="local-footer-badge b-theme" target="_blank" rel="noopener" href="https://butterfly.js.org/" title="主题版本 Butterfly v3.8.2"><span>Theme</span><span>Butterfly</span></a>'
    '<a class="local-footer-badge b-source" target="_blank" rel="noopener" href="https://github.com/qizl19" title="本站托管于 GitHub Pages"><span>Source</span><span>GitHub</span></a>'
    '<a class="local-footer-badge b-cc" target="_blank" rel="noopener" href="https://creativecommons.org/licenses/by-nc-sa/4.0/" title="知识共享署名-非商业性使用-相同方式共享 4.0 国际许可协议"><span>License</span><span>CC BY-NC-SA 4.0</span></a>'
    '</div>'
)


BLOG_ASSET_VER = "20261225p1"
HERO_ASSET_VER = "20261221p2"

HERO_PRELOAD_SCRIPT = (
    '<script id="hero-preload-hint">(function(){'
    'var m=window.matchMedia&&window.matchMedia("(max-width: 768px), (orientation: portrait) and (max-width: 1024px)").matches;'
    'var a=window.CSS&&CSS.supports&&CSS.supports("background-image",\'image-set(url("a.avif") type("image/avif"))\');'
    'var l=document.createElement("link");l.rel="preload";l.as="image";l.fetchPriority="high";'
    f'l.href="/img/hero_xiaoli_"+(m?"mobile":"wide")+(a?".avif":".webp")+"?v={HERO_ASSET_VER}";'
    'document.head.appendChild(l);})();</script>'
)

POST_WEBBG_DEFER_SCRIPT = (
    '<script id="post-webbg-defer">(function(){'
    'var done=false;function show(){if(done)return;done=true;document.documentElement.classList.add("webbg-ready");}'
    'function sched(){if("requestIdleCallback" in window)requestIdleCallback(show,{timeout:1500});else setTimeout(show,600);}'
    'if(document.readyState==="complete")sched();else window.addEventListener("load",sched,{once:true});'
    '})();</script>'
)

INLINE_IMG_RETRY_SCRIPT = (
    '<script id="blog-img-retry">'
    'window.__blogRetryImg=function(img,fb){'
    'if(!img||img.getAttribute("data-retrying")==="1")return;'
    'var n=parseInt(img.getAttribute("data-retry")||"0",10);'
    'var base=img.getAttribute("data-orig-src")||img.getAttribute("src")||"";'
    'if(!base||base.indexOf("data:")===0||(fb&&base===fb)){img.onerror=null;if(fb&&img.getAttribute("src")!==fb)img.src=fb;return;}'
    'if(!img.getAttribute("data-orig-src"))img.setAttribute("data-orig-src",base);'
    'if(n>=3){img.onerror=null;if(fb)img.src=fb;return;}'
    'img.setAttribute("data-retry",String(n+1));img.setAttribute("data-retrying","1");'
    'var d=[400,1000,2200];'
    'setTimeout(function(){img.setAttribute("data-retrying","0");var sep=base.indexOf("?")>-1?"&":"?";img.src=base+sep+"r="+(n+1);},d[n]||2200);'
    '};'
    'if(!window.__blogGlobalImgRetryBound){window.__blogGlobalImgRetryBound=true;'
    'window.addEventListener("error",function(e){var t=e&&e.target;if(t&&t.tagName==="IMG"&&!t.hasAttribute("onerror"))window.__blogRetryImg(t,"");},true);}'
    '</script>'
)


def build_preloader_script(is_home: bool) -> str:
    dwell_ms = 360 if is_home else 160
    cap_ms = 1000 if is_home else 900
    return (
        "<script>var preloader = {\n"
        "  _done: false,\n"
        "  endLoading: () => {\n"
        "    if (preloader._done) return;\n"
        "    preloader._done = true;\n"
        "    document.body.style.overflow = 'auto';\n"
        "    var box = document.getElementById('loading-box');\n"
        "    if (box) box.classList.add(\"loaded\");\n"
        "  },\n"
        "  initLoading: () => {\n"
        "    preloader._done = false;\n"
        "    document.body.style.overflow = '';\n"
        "    var box = document.getElementById('loading-box');\n"
        "    if (box) box.classList.remove(\"loaded\");\n"
        "  }\n"
        "};\n"
        "(function () {\n"
        "  if (location.search.indexOf('preview_loader=1') !== -1) return;\n"
        f"  var finish = function () {{ setTimeout(preloader.endLoading, {dwell_ms}); }};\n"
        "  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', finish, { once: true });\n"
        "  else finish();\n"
        f"  setTimeout(preloader.endLoading, {cap_ms});\n"
        "})();</script>"
    )


def sanitize_and_localize_html(text: str, is_home: bool = False, is_post: bool = False) -> str:
    """Eliminate all runtime external CDN dependencies, add resilient image retry, fast DOMContentLoaded preloader, and defer non-critical scripts."""
    # 1. Remove obsolete preconnect hints
    text = re.sub(r'<link[^>]+rel="preconnect"[^>]+(?:cdn\.jsdelivr\.net|busuanzi\.ibruce\.info)[^>]*/?>', "", text, flags=re.I)

    # 2. Rewrite localized frontend CSS/JS URLs -> /lib/...
    exact_map = {
        "https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free/css/all.min.css": "/lib/fontawesome/css/all.min.css",
        "https://cdn.jsdelivr.net/npm/node-snackbar/dist/snackbar.min.css": "/lib/snackbar/snackbar.min.css",
        "https://cdn.jsdelivr.net/npm/node-snackbar/dist/snackbar.min.js": "/lib/snackbar/snackbar.min.js",
        "https://cdn.jsdelivr.net/npm/@fancyapps/ui/dist/fancybox.css": "/lib/fancybox/fancybox.css",
        "https://cdn.jsdelivr.net/npm/@fancyapps/ui/dist/fancybox.umd.js": "/lib/fancybox/fancybox.umd.js",
        "https://cdn.jsdelivr.net/npm/flickr-justified-gallery@2/dist/fjGallery.min.js": "/lib/fjgallery/fjGallery.min.js",
        "https://cdn.jsdelivr.net/npm/flickr-justified-gallery@2/dist/fjGallery.min.css": "/lib/fjgallery/fjGallery.min.css",
        "https://cdn.jsdelivr.net/gh/Zfour/Butterfly-double-row-display@1.00/cardlistpost.min.css": "/lib/butterfly/cardlistpost.min.css",
        "https://cdn.jsdelivr.net/npm/hexo-butterfly-footer-beautify@1.0.0/lib/runtime.css": "/lib/butterfly/runtime.css",
        "https://cdn.jsdelivr.net/npm/typed.js/lib/typed.min.js": "/lib/typed/typed.min.js",
        "https://cdn.jsdelivr.net/npm/social-share.js/dist/css/share.min.css": "/lib/social-share/css/share.min.css",
        "https://cdn.jsdelivr.net/npm/social-share.js/dist/js/social-share.min.js": "/lib/social-share/js/social-share.min.js",
        "https://i.loli.net/2020/05/01/gkihqEjXxJ5UZ1C.jpg": "/img/xiaoli_avatar.webp",
        "/img/topimg.jpg": "/img/topimg.webp",
    }
    for old_url, new_url in exact_map.items():
        text = text.replace(old_url, new_url)

    # 3. Strip ALL 3 duplicate Swipers + swiperbdage_init_js + QWeather + Fireworks + Busuanzi
    strip_patterns = [
        r'<link[^>]+(?:unpkg\.com/swiper|cdn\.jsdelivr\.net/npm/swiper|hexo-butterfly-swiper/lib/swiper)[^>]*>',
        r'<script[^>]+(?:unpkg\.com/swiper|cdn\.jsdelivr\.net/npm/swiper|hexo-butterfly-swiper/lib/swiper|swiperbdage_init_js\.min\.js)[^>]*></script>',
        r'<script[^>]+widget\.qweather\.net[^>]*></script>',
        r'<script[^>]+/js/weather\.js[^>]*></script>',
        r'<canvas[^>]+class="fireworks"[^>]*></canvas>',
        r'<script[^>]+fireworks\.min\.js[^>]*></script>',
        r'<script[^>]+busuanzi\.ibruce\.info[^>]*></script>',
        # Strip dead MathJax loader block (0 articles use LaTeX math!)
        r'<script>if \(!window\.MathJax\).*?MathJax\.typeset\(\)\s*\}</script>',
        # Strip duplicate baiduhistory CSS/JS tags (we keep ONE local JS after injector; CSS is merged into index.css)
        r'<link[^>]+Butterfly-card-history/baiduhistory/css/main\.css[^>]*>',
        r'<script[^>]+Butterfly-card-history/baiduhistory/js/main\.js[^>]*></script>',
        # P2-1: Strip 4 small blocking CSS tags now merged into /css/index.css
        r'<link[^>]+href="/css/mouse\.css(?:\?[^"]*)?"[^>]*/?>',
        r'<link[^>]+href="/css/gundongtiao\.css(?:\?[^"]*)?"[^>]*/?>',
        r'<link[^>]+href="/lib/history/main\.css(?:\?[^"]*)?"[^>]*/?>',
        r'<link[^>]+href="/lib/butterfly/cardlistpost\.min\.css(?:\?[^"]*)?"[^>]*/?>',
        # P2-10: Strip dead img[data-original] lazy-load inline scripts (0 data-original elements remain)
        r'<script>\s*window\.imageLazyLoadSetting\s*=.*?</script>',
        r'<script>window\.addEventListener\("load",function\(\)\{var t=/\\\.\(gif\|jpg\|jpeg\|tiff\|png\)\$/i.*?</script>',
        r'<script>!function\(n\)\{n\.imageLazyLoadSetting\.processImages=o.*?</script>',
    ]
    for pat in strip_patterns:
        text = re.sub(pat, "", text, flags=re.S | re.I)

    # 4. Ensure ONE clean local history JS after injector (CSS merged into index.css)
    if "/lib/history/main.js" not in text and "history_calendar_injector_config()" in text:
        text = re.sub(
            r"(history_calendar_injector_config\(\)\s*\}\s*</script>)",
            r'\1<script defer src="/lib/history/main.js"></script>',
            text,
            count=1,
            flags=re.S,
        )

    # 5. Replace 7 external img.shields.io badges in footer beautify injector with zero-network CSS pills
    text = re.sub(
        r"var item_html = '<div id=\"workboard\"></div><div id=\"ghbdages\".*?';",
        f"var item_html = '{LOCAL_FOOTER_BADGES_HTML}';",
        text,
        flags=re.S,
    )

    # 6. Strip legacy GIF lazy-load boilerplate where no data-original remains, and convert any remaining ed3590dd GIF lazy imgs
    text = re.sub(
        r'<img src="[\\/]img[\\/]5-160914192R3\.gif" data-original="([^"]+)"([^>]*)>',
        r'<img src="\1" loading="lazy" decoding="async"\2>',
        text,
    )

    # 7. Strip leftover Typora_PicGo URLs if any slipped into metadata/templates
    text = text.replace(
        "https://cdn.jsdelivr.net/gh/qizl19/Typora_PicGo/dbb44aed2e738bd4c1841401ad8b87d6277ff95d-16473576156451.webp",
        OLD_HERO,
    )

    # 8. Inject early inline image auto-retry helper in <head> (runs before any <img> fails)
    text = re.sub(r'<script id="blog-img-retry">.*?</script>', "", text, flags=re.S)
    if "</head>" in text:
        text = text.replace("</head>", INLINE_IMG_RETRY_SCRIPT + "</head>", 1)

    # 9. Replace one-shot onerror 404 fallbacks with 3x exponential-backoff retry helper
    text = re.sub(
        r'''onerror="(?:this\.)?onerror=null;(?:this\.)?src=['"](/img/(?:404\.jpg|friend_404\.gif))['"]"''',
        r'''onerror="window.__blogRetryImg(this,'\1')"''',
        text,
    )

    # 10. Ensure sidebar 6 photo thumbnails use loading="lazy" decoding="async" + auto-retry
    text = re.sub(
        r'(<figure class="photo-slide"[^>]*><img\s+src="/photos/assets/thumb/[^"]+"[^>]*?)(?:\s+loading="lazy")?(?:\s+decoding="async")?(?:\s+onerror="[^"]*")?(\s*/?>)',
        r'\1 loading="lazy" decoding="async" onerror="window.__blogRetryImg&&window.__blogRetryImg(this)"\2',
        text,
    )

    # 11. Upgrade Bagua preloader trigger to DOMContentLoaded-based fast reveal (no 3.2s window.load lock!)
    text = re.sub(
        r"<script>var preloader = \{.*?</script>",
        lambda _: build_preloader_script(is_home=is_home),
        text,
        count=1,
        flags=re.S,
    )

    # 12. Cache-bust static CSS/JS assets (never add ?v= to validator-pinned aircraft/calendar/random scripts)
    text = re.sub(r'href="/css/index\.css(?:\?v=[^"]*)?"', f'href="/css/index.css?v={BLOG_ASSET_VER}"', text)
    text = re.sub(r'href="/lib/fontawesome/css/all\.min\.css(?:\?v=[^"]*)?"', f'href="/lib/fontawesome/css/all.min.css?v={BLOG_ASSET_VER}"', text)
    text = re.sub(r'src="/js/utils\.js(?:\?v=[^"]*)?"', f'src="/js/utils.js?v={BLOG_ASSET_VER}"', text)
    text = re.sub(r'src="/js/main\.js(?:\?v=[^"]*)?"', f'src="/js/main.js?v={BLOG_ASSET_VER}"', text)
    text = re.sub(r'src="/js/runtime\.js(?:\?v=[^"]*)?"', f'src="/js/runtime.js?v={BLOG_ASSET_VER}"', text)
    text = re.sub(r'src="/lib/history/main\.js(?:\?v=[^"]*)?"', f'src="/lib/history/main.js?v={BLOG_ASSET_VER}"', text)
    # P2-12: Unify duplicate Xiaoli corner art URL with /photos/ so SW shares a single cached entry
    text = text.replace("/img/xiaoli_globe_corner.webp", "/photos/assets/vendor/xiaoli_globe_cutout.webp")

    # P1-1 / P1-3 / P0-4: Clean up previous hero/post preload tags & inject exact single-asset preload BEFORE index.css
    text = re.sub(
        r'<link rel="preload" as="image"(?:\s+type="image/avif")? href="/img/hero_xiaoli_(?:wide|mobile)\.(?:webp|avif)(?:\?v=[^"]*)?"[^>]*>',
        "",
        text,
    )
    text = re.sub(r'<script id="hero-preload-hint">.*?</script>', "", text, flags=re.S)
    text = re.sub(r'<link rel="preload" as="image"[^>]*data-post-hero-preload[^>]*/?>', "", text)
    text = re.sub(r'<script id="post-webbg-defer">.*?</script>', "", text, flags=re.S)

    index_css_tag = f'<link rel="stylesheet" href="/css/index.css?v={BLOG_ASSET_VER}">'
    if is_post:
        # P0-4: Mark <html> with post-page so #web_bg Xiaoli wallpaper defers until window.load + idle
        if '<html lang="zh-CN" data-theme="light">' in text:
            text = text.replace('<html lang="zh-CN" data-theme="light">', '<html lang="zh-CN" data-theme="light" class="post-page">', 1)
        elif 'class="post-page"' not in text[:300]:
            text = re.sub(r'<html\b([^>]*)>', lambda m: f'<html{m.group(1)} class="post-page">', text, count=1)
        if "</body>" in text:
            text = text.replace("</body>", POST_WEBBG_DEFER_SCRIPT + "</body>", 1)
        # P1-3: Preload the post's own header cover (-card.webp) at high priority before index.css
        hdr_m = re.search(r'<header class="post-bg" id="page-header" style="background-image: url\(\'([^\']+)\'\)">', text)
        if hdr_m and index_css_tag in text:
            hdr_url = hdr_m.group(1)
            preload_tag = f'<link rel="preload" as="image" href="{esc(hdr_url)}" fetchpriority="high" data-post-hero-preload>'
            text = text.replace(index_css_tag, preload_tag + index_css_tag, 1)
        # P1-5: Ensure any body <img> in legacy posts (e.g. ed3590dd) also uses same-res -web.webp
        text = re.sub(
            r'(<article class="post-content" id="article-container">)(.*?)(</article>)',
            lambda m: m.group(1) + add_lazy_to_article_imgs(m.group(2)) + m.group(3),
            text,
            count=1,
            flags=re.S,
        )
    else:
        text = text.replace('<html lang="zh-CN" data-theme="light" class="post-page">', '<html lang="zh-CN" data-theme="light">', 1)
        if index_css_tag in text:
            text = text.replace(index_css_tag, HERO_PRELOAD_SCRIPT + index_css_tag, 1)

    # 13. Remove synchronous /js/tw_cn.js (loaded lazily on click via /js/utils.js)
    text = re.sub(r'<script[^>]+src="/js/tw_cn\.js(?:\?[^"]*)?"[^>]*></script>', "", text)

    # 14. Fancybox: remove completely on non-post pages (homepage/categories/archives/tags); keep deferred on post pages
    if not is_post:
        text = re.sub(r'<link[^>]+href="/lib/fancybox/fancybox\.css[^"]*"[^>]*>', "", text)
        text = re.sub(r'<script[^>]+src="/lib/fancybox/fancybox\.umd\.js[^"]*"[^>]*></script>', "", text)
    else:
        text = re.sub(
            r'<script(?![^>]*\bdefer\b)([^>]+src="/lib/fancybox/fancybox\.umd\.js[^"]*"[^>]*)></script>',
            r"<script defer\1></script>",
            text,
        )

    # 15. Add defer to non-blocking core scripts (maintaining strict document execution order before DOMContentLoaded)
    text = re.sub(
        r'<script\s+async\s+src="(/js/runtime\.js(?:\?[^"]*)?)"></script>',
        r'<script defer src="\1"></script>',
        text,
    )
    for defer_src in (
        "/js/utils.js",
        "/js/main.js",
        "/js/runtime.js",
        "/lib/snackbar/snackbar.min.js",
        "/js/search/local-search.js",
        "/js/timing.js",
        "/js/grayscale.js",
    ):
        esc_src = re.escape(defer_src)
        text = re.sub(
            rf'<script(?![^>]*\bdefer\b)([^>]+src="{esc_src}(?:\?[^"]*)?"[^>]*)></script>',
            r"<script defer\1></script>",
            text,
        )

    return text


def add_lazy_to_article_imgs(article_html: str) -> str:
    """Add native loading=lazy & decoding=async and rewrite body JPG/PNG <img src> to same-res -web.webp (keeping <a href> original)."""
    def _repl(m: re.Match) -> str:
        tag = m.group(0)
        src_m = re.search(r'\bsrc="([^"]+)"', tag)
        if src_m:
            orig_src = src_m.group(1)
            if orig_src.startswith(("/p/", "/images/")) and re.search(r'\.(?:jpg|jpeg|png)$', orig_src, re.I):
                web_src = web_image_url(orig_src)
                if web_src != orig_src:
                    tag = tag.replace(f'src="{orig_src}"', f'src="{web_src}"', 1)
        if "loading=" not in tag:
            tag = tag[:-1] + ' loading="lazy" decoding="async">'
        elif "decoding=" not in tag:
            tag = tag[:-1] + ' decoding="async">'
        return tag
    return re.sub(r"<img\b[^>]*>", _repl, article_html)


def update_global_shell(
    root: Path,
    profiles: list[dict],
    weekly_posts: list[dict],
    aeroengine_posts: list[dict],
) -> None:
    managed_posts = sorted(
        profiles + weekly_posts + aeroengine_posts,
        key=lambda item: item["date"],
        reverse=True,
    )
    total_posts = len(managed_posts) + len(OLD_POSTS)
    recent_posts = (managed_posts + OLD_POSTS)[:5]
    latest_post_date = max(updated_date(post) for post in managed_posts + OLD_POSTS)
    latest_push_date = f"{latest_post_date}T01:00:00.000Z"
    aside = "".join(render_aside_item(post) for post in recent_posts)
    menu_item = '<div class="menus_item"><a class="site-page" href="/aircraft/"><i class="fa-fw fa fa-plane"></i><span> 飞机资料库</span></a></div>'
    category_item = '<li class="categoryBar-list-item"><a class="categoryBar-list-link" href="/aircraft/">飞机资料库</a><span class="categoryBar-list-count">4</span></li>'
    recent_prefix = '<div class="card-widget card-recent-post"><div class="item-headline"><i class="fas fa-history"></i><span>最新文章</span></div><div class="aside-list">'
    for path in root.rglob("*.html"):
        if any(skip in path.parts for skip in (".git", "tmp", "aircraft", "data", "photos", "lib", "reports", "node_modules", "gallery")):
            continue
        text = path.read_text(encoding="utf-8")
        text = remove_legacy_gitcalendar(text)
        text = sanitize_and_localize_html(
            text,
            is_home=(path == root / "index.html"),
            is_post=(path.parent == root / "p"),
        )
        text = text.replace(menu_item, "").replace(category_item, "")
        text = re.sub(
            r'<div class="headline">文章</div><div class="length-num">\d+</div>',
            f'<div class="headline">文章</div><div class="length-num">{total_posts}</div>',
            text,
        )
        text = re.sub(
            r'(<a class="categoryBar-list-link" href="/categories/%E9%A3%9E%E6%9C%BA%E8%B5%84%E6%96%99%E6%95%B4%E7%90%86/">飞机资料整理</a><span class="categoryBar-list-count">)\d+(</span>)',
            rf"\g<1>{len(profiles) + legacy_category_count('飞机资料整理')}\g<2>",
            text,
        )
        text = re.sub(
            rf'(<a class="categoryBar-list-link" href="{re.escape(WEEKLY_CATEGORY_URL)}">{re.escape(WEEKLY_CATEGORY)}</a><span class="categoryBar-list-count">)\d+(</span>)',
            rf"\g<1>{len(weekly_posts)}\g<2>",
            text,
        )
        text = re.sub(
            rf'(<a class="categoryBar-list-link" href="{re.escape(AEROENGINE_CATEGORY_URL)}">{re.escape(AEROENGINE_CATEGORY)}</a><span class="categoryBar-list-count">)\d+(</span>)',
            rf"\g<1>{len(aeroengine_posts)}\g<2>",
            text,
        )
        text = re.sub(
            r'(<a href="/tags/"><div class="headline">标签</div><div class="length-num">)\d+(</div>)',
            r"\g<1>3\g<2>",
            text,
        )
        text = re.sub(
            r'(<a href="/categories/"><div class="headline">分类</div><div class="length-num">)\d+(</div>)',
            r"\g<1>3\g<2>",
            text,
        )
        text = re.sub(
            r'<div class="item-name">📔文章数目 :</div><div class="item-count">\d+</div>',
            f'<div class="item-name">📔文章数目 :</div><div class="item-count">{total_posts}</div>',
            text,
        )
        text = re.sub(
            r'<div class="item-name">🐌本站总字数 :</div><div class="item-count">.*?</div>',
            '<div class="item-name">🐌本站总字数 :</div><div class="item-count">约 33k</div>',
            text,
        )
        text = re.sub(
            r'data-lastPushDate="[^"]+"',
            f'data-lastPushDate="{latest_push_date}"',
            text,
        )
        start = text.find(recent_prefix)
        if start >= 0:
            content_start = start + len(recent_prefix)
            tail = text[content_start:]
            end_match = re.search(
                r'(?=</div></div>(?:<div class="card-widget card-webinfo">|</div></div></main>))',
                tail,
                flags=re.S,
            )
            if end_match:
                text = text[:content_start] + aside + tail[end_match.start():]
        path.write_text(text, encoding="utf-8")


def build_posts(
    root: Path,
    profiles: list[dict],
    weekly_posts: list[dict],
    aeroengine_posts: list[dict],
) -> None:
    template = (root / "p" / "ed3590dd.html").read_text(encoding="utf-8")
    profile_lookup = {
        p["slug"]: p for p in profiles if not is_identification_post(p)
    }
    managed_posts = sorted(
        profiles + weekly_posts + aeroengine_posts,
        key=lambda item: item["date"],
        reverse=True,
    )
    ordered = managed_posts + OLD_POSTS
    for profile in managed_posts:
        article = (
            add_lazy_to_article_imgs(profile["articleHtml"])
            if profile.get("articleHtml")
            else render_aircraft_entry(profile, profile_lookup=profile_lookup)
        )
        page = replace_meta(template, profile, article)
        page = re.sub(
            r'<nav class="pagination-post" id="pagination">.*?</nav>',
            render_pagination(profile, ordered),
            page,
            count=1,
            flags=re.S,
        )
        aircraft_script = '<script defer src="/js/aircraft-article.js"></script>'
        if (profile.get("metrics") or is_identification_post(profile)) and aircraft_script not in page:
            page = page.replace("</body>", aircraft_script + "</body>", 1)
        page = "\n".join(line.rstrip() for line in page.splitlines()) + "\n"
        target = root / "p" / f"{profile['postId']}.html"
        target.write_text(page, encoding="utf-8")


def load_weekly_posts(root: Path) -> list[dict]:
    data_path = root / "data" / "cad_cae_weekly_posts.json"
    if not data_path.is_file():
        return []
    posts = [normalize_weekly(post) for post in json.loads(data_path.read_text(encoding="utf-8"))]
    for post in posts:
        content_path = root / post["contentFile"]
        post["articleHtml"] = content_path.read_text(encoding="utf-8")
    return sorted(posts, key=lambda item: item["date"], reverse=True)


def load_aeroengine_posts(root: Path) -> list[dict]:
    data_path = root / "data" / "aeroengine_posts.json"
    if not data_path.is_file():
        return []
    posts = [
        normalize_aeroengine(post)
        for post in json.loads(data_path.read_text(encoding="utf-8"))
    ]
    for post in posts:
        content_path = root / post["contentFile"]
        post["articleHtml"] = content_path.read_text(encoding="utf-8")
    return sorted(posts, key=lambda item: item["date"], reverse=True)


def update_category_backgrounds(
    root: Path,
    weekly_posts: list[dict],
    aeroengine_posts: list[dict],
) -> None:
    css_path = root / "css" / "index.css"
    if not css_path.is_file():
        return
    css = css_path.read_text(encoding="utf-8")
    selectors = (
        ("category-cad-cae", weekly_posts, "0.58"),
        ("category-aeroengine", aeroengine_posts, "0.62"),
    )
    for class_name, posts, lower_opacity in selectors:
        if not posts:
            continue
        hero = posts[0]["heroImage"]
        pattern = (
            rf"(li\.categoryBar-list-item\.{re.escape(class_name)}\s*\{{.*?"
            rf"background-image:\s*linear-gradient\(rgba\(0,0,0,0\.12\) 15%, "
            rf"rgba\(0,0,0,{re.escape(lower_opacity)}\) 100%\), url\(')[^']+"
            rf"('\) !important;)"
        )
        css, count = re.subn(pattern, rf"\g<1>{hero}\g<2>", css, count=1, flags=re.S)
        if count != 1:
            raise RuntimeError(f"Could not update category background for {class_name}")
        thumb_hero = thumb_image_url(hero)
        mobile_pat = (
            rf"(/\* Mobile category cards[^\n]*\*/\s*@media screen and \(max-width: 900px\) \{{.*?"
            rf"li\.categoryBar-list-item\.{re.escape(class_name)}\s*\{{.*?"
            rf"background-image:\s*linear-gradient\(rgba\(0,0,0,0\.12\) 15%, "
            rf"rgba\(0,0,0,{re.escape(lower_opacity)}\) 100%\), url\(')[^']+"
            rf"('\) !important;)"
        )
        css = re.sub(mobile_pat, rf"\g<1>{thumb_hero}\g<2>", css, count=1, flags=re.S)
    css_path.write_text(css, encoding="utf-8")


def build_aircraft_assets(root: Path, profiles: list[dict]) -> None:
    comparison = []
    for profile in profiles:
        if is_identification_post(profile):
            continue
        comparison.append({
            "slug": profile["slug"],
            "name": profile["nameZh"],
            "url": post_url(profile),
            **profile["metrics"],
        })
        model = profile.get("model")
        if model and model.get("kind") == "generated-low-poly":
            target = root / model["src"].lstrip("/")
            write_glb(target, profile["slug"], profile["nameZh"])
    comparison_path = root / "data" / "aircraft-comparison.json"
    comparison_path.write_text(json.dumps(comparison, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def load_mermaid_svgs(root: Path) -> dict[str, str]:
    svg_path = root / "data" / "aircraft_mermaid_svgs.json"
    if not svg_path.is_file():
        return {}
    return json.loads(svg_path.read_text(encoding="utf-8"))


def main() -> None:
    parser = argparse.ArgumentParser(description="Build aircraft profiles as ordinary Butterfly blog posts.")
    parser.add_argument("--root", type=Path, default=Path.cwd())
    args = parser.parse_args()
    global ACTIVE_ROOT, MERMAID_SVGS
    root = args.root.resolve()
    ACTIVE_ROOT = root
    MERMAID_SVGS = load_mermaid_svgs(root)
    data_path = root / "data" / "aircraft_posts.json"
    profiles = (
        json.loads(data_path.read_text(encoding="utf-8"))
        if data_path.is_file()
        else import_archive(root, data_path)
    )
    profiles = [normalize_aircraft(profile) for profile in profiles]
    profiles.sort(key=lambda item: item["date"], reverse=True)
    build_aircraft_assets(root, profiles)
    weekly_posts = load_weekly_posts(root)
    aeroengine_posts = load_aeroengine_posts(root)
    update_category_backgrounds(root, weekly_posts, aeroengine_posts)
    build_posts(root, profiles, weekly_posts, aeroengine_posts)
    update_index_pages(root, profiles, weekly_posts, aeroengine_posts)
    update_search(root, profiles, weekly_posts, aeroengine_posts)
    update_global_shell(root, profiles, weekly_posts, aeroengine_posts)
    purge_removed_posts(root, profiles, weekly_posts, aeroengine_posts)
    fa_errors = verify_fa_subset(root)
    if fa_errors:
        print("FontAwesome subset verification failed:")
        for err in fa_errors:
            print(f"- {err}")
        raise SystemExit(1)
    print(
        f"Built {len(profiles)} aircraft articles ({len(MERMAID_SVGS)} pre-rendered Mermaid SVGs), "
        f"{len(weekly_posts)} CAD/CAE weekly articles, and "
        f"{len(aeroengine_posts)} aeroengine briefings | FontAwesome subset verified OK"
    )


if __name__ == "__main__":
    main()
