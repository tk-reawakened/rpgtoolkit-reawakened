/** Install people-creatures through the accepted content installer and resolve its installed atlas refs. */
import { mkdirSync, writeFileSync } from "node:fs";
import {
  BUNDLED_CATALOG, packStarter, planContentInstall, verifyContentInstall, contentContribution,
  planNewProject, createNewProject, openAnimationDocument, createDocumentIdentity,
} from "@tk-reawakened/editor-model";
import { createMemoryPlatformServices as memoryServices } from "@tk-reawakened/platform-services/testing";

const out = "media/basic-demo/workbench/people-creatures/proof/install";
mkdirSync(out, { recursive: true });
const starter = packStarter(BUNDLED_CATALOG, "people-creatures", { id: "people-creatures", excludes: [] });
const refusal = await starter.verify?.();
if (refusal) throw new Error(`verify refused: ${refusal}`);
const planned = planNewProject({ gameName: "Family", mainFile: "Family.gam", starters: ["people-creatures"] }, [starter]);
if (!planned.ok) throw new Error(planned.problems.map((p) => p.message).join("; "));
const host = memoryServices({ files: {} });
const created = await createNewProject(host.fs, { gameName: "Family", mainFile: "Family.gam", starters: ["people-creatures"] }, [starter]);
if (!created.ok) throw new Error(JSON.stringify(created));
const report = { written: created.written.length, mainPath: created.mainPath, files: [], maps: [], failures: [] };
for (const file of planned.plan.files) {
  const bytes = host.bytesOf(file.path);
  if (bytes === undefined) { report.failures.push(`${file.path} was not written`); continue; }
  report.files.push({ path: file.path, bytes: bytes.length });
}
for (const file of planned.plan.files.filter((f) => f.path.endsWith("atlas.json"))) {
  const text = new TextDecoder().decode(host.bytesOf(file.path) ?? new Uint8Array());
  const map = JSON.parse(text);
  if (host.bytesOf(map.image) === undefined) report.failures.push(`${file.path}: atlas image ${map.image} not installed`);
  report.maps.push({ path: file.path, image: map.image, frames: Object.keys(map.frames ?? {}).length, imageInstalled: host.bytesOf(map.image) !== undefined });
}
const anm = planned.plan.files.find((f) => f.path.endsWith(".anm"));
if (anm !== undefined) {
  const identity = createDocumentIdentity("memory-project", anm.path);
  const opened = await openAnimationDocument(host.fs, identity);
  if (!opened.ok) report.failures.push(`${anm.path}: editor open failed`);
  else report.editorAnimation = { path: anm.path, frames: opened.document.getSnapshot().frames.length };
}
// materialise the installed project for engine proofs
import { rmSync, mkdirSync as mk } from "node:fs";
const installed = "/tmp/tkr-people-creatures-installed";
rmSync(installed, { recursive: true, force: true });
for (const file of planned.plan.files) {
  const bytes = host.bytesOf(file.path); if (bytes === undefined) continue;
  const target = `${installed}/${file.path}`; mk(target.split("/").slice(0, -1).join("/"), { recursive: true });
  writeFileSync(target, bytes);
}
writeFileSync(`${out}/install-report.json`, JSON.stringify(report, null, 2) + "\n");
if (report.failures.length > 0) throw new Error(report.failures.join("; "));
console.log(JSON.stringify({ written: report.written, maps: report.maps.length, editorAnimation: report.editorAnimation, failures: 0 }, null, 2));
