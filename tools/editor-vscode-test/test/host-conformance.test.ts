// Runs the one host conformance suite of story 11.3 against every host: the browser host and VS Code, as its desktop
// build (which watches files) and its browser build (which does not). Each case is defined once in
// `../conformance/suite.ts`; the desktop editor (15.3) is a page host that watches. A failure names the host and the case.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { equal } from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { CONFORMANCE_CASES, retitled, type ConformanceHost } from "../conformance/suite.ts";
import type { Act } from "../conformance/view.ts";

const fixture = new Uint8Array(readFileSync(new URL("../../../docs/spec/examples/game/Main/example.gam", import.meta.url)));

function gitMetadata(): ReadonlyMap<string, Uint8Array> {
  const root = mkdtempSync(join(tmpdir(), "tkr-scm-conformance-"));
  try {
    execFileSync("git", ["init", "--quiet", root]);
    execFileSync("git", ["-C", root, "config", "user.name", "SCM conformance"]);
    execFileSync("git", ["-C", root, "config", "user.email", "scm-conformance@example.invalid"]);
    execFileSync("git", ["-C", root, "config", "commit.gpgsign", "false"]);
    // Git's background maintenance after a commit deletes files while they are read below (#5382).
    execFileSync("git", ["-C", root, "config", "gc.auto", "0"]);
    execFileSync("git", ["-C", root, "config", "maintenance.auto", "false"]);
    mkdirSync(join(root, "Main"), { recursive: true });
    writeFileSync(join(root, "Main/example.gam"), fixture);
    writeFileSync(join(root, "Main/second.gam"), retitled(fixture, "Second game"));
    execFileSync("git", ["-C", root, "add", "--all"]);
    execFileSync("git", ["-C", root, "commit", "--quiet", "-m", "Initial fixture"]);
    const files = new Map<string, Uint8Array>();
    const visit = (directory: string): void => {
      for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        const relativePath = relative(root, path).replaceAll("\\", "/");
        if (entry.isDirectory()) visit(path);
        else if (entry.isFile() && relativePath.startsWith(".git/")) {
          files.set(relativePath, new Uint8Array(readFileSync(path)));
        }
      }
    };
    visit(root);
    return files;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

let act: Act;
let hosts: readonly { readonly name: string; readonly make: () => ConformanceHost }[] = [];

before(async () => {
  GlobalRegistrator.register();
  // Preact and the hosts read the DOM when they render, so they are imported once the shim is in place.
  const { act: preactAct } = await import("preact/test-utils");
  // One act at a time: a case can press Save and type while the save is held, and two overlapping acts would each
  // swap Preact's render scheduling out from under the other.
  let queue: Promise<void> = Promise.resolve();
  act = (callback) => {
    const run = queue.then(() => preactAct(callback));
    queue = run.catch(() => undefined);
    return run;
  };
  const { createWebConformanceHost } = await import("../conformance/web-host.ts");
  const { createVscodeConformanceHost } = await import("../conformance/vscode-host.ts");
  const { createDesktopConformanceHost } = await import("../conformance/desktop-host.ts");
  hosts = [
    { name: "browser host", make: () => createWebConformanceHost(fixture, act) },
    { name: "desktop host", make: () => createDesktopConformanceHost(fixture, act) },
    { name: "VS Code desktop", make: () => createVscodeConformanceHost(true, fixture, act) },
    { name: "VS Code for the Web", make: () => createVscodeConformanceHost(false, fixture, act) },
  ];
});

test("claimed SCM capability stages and commits in the selected folder", async () => {
  const metadata = gitMetadata();
  for (const entry of hosts) {
    const host = entry.make();
    const claimed = host.capabilities.has("scm");
    equal(claimed, host.scm !== undefined, `${host.name} binds SCM exactly when claimed`);
    if (!claimed) continue;
    const scm = host.scm;
    if (scm === undefined) throw new Error(`${host.name} claims SCM without a service`);
    for (const [path, bytes] of metadata) await host.writeOutside(path, bytes);
    const initial = await scm.status();
    if (!initial.ok) throw new Error(`${host.name} could not inspect its selected repository: ${initial.error.message}`);
    equal(initial.value.length, 0, `${host.name} starts with a clean repository`);
    await host.writeOutside("scm-proof.txt", new TextEncoder().encode("selected folder"));
    const unstaged = await scm.status();
    if (!unstaged.ok) throw new Error(`${host.name} could not report its selected-folder edit: ${unstaged.error.message}`);
    equal(unstaged.value.some((row) => row.path === "scm-proof.txt" && !row.staged), true, `${host.name} reports the selected-folder edit`);
    const staged = await scm.stage("scm-proof.txt");
    if (!staged.ok) throw new Error(`${host.name} could not stage its selected-folder edit: ${staged.error.message}`);
    const committed = await scm.commit("SCM conformance proof");
    if (!committed.ok) throw new Error(`${host.name} could not commit selected-folder content: ${committed.error.message}`);
    const clean = await scm.status();
    if (!clean.ok) throw new Error(`${host.name} could not inspect the repository after commit: ${clean.error.message}`);
    equal(clean.value.length, 0, `${host.name} is clean after commit`);
  }
});

after(() => GlobalRegistrator.unregister());

for (const host of ["browser host", "desktop host", "VS Code desktop", "VS Code for the Web"]) {
  describe(`host conformance: ${host}`, () => {
    for (const conformance of CONFORMANCE_CASES) {
      test(conformance.name, async () => {
        const entry = hosts.find((candidate) => candidate.name === host);
        if (entry === undefined) throw new Error(`no ${host} driver`);
        document.body.replaceChildren();
        await conformance.run(entry.make(), fixture);
      });
    }
  });
}
