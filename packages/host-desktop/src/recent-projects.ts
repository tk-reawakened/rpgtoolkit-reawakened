import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, writeFileSync, type BigIntStats } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";

import { platformError, platformOk, type PlatformResult, type ProjectHandle } from "@tk-reawakened/platform-services";

import type { RecentProjectSummary } from "./ipc.ts";

const FILE_NAME = "recent-projects.json";
const VERSION = 1;
export const MAX_RECENT_PROJECTS = 12;

/**
 * A persisted, path-independent filesystem identity. Device, inode and creation time distinguish a directory replaced
 * in place; filesystems that cannot provide that tuple fail closed, requiring the owner to open the folder again.
 * This uses Node's native stat fields on each supported OS (including APFS, NTFS and common Linux filesystems), not a
 * platform-specific inode API or a path-derived guess.
 */
export function projectRootIdentity(
  root: string,
  stat: (path: string) => BigIntStats = (path) => lstatSync(path, { bigint: true }),
): string | null {
  try {
    // Exact integers: an NTFS file ID keeps a reuse count above its low 48 bits, so from the 32nd reuse of a record it
    // does not fit a Number, and such a folder was silently never remembered (#5263).
    const details = stat(root);
    if (details.isSymbolicLink() || !details.isDirectory() || details.ino === 0n || details.birthtimeNs <= 0n) return null;
    // Spelled as Node's non-bigint `birthtimeMs`, so identities recorded before this stay the same.
    const birthtimeMs = Number(details.birthtimeNs / 1_000_000_000n) * 1e3 + Number(details.birthtimeNs % 1_000_000_000n) / 1e6;
    return createHash("sha256").update(`${details.dev}:${details.ino}:${birthtimeMs}`).digest("hex");
  } catch {
    return null;
  }
}

export function recentProjectSummaries(records: readonly RecentProjectRecord[]): readonly RecentProjectSummary[] {
  return records.map(({ project, rootPath, rootIdentity }) => {
    const parent = basename(dirname(rootPath));
    const context = parent === "" ? "" : ` · ${parent}`;
    // A nearby folder name makes duplicate basenames recognizable; the opaque suffix still disambiguates duplicate parents.
    // Neither native path nor ancestors beyond the immediate parent are sent to the renderer.
    return { project, label: `${project.name}${context} · ${rootIdentity.slice(-8)}` };
  });
}

/** Native paths stay in this main-process-only profile record; renderer summaries expose only a project handle and label. */
export interface RecentProjectRecord {
  readonly project: ProjectHandle;
  readonly rootPath: string;
  readonly mainPath: string;
  /** Detect a different directory later placed at a previously trusted path. */
  readonly rootIdentity: string;
}

const exactKeys = (value: object, keys: readonly string[]): boolean => {
  const actual = Object.keys(value);
  return actual.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
};

function validRecord(value: unknown): value is RecentProjectRecord {
  if (typeof value !== "object" || value === null || Array.isArray(value) || !exactKeys(value, ["project", "rootPath", "mainPath", "rootIdentity"])) return false;
  const record = value as Record<string, unknown>;
  const project = record.project;
  if (typeof project !== "object" || project === null || Array.isArray(project) || !exactKeys(project, ["id", "name"])) return false;
  const handle = project as Record<string, unknown>;
  if (typeof handle.id !== "string" || handle.id.length === 0 || typeof handle.name !== "string" || handle.name.length === 0) return false;
  if (typeof record.rootPath !== "string" || !isAbsolute(record.rootPath) || resolve(record.rootPath) !== record.rootPath) return false;
  if (typeof record.mainPath !== "string") return false;
  const parts = record.mainPath.split("/");
  if (parts.length < 2 || parts.some((part) => part === "" || part === "." || part === "..")
    || parts.at(-2)?.toLowerCase() !== "main" || !parts.at(-1)?.toLowerCase().endsWith(".gam")) return false;
  return typeof record.rootIdentity === "string" && /^[a-f0-9]{64}$/.test(record.rootIdentity);
}

function readPath(profileDirectory: string): PlatformResult<readonly RecentProjectRecord[]> {
  let text: string;
  try {
    text = readFileSync(join(profileDirectory, FILE_NAME), "utf8");
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT") return platformOk([]);
    return platformError("io-error", "Recent desktop projects could not be read.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return platformError("invalid-request", "Recent desktop projects are invalid. Open a project folder to replace them.");
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed) || !exactKeys(parsed, ["version", "projects"])) {
    return platformError("invalid-request", "Recent desktop projects are invalid. Open a project folder to replace them.");
  }
  const data = parsed as Record<string, unknown>;
  if (data.version !== VERSION || !Array.isArray(data.projects) || data.projects.length > MAX_RECENT_PROJECTS
    || !data.projects.every(validRecord)) {
    return platformError("invalid-request", "Recent desktop projects are invalid. Open a project folder to replace them.");
  }
  const projects = data.projects as RecentProjectRecord[];
  if (new Set(projects.map(({ project }) => project.id)).size !== projects.length) {
    return platformError("invalid-request", "Recent desktop projects are invalid. Open a project folder to replace them.");
  }
  return platformOk(projects);
}

export function readRecentProjects(profileDirectory: string): PlatformResult<readonly RecentProjectRecord[]> {
  return readPath(profileDirectory);
}

/** Record only after the main process has verified and activated this exact main. */
export function recordRecentProject(
  profileDirectory: string,
  record: RecentProjectRecord,
): PlatformResult<readonly RecentProjectRecord[]> {
  if (!validRecord(record)) return platformError("invalid-request", "The activated project cannot be recorded as recent.");
  const existing = readPath(profileDirectory);
  if (!existing.ok && existing.error.code !== "invalid-request") return existing;
  const previous = existing.ok ? existing.value : [];
  const projects = [record, ...previous.filter(({ project }) => project.id !== record.project.id)].slice(0, MAX_RECENT_PROJECTS);
  try {
    mkdirSync(profileDirectory, { recursive: true });
    writeFileSync(join(profileDirectory, FILE_NAME), `${JSON.stringify({ version: VERSION, projects }, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  } catch {
    return platformError("io-error", "Recent desktop projects could not be saved.");
  }
  return platformOk(projects);
}
