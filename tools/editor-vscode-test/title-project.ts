/// <reference types="node" />

import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { BinaryReader, readMainFile, writeMainFile } from "@tk-reawakened/core";
import { createBundledCatalog, createDocumentWorkspace, createNewProject, prepareGamePackage, startersWithTitle, type BundledDeferred } from "@tk-reawakened/editor-model";
import { platformOk } from "@tk-reawakened/platform-services";
import { createMemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { copyPayloads } from "@tk-reawakened/content-tools/payloads";

const root = fileURLToPath(new URL("../../", import.meta.url));

/** A created title project: every written file and the main file's project path. */
export interface TitleProject {
  readonly files: ReadonlyMap<string, Uint8Array>;
  readonly mainPath: string;
}

/**
 * Compose the real starter exactly as a host does: copy the release's deferred payload with the same copier the browser
 * and VS Code builds use, read it through `readDeferred`, and let `startersWithTitle` join the title to the Demo. This is
 * the integration proof for the deferred path, so it reads the real 44 MB MP4 once; the unit tests cover the refusal paths
 * with small fixtures.
 */
export async function createTitleProject(): Promise<TitleProject> {
  const payloadRoot = mkdtempSync(join(tmpdir(), "tkr-title-payload-"));
  try {
    copyPayloads(root, payloadRoot, payloadRoot);
    const readPayload = async (entry: BundledDeferred): Promise<Uint8Array | undefined> => {
      try {
        return new Uint8Array(readFileSync(join(payloadRoot, ...entry.asset.split("/"))));
      } catch {
        return undefined;
      }
    };
    const starters = startersWithTitle(createBundledCatalog(readPayload));
    const host = createMemoryPlatformServices({ files: {} });
    const created = await createNewProject(host.fs, { gameName: "BASIC DEMO", mainFile: "Demo.gam", starters: ["basic-demo"] }, starters);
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
  } finally {
    rmSync(payloadRoot, { recursive: true, force: true });
  }
}

/** The same packaging route used by Export, including the install descriptor and integrity values. */
export async function exportTitleProject({ files, mainPath }: TitleProject) {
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
