/// <reference types="node" />
// Packages BASIC DEMO! with its title screen for the demo site (#5162).
//
//   node tools/editor-vscode-test/demo-package.ts <output directory>
//
// The Demo is made the way the editor's new-project wizard makes it, joined to the title pack, and packaged by the
// ordinary exporter (`prepareGamePackage`), the route `tools/editor-vscode-test/test/starter-title.test.ts` proves. The
// package is never committed: `.github/workflows/canary.yml` runs this on every deploy and writes the result under
// `games/`, where `tools/demo/assemble.mjs` picks it up.

import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createTitleProject, exportTitleProject } from "./title-project.ts";

const out = process.argv[2];
if (out === undefined) {
  console.error("usage: node tools/editor-vscode-test/demo-package.ts <output directory>");
  process.exit(1);
}

const exported = await exportTitleProject(await createTitleProject());
const games = join(resolve(out), "games");
mkdirSync(games, { recursive: true });
writeFileSync(join(games, exported.package.fileName), exported.package.bytes);
writeFileSync(join(games, exported.descriptor.fileName), exported.descriptor.bytes);
console.log(`packaged ${exported.package.fileName}: ${exported.package.bytes.byteLength} bytes, descriptor ${exported.descriptor.fileName}`);
