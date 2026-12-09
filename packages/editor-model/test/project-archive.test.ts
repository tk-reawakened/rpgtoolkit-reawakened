// ADR 0048: a whole project goes out as one ZIP and comes back as a new stored project.
import { deepEqual, equal, match, ok } from "node:assert/strict";
import { test } from "node:test";
import { readZip, writeZipArchive } from "@tk-reawakened/core";
import { platformError, platformOk, type StoredProjectDraft } from "@tk-reawakened/platform-services";
import { createMemoryPlatformServices, type MemoryPlatformServices } from "@tk-reawakened/platform-services/testing";
import { importProjectArchive, prepareProjectArchive } from "../src/project-archive.ts";
import type { DocumentWorkspace } from "../src/workspace.ts";

const bytes = (...values: number[]): Uint8Array => Uint8Array.from(values);
const noDocuments = { documents: () => [] } as unknown as DocumentWorkspace;
const signal = new AbortController().signal;

function store(taken: readonly string[] = []) {
  const made: { readonly name: string; readonly services: MemoryPlatformServices; state: "draft" | "kept" | "discarded" }[] = [];
  return {
    made,
    async create(name: string) {
      if (taken.includes(name)) return platformError("already-exists", `${name} is taken.`);
      const project = { id: `browser:${made.length}`, name };
      const services = createMemoryPlatformServices({ project });
      const entry = { name, services, state: "draft" as "draft" | "kept" | "discarded" };
      made.push(entry);
      const draft: StoredProjectDraft = {
        project,
        fs: services.fs,
        commit: async () => { entry.state = "kept"; return platformOk(undefined); },
        discard: async () => { entry.state = "discarded"; },
      };
      return platformOk(draft);
    },
  };
}

async function filesOf(services: MemoryPlatformServices, folder = ""): Promise<string[]> {
  const listed = await services.fs.list(folder);
  if (!listed.ok) return [];
  const found: string[] = [];
  for (const entry of listed.value) {
    const path = folder === "" ? entry.name : `${folder}/${entry.name}`;
    found.push(...entry.kind === "directory" ? await filesOf(services, path) : [path]);
  }
  return found.sort();
}

test("a downloaded project holds every authoring file, leaves the editor's own folders out, and imports back", async () => {
  const source = createMemoryPlatformServices();
  for (const [path, content] of [["Main/Quest.gam", bytes(1)], ["Boards/start.tkrscn", bytes(2)], [".tkr-history/index.json", bytes(3)], [".tkr-exports/Quest.tpk", bytes(4)]] as const) {
    ok((await source.fs.write(path, content)).ok);
  }
  ok((await source.fs.createFolder("Chrs")).ok);
  const archive = await prepareProjectArchive({ workspace: noDocuments, fs: source.fs, name: "My: Quest", signal });
  ok(archive.ok, archive.ok ? "" : archive.message);
  equal(archive.fileName, "My- Quest.zip");
  const entries = readZip(archive.bytes, archive.fileName);
  ok(entries.ok);
  deepEqual(entries.value.map((file) => file.path), ["Boards/start.tkrscn", "Main/Quest.gam"]);

  const target = store(["My- Quest"]);
  const imported = await importProjectArchive({ store: target, fileName: archive.fileName, bytes: archive.bytes });
  ok(imported.ok, imported.ok ? "" : imported.message);
  equal(imported.project.name, "My- Quest (2)", "a taken name gets a number instead of replacing");
  equal(target.made[0]!.state, "kept");
  deepEqual(await filesOf(target.made[0]!.services), ["Boards/start.tkrscn", "Main/Quest.gam"]);
  const empty = await target.made[0]!.services.fs.list("Chrs");
  ok(empty.ok, "an empty folder comes back");
});

test("an import removes the enclosing folder a file manager adds, and its litter", async () => {
  const zipped = writeZipArchive([
    { path: "Quest/Main/Quest.gam", bytes: bytes(1) },
    { path: "Quest/.DS_Store", bytes: bytes(2) },
    { path: "__MACOSX/Quest/Main/._Quest.gam", bytes: bytes(3) },
  ]);
  ok(zipped.ok);
  const target = store();
  ok((await importProjectArchive({ store: target, fileName: "Quest.zip", bytes: zipped.value })).ok);
  deepEqual(await filesOf(target.made[0]!.services), ["Main/Quest.gam"]);
});

test("a ZIP that is not a project makes nothing", async () => {
  const zipped = writeZipArchive([{ path: "notes.txt", bytes: bytes(1) }]);
  ok(zipped.ok);
  const target = store();
  for (const [content, expected] of [[zipped.value, /no \.gam game file/], [bytes(1, 2, 3), /could not be imported/]] as const) {
    const imported = await importProjectArchive({ store: target, fileName: "notes.zip", bytes: content });
    ok(!imported.ok);
    match(imported.message, expected);
  }
  equal(target.made.length, 0);
});
