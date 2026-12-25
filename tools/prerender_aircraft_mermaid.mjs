/**
 * P1-4 Build-Time Mermaid Static SVG Pre-renderer for D:\qizl19.github.io.
 * Uses local playwright-core + Edge + local /lib/aircraft/mermaid.min.js
 * (zero network installs, deterministic SVG output) to pre-render all 34
 * aircraft engineering relationship diagrams into data/aircraft_mermaid_svgs.json.
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(process.argv[2] || "D:/qizl19.github.io");

function loadPlaywright() {
  const candidates = [
    "playwright",
    "playwright-core",
    path.join(ROOT, "reports/weekly/run-2026-08-17-090042/playwright-runtime/node_modules/playwright"),
    path.join(ROOT, "tmp/run-2026-10-27-engine17/node_modules/playwright-core"),
  ];
  for (const mod of candidates) {
    try {
      return require(mod);
    } catch (_) {
      // try next candidate
    }
  }
  throw new Error("Could not locate playwright / playwright-core");
}

const { chromium } = loadPlaywright();

const EDGE_EXE = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const DATA_PATH = path.join(ROOT, "data/aircraft_posts.json");
const MERMAID_JS_PATH = path.join(ROOT, "lib/aircraft/mermaid.min.js");
const OUT_PATH = path.join(ROOT, "data/aircraft_mermaid_svgs.json");

const profiles = JSON.parse(fs.readFileSync(DATA_PATH, "utf-8"));
const mermaidSource = fs.readFileSync(MERMAID_JS_PATH, "utf-8");

function buildDiagramDef(nodes) {
  const lines = ["flowchart LR"];
  for (let i = 0; i < nodes.length - 1; i++) {
    const a = String(nodes[i]).replaceAll('"', "'");
    const b = String(nodes[i + 1]).replaceAll('"', "'");
    lines.push(`  N${i}["${a}"] --> N${i + 1}["${b}"]`);
  }
  return lines.join("\n");
}

async function main() {
  const browser = await chromium.launch({
    executablePath: EDGE_EXE,
    headless: true,
    args: ["--no-sandbox", "--disable-gpu"],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    await page.setContent(
      `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><style>
        body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; margin: 0; }
      </style></head><body><div id="stage"></div></body></html>`
    );
    await page.addScriptTag({ content: mermaidSource });

    const items = profiles.map((p) => ({
      slug: p.slug,
      def:
        p.articleType === "identification" && p.decisionTree?.mermaid
          ? String(p.decisionTree.mermaid).trim()
          : buildDiagramDef(p.diagram || []),
    }));

    const svgs = await page.evaluate(async (list) => {
      window.mermaid.initialize({
        startOnLoad: false,
        securityLevel: "strict",
        theme: "neutral",
        flowchart: { htmlLabels: true, useMaxWidth: true },
      });
      const out = {};
      for (let i = 0; i < list.length; i++) {
        const { slug, def } = list[i];
        const safeId = `aircraft-mmd-${slug.replace(/[^a-z0-9]/gi, "-")}`;
        const res = await window.mermaid.render(safeId, def);
        out[slug] = res.svg;
      }
      return out;
    }, items);

    let totalBytes = 0;
    for (const [slug, svg] of Object.entries(svgs)) {
      if (!svg || !svg.includes("<svg")) {
        throw new Error(`Invalid SVG output for ${slug}`);
      }
      totalBytes += Buffer.byteLength(svg, "utf-8");
    }

    fs.writeFileSync(OUT_PATH, JSON.stringify(svgs, null, 2) + "\n", "utf-8");
    console.log(
      `Pre-rendered ${Object.keys(svgs).length} aircraft Mermaid SVGs -> ${OUT_PATH} ` +
      `(total ${(totalBytes / 1024).toFixed(1)} KB, avg ${(totalBytes / Object.keys(svgs).length / 1024).toFixed(1)} KB/post)`
    );
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
