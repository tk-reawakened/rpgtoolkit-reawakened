/// <reference types="node" />

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BinaryReader, readMainFile, writeMainFile } from "@tk-reawakened/core";
import {
  STARTER_DEFINITIONS, createDocumentWorkspace, createNewProject, packStarter, parsePackManifest, prepareGamePackage,
  type ContentPack, type StarterDefinition,
} from "@tk-reawakened/editor-model";
import { platformOk } from "@tk-reawakened/platform-services";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const title = join(root, "content-draft", "basic-demo-title");

function diskPack(directory: string): ContentPack {
  const parsed = parsePackManifest(readFileSync(join(directory, "pack.json"), "utf8"));
  if (!parsed.ok) throw new Error(parsed.problems.join(" "));
  return {
    manifest: parsed.manifest,
    read(path) { return readFileSync(join(directory, "files", ...path.split("/"))); },
  };
}

/** Compose the real starter with the owner-only pack without adding it to the published starter catalog. */
export async function createDraftTitleProject() {
  const base = packStarter({ release: "draft", packs: [diskPack(title)] }, "basic-demo-title", { id: "basic-demo-title", excludes: [] });
  const contribute = base.contribute;
  if (contribute === null) throw new Error("the draft title pack is missing");
  const starter: StarterDefinition = {
    ...base,
    contribute() {
      const contribution = contribute();
      return { ...contribution, main: { ...contribution.main, startupPrg: "title.prg" } };
    },
  };
  const host = createMemoryPlatformServices({ files: {} });
  const created = await createNewProject(host.fs, { gameName: "BASIC DEMO", mainFile: "Demo.gam", starters: ["basic-demo", "basic-demo-title"] }, [...STARTER_DEFINITIONS, starter]);
  if (!created.ok) throw new Error(created.message);
  const files = new Map<string, Uint8Array>();
  for (const path of created.written) {
    const bytes = host.bytesOf(path);
    if (bytes === undefined) throw new Error(`the wizard did not write ${path}`);
    files.set(path, bytes);
  }
  // Enable the same standard-controller input policy a creator can turn on in the main-file settings.
  const main = readMainFile(new BinaryReader(files.get(created.mainPath)!, created.mainPath));
  if (!main.ok) throw new Error(main.error.message);
  const configured = writeMainFile({ ...main.value, useJoystick: 1 });
  if (!configured.ok) throw new Error(configured.error.message);
  files.set(created.mainPath, configured.value);
  return { files, mainPath: created.mainPath };
}

/** The same packaging route used by Export, including the install descriptor and integrity values. */
export async function exportDraftTitleProject({ files, mainPath }: Awaited<ReturnType<typeof createDraftTitleProject>>) {
  const host = createMemoryPlatformServices({ files: {} });
  for (const [path, bytes] of files) host.seed(path, bytes);
  const workspace = createDocumentWorkspace({ projectId: "draft-title", services: host });
  try {
    const outcome = await prepareGamePackage({
      projectId: "draft-title", signal: new AbortController().signal, checkInputState: null, workspace, mainPath, version: "0.1.0",
      services: {
        fs: host.fs,
        packageExport: {
          async sha256(bytes) { return platformOk(createHash("sha256").update(bytes).digest("hex")); },
          async downloadFile() { return platformOk(undefined); },
        },
      },
    });
    if (!outcome.ok) throw new Error(outcome.message);
    return outcome.value;
  } finally {
    workspace.dispose();
  }
}
