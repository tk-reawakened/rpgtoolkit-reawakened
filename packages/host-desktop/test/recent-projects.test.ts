import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, type BigIntStats } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { MAX_RECENT_PROJECTS, projectRootIdentity, readRecentProjects, recentProjectSummaries, recordRecentProject, type RecentProjectRecord } from "../src/recent-projects.ts";

function record(root: string, index: number): RecentProjectRecord {
  return {
    project: { id: `desktop:${index}`, name: `Project ${index}` },
    rootPath: join(root, `Project ${index}`),
    mainPath: `Main/game-${index}.gam`,
    rootIdentity: index.toString(16).padStart(64, "0"),
  };
}

test("recent project entries retain exact mains, reorder, and stay bounded across reads", () => {
  const profile = mkdtempSync(join(tmpdir(), "tkr-recent-projects-"));
  try {
    for (let index = 0; index < MAX_RECENT_PROJECTS + 1; index += 1) {
      assert.equal(recordRecentProject(profile, record(profile, index)).ok, true);
    }
    const recent = readRecentProjects(profile);
    assert.equal(recent.ok, true);
    if (!recent.ok) return;
    assert.equal(recent.value.length, MAX_RECENT_PROJECTS);
    assert.equal(recent.value[0]?.project.id, `desktop:${MAX_RECENT_PROJECTS}`);
    assert.equal(recent.value[0]?.mainPath, `Main/game-${MAX_RECENT_PROJECTS}.gam`);
    assert.equal(recent.value.at(-1)?.project.id, "desktop:1");
    assert.equal(recordRecentProject(profile, recent.value[3]!).ok, true);
    const reopened = readRecentProjects(profile);
    assert.equal(reopened.ok, true);
    if (!reopened.ok) return;
    assert.equal(reopened.value[0]?.mainPath, "Main/game-9.gam");
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
});

test("opening a chosen folder replaces a malformed recents file", () => {
  const profile = mkdtempSync(join(tmpdir(), "tkr-recent-repair-"));
  try {
    writeFileSync(join(profile, "recent-projects.json"), "{broken");
    const malformed = readRecentProjects(profile);
    assert.equal(malformed.ok, false);
    const saved = recordRecentProject(profile, record(profile, 1));
    assert.equal(saved.ok, true);
    if (!saved.ok) return;
    assert.deepEqual(saved.value.map(({ mainPath }) => mainPath), ["Main/game-1.gam"]);
    assert.equal(JSON.parse(readFileSync(join(profile, "recent-projects.json"), "utf8")).projects[0].mainPath, "Main/game-1.gam");
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
});

test("recent project records reject traversal mains and malformed root identities", () => {
  const profile = mkdtempSync(join(tmpdir(), "tkr-recent-reject-"));
  try {
    assert.equal(recordRecentProject(profile, { ...record(profile, 1), mainPath: "Main/../game.gam" }).ok, false);
    assert.equal(recordRecentProject(profile, { ...record(profile, 1), rootIdentity: "not-an-identity" }).ok, false);
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
});

test("filesystem identity detects a replacement directory at the same path", () => {
  const profile = mkdtempSync(join(tmpdir(), "tkr-root-identity-"));
  const root = join(profile, "project");
  try {
    mkdirSync(root);
    const before = projectRootIdentity(root);
    rmSync(root, { recursive: true });
    mkdirSync(root);
    const after = projectRootIdentity(root);
    if (before === null) {
      assert.equal(after, null, "filesystems without a stable identity never gain recent-project authority");
    } else {
      assert.notEqual(after, before, "a replacement directory cannot inherit the old identity");
    }
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
});

test("a folder whose file ID does not fit a Number is still remembered, exactly", () => {
  // NTFS: the record's reuse count sits above bit 48, so these two neighbouring records round to the same Number.
  const folder = (ino: bigint): BigIntStats => ({
    dev: 7n, ino, birthtimeNs: 1_700_000_000_123_456_700n, isSymbolicLink: () => false, isDirectory: () => true,
  }) as BigIntStats;
  const first = (40n << 48n) + 1000n;
  assert.equal(Number(first), Number(first + 1n));
  const identity = projectRootIdentity("unused", () => folder(first));
  assert.match(identity ?? "", /^[a-f0-9]{64}$/);
  assert.notEqual(projectRootIdentity("unused", () => folder(first + 1n)), identity);
});

test("an identity recorded from Number stats is unchanged", () => {
  const root = mkdtempSync(join(tmpdir(), "tkr-root-identity-kept-"));
  try {
    const details = lstatSync(root);
    const identity = projectRootIdentity(root);
    if (identity === null || !Number.isSafeInteger(details.ino)) return; // Nothing could have been recorded here.
    assert.equal(identity, createHash("sha256").update(`${details.dev}:${details.ino}:${details.birthtimeMs}`).digest("hex"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("same-basename recent projects get distinct path-free labels", () => {
  const profile = mkdtempSync(join(tmpdir(), "tkr-recent-labels-"));
  try {
    const first = {
      ...record(profile, 1),
      project: { id: "desktop:first", name: "Game" },
      rootPath: join(profile, "work", "Game"),
      rootIdentity: "a".repeat(64),
    };
    const second = {
      ...record(profile, 2),
      project: { id: "desktop:second", name: "Game" },
      rootPath: join(profile, "samples", "Game"),
      rootIdentity: "b".repeat(64),
    };
    const sameParent = { ...second, project: { ...second.project, id: "desktop:third" }, rootPath: join(profile, "work", "Game"), rootIdentity: "c".repeat(64) };
    const summaries = recentProjectSummaries([first, second, sameParent]);
    assert.match(summaries[0]!.label, /^Game · work · a{8}$/);
    assert.match(summaries[1]!.label, /^Game · samples · b{8}$/);
    assert.notEqual(summaries[0]?.label, summaries[2]?.label);
    assert.deepEqual(Object.keys(summaries[0]!).sort(), ["label", "project"]);
    assert.deepEqual(Object.keys(summaries[0]!.project).sort(), ["id", "name"]);
    assert.equal(JSON.stringify(summaries).includes(profile), false);
  } finally {
    rmSync(profile, { recursive: true, force: true });
  }
});
