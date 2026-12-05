// Draws every title layer once, from Misc/title/title-elements.json, over black at 640x480, with the scroller's first
// message in the system monospace face. A reviewer's check that the elements fit the view; it is not the title screen
// (no menu, no motion, no input), and the page is never shipped.
//
//   node media/basic-demo/workbench/title-elements/preview-composite.mjs [out.png] [--glint=3]

import { readFileSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const layout = JSON.parse(readFileSync(join(root, "Misc", "title", "title-elements.json"), "utf8"));
const args = process.argv.slice(2);
const out = resolve(args.find((a) => !a.startsWith("--")) ?? join(root, "music-sound-title", "reports", "title-elements-composite.png"));
const glintFrame = Number((args.find((a) => a.startsWith("--glint=")) ?? "--glint=3").slice(8));
const scroller = readFileSync(join(root, layout.scroller.file), "utf8").split("\n")[0];
const url = (file) => pathToFileURL(join(root, file)).href;

const layers = layout.layers
  .map((l) => `<img src="${url(l.file)}" style="position:absolute;left:${l.x}px;top:${l.y}px;width:${l.w}px;height:${l.h}px">`)
  .join("\n");
const glints = layout.glints.anchors
  .map((a) => `<div style="position:absolute;left:${a.x - layout.glints.frameSize / 2}px;top:${a.y - layout.glints.frameSize / 2}px;width:${layout.glints.frameSize}px;height:${layout.glints.frameSize}px;background:url(${url(layout.glints.sheet)}) -${glintFrame * layout.glints.frameSize}px 0"></div>`)
  .join("\n");
const html = `<!doctype html><body style="margin:0;background:#000"><div style="position:relative;width:640px;height:480px;overflow:hidden;background:#000">
${layers}
${glints}
<div style="position:absolute;left:0;top:${layout.scroller.y}px;width:640px;text-align:center;color:#dfe6ff;font:bold 14px/16px ui-monospace,Menlo,monospace;letter-spacing:3px;text-transform:uppercase">${scroller}</div>
</div></body>`;

mkdirSync(dirname(out), { recursive: true });
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1 });
  await page.goto(`data:text/html;base64,${Buffer.from(html).toString("base64")}`);
  // file:// images are blocked from a data: page; load through setContent on a file origin instead.
  await page.close();
  const filePage = await browser.newPage({ viewport: { width: 640, height: 480 }, deviceScaleFactor: 1 });
  const { writeFileSync } = await import("node:fs");
  const htmlPath = join(dirname(out), ".composite.html");
  writeFileSync(htmlPath, html);
  await filePage.goto(pathToFileURL(htmlPath).href);
  await filePage.waitForLoadState("load");
  await filePage.screenshot({ path: out });
  const { rmSync } = await import("node:fs");
  rmSync(htmlPath);
} finally {
  await browser.close();
}
console.log(`wrote ${out}`);
