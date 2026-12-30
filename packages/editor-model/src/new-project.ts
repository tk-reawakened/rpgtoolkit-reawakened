import {
  ASSET_FOLDERS,
  DEFAULT_MOVEMENT_SCAN_CODES,
  createEmptyBoard,
  createEmptyCharacter,
  createEmptyMainFile,
  foldPath,
  tilesetDetail,
  writeBoard,
  writeCharacter,
  writeMainFile,
  writeTileset,
  type AssetKind,
  type Board,
  type Character,
  type MainFile,
} from "@tk-reawakened/core";
import type { FileSystemService } from "@tk-reawakened/platform-services";
import type { WizardHistory } from "./wizard-history.ts";
import { packStarter, type ContentCatalog } from "./content-pack.ts";
import { BUNDLED_CATALOG } from "./bundled-content.ts";
import { reservedFolder, unusableName } from "./reserved-folders.ts";

/**
 * Creating a project (T-04, `docs/spec/formats/packaging-and-paths.md#new-project`): a game name, a main file, the 14 reserved
 * folders and, only when the author asks for them, starter contents. The plan is made first and is a pure value (nothing
 * is read or written); creating it compares every path with the destination, writes nothing that would replace a file, and
 * writes the main file last (ADR 0022 D4.2) so a failure never leaves a main file that points at missing starter files.
 */

/** The most characters a game name can have. */
export const NEW_PROJECT_MAX_NAME = 100;

/** The main file's folder inside the project (`docs/spec/formats/packaging-and-paths.md#new-project`). */
export const MAIN_FOLDER = "Main";

const ASSET_KINDS = Object.keys(ASSET_FOLDERS) as AssetKind[];

/** One thing the author may ask to have copied in. `unavailable` is a reason, or `null` when the item can be chosen. */
export interface StarterItem {
  readonly id: string;
  /** The item's name in the wizard. */
  readonly label: string;
  /** What it is, in plain words. */
  readonly description: string;
  /** What choosing it writes and stores, as a sentence; `Nothing is copied` when it only stores a name. */
  readonly writes: string;
  /** Who made the material and under which licence; the evidence that it may be redistributed. */
  readonly provenance: string;
  /** Why the item cannot be chosen, or `null` when it can. An unavailable item writes nothing and is never replaced. */
  readonly unavailable: string | null;
  /** Ids of items that set the same main-file fields; this item cannot be chosen together with any of them. */
  readonly excludes?: readonly string[];
}

/** What choosing a starter item adds to the project. */
export interface StarterContribution {
  /** Files below the project root whose bytes are known now, by project-relative path with `/`. */
  readonly files: readonly { readonly path: string; readonly bytes: Uint8Array }[];
  /** Starter paths a deferred content payload supplies at install time; they are absent from `files` until verified. */
  readonly deferred?: readonly string[];
  /** Main-file fields the item sets. */
  readonly main: Partial<Pick<MainFile, "startupPrg" | "initBoard" | "initChar" | "menuPlugin" | "fightPlugin" | "gameOverPrg" | "fightingDisabled" | "packagePlugins">>;
}

/** An item and, when it is available, how it contributes. */
export interface StarterDefinition extends StarterItem {
  readonly contribute: (() => StarterContribution) | null;
  /**
   * An async check run once, before anything is planned or written, for an item whose bytes must be verified first (a
   * content pack's recorded sizes and hashes). It answers a problem to report, or `null`; a problem writes nothing.
   */
  readonly verify?: () => Promise<string | null>;
}

/** Plain ASCII, so each character is its own byte in the Windows-1252 text a program is stored as. */
const START_PROGRAM = [
  "// Start-up program: runs once before the first board.",
  'mwin("Welcome to your new game!")',
  "wait()",
  "mwincls()",
  "",
].join("\r\n");

function writeOrThrow(label: string, written: { readonly ok: true; readonly value: Uint8Array } | { readonly ok: false; readonly error: { readonly message: string } }): Uint8Array {
  if (!written.ok) throw new Error(`The starter ${label} could not be written: ${written.error.message}`);
  return written.value;
}

/** The 20 by 15 board with two layers and no tiles that the board creator's defaults give. */
function startBoard(): Board {
  const base = createEmptyBoard();
  const cells = 20 * 15 * 2;
  return {
    ...base,
    sizeX: 20,
    sizeY: 15,
    sizeL: 2,
    coordType: 0,
    tileMatrix: new Array<number>(cells).fill(0),
    tileRuns: [{ lutIndex: 0, count: cells, marker: true }],
    layerTitles: ["", "", ""],
  };
}

/** A character at the newest minor with no graphics: eight empty movement and idle animations and six empty stances. */
function startCharacter(): Character {
  const base = createEmptyCharacter();
  return {
    ...base,
    minor: 8,
    name: "Hero",
    stats: { ...base.stats, hp: 10, maxHp: 10, level: 1 },
    movementAnimations: new Array<string>(8).fill(""),
    battleStances: new Array<string>(6).fill(""),
    idleAnimations: new Array<string>(8).fill(""),
    idleTime: 3,
    speed: 0.05,
    customStances: [],
    vectorBases: [],
  };
}

/** Original grass, path and water swatches for the first-board exercise (MIT). */
function starterTiles() {
  const detail = tilesetDetail(1);
  if (detail === undefined) throw new Error("The starter tileset requires 32px RGB tiles.");
  const colours = [
    [[76, 131, 66], [100, 154, 82]],
    [[146, 110, 74], [177, 140, 95]],
    [[53, 107, 163], [81, 146, 190]],
  ] as const;
  const tiles = colours.map(([base, accent], tile) => {
    const pixels = new Uint8Array(detail.size * detail.size * detail.bytesPerPixel);
    for (let x = 0; x < detail.size; x++) for (let y = 0; y < detail.size; y++) {
      const marked = tile === 2 ? (y + (x >> 3)) % 8 === 0 : (x * 13 + y * 7) % (tile === 0 ? 17 : 23) === 0;
      pixels.set(marked ? accent : base, (x * detail.size + y) * detail.bytesPerPixel);
    }
    return { pixels };
  });
  return { path: `${ASSET_FOLDERS.tiles}/starter.tst`, bytes: writeOrThrow("starter tiles", writeTileset({ version: 20, detail, tiles, residue: new Uint8Array() })) };
}

/** Every item the wizard lists, available or not, in the order it is shown and written. */
export const STARTER_DEFINITIONS: readonly StarterDefinition[] = [
  {
    id: "start-program",
    label: "Start-up program",
    description: "A short program that shows a welcome message when the game starts.",
    writes: "Prg/start.prg, and the main file's start-up program is start.prg.",
    provenance: "Written for this project; MIT, like the repository.",
    unavailable: null,
    contribute: () => ({ files: [{ path: `${ASSET_FOLDERS.programs}/start.prg`, bytes: Uint8Array.from(START_PROGRAM, (character) => character.charCodeAt(0)) }], main: { startupPrg: "start.prg" } }),
  },
  {
    id: "start-board",
    label: "Empty start board",
    description: "A blank 20 by 15 board with two layers, no tiles and no background, for the game to begin on.",
    writes: "Boards/start.brd, and the main file's first board is start.brd.",
    provenance: "Generated by the editor's board writer; it contains no artwork.",
    unavailable: null,
    contribute: () => ({ files: [{ path: `${ASSET_FOLDERS.boards}/start.brd`, bytes: writeOrThrow("board", writeBoard(startBoard())) }], main: { initBoard: "start.brd" } }),
  },
  {
    id: "start-character",
    label: "Empty first character",
    description: "A character named Hero with starting health and level but no graphics, for the player to control.",
    writes: "Chrs/start.tem, and the main file's first character is start.tem.",
    provenance: "Generated by the editor's character writer; it contains no artwork.",
    unavailable: null,
    contribute: () => ({ files: [{ path: `${ASSET_FOLDERS.characters}/start.tem`, bytes: writeOrThrow("character", writeCharacter(startCharacter())) }], main: { initChar: "start.tem" } }),
  },
  {
    id: "builtin-menu-battle",
    label: "Built-in menu and battle",
    description: "Use the engine's own menu and battle systems.",
    writes: "Nothing is copied; the main file names tk3menu.dll and tk3fight.dll, which the engine maps to its built-in packages.",
    provenance: "The stock_menu and stock_battle packages in this repository's stock folder; MIT.",
    unavailable: null,
    contribute: () => ({ files: [], main: { menuPlugin: "tk3menu.dll", fightPlugin: "tk3fight.dll" } }),
  },
  {
    id: "tiles",
    label: "Default tiles",
    description: "Three starter tiles for drawing boards: grass, path and water.",
    writes: "Tiles/starter.tst; pick a tile from this set when editing a board.",
    provenance: "Original geometric art generated by this repository; MIT.",
    unavailable: null,
    contribute: () => ({ files: [starterTiles()], main: {} }),
  },
  {
    id: "system-programs",
    label: "System programs",
    description: "Ready-made game-over and system programs.",
    writes: "Nothing.",
    provenance: "None: only the built-in menu and battle packages are rights-cleared.",
    unavailable: "No rights-cleared system programs are shipped beyond the built-in menu and battle. Write your own in Prg.",
    contribute: null,
  },
  // The music and sound effects change no main-file field, so they combine with every other item, the Demo included.
  packStarter(BUNDLED_CATALOG, "starter-audio", { id: "music", excludes: [] }),
  // The Demo cannot be offered until the Hero and Mum source terms and the artwork have been approved.
  {
    ...packStarter(BUNDLED_CATALOG, "basic-demo-opening", { id: "basic-demo", excludes: ["start-program", "start-board", "start-character"] }),
    writes: "Nothing.",
    unavailable: "BASIC DEMO! is not available until its artwork is reviewed and the Hero and Mum source terms are verified.",
    contribute: null,
  },
  // Optional extras: unchecked by default; independent of the exclusive Demo item.
  packStarter(BUNDLED_CATALOG, "people-creatures-extras", { id: "people-creatures-extras", excludes: [] }),
];

/** The catalogue as data for a wizard: availability and provenance without the means to build. */
export const STARTER_ITEMS: readonly StarterItem[] = STARTER_DEFINITIONS.map(({ contribute: _contribute, verify: _verify, ...item }) => item);

/**
 * The Demo item with the BASIC DEMO! title joined to it, for a host that provides the title pack's deferred payload.
 * Choosing the Demo then writes the approved title files and sets `startupPrg = title.prg`; the title is verified with
 * everything else before the project is written. A host without a payload reader gets `null` and keeps the plain Demo.
 */
export function demoWithTitleStarter(catalog: ContentCatalog): StarterDefinition | null {
  const demo = STARTER_DEFINITIONS.find((item) => item.id === "basic-demo");
  if (demo === undefined || demo.unavailable !== null || demo.contribute === null) return null;
  const title = packStarter(catalog, "basic-demo-title", { id: "basic-demo-title", excludes: [], main: { startupPrg: "title.prg" } });
  if (title.unavailable !== null || title.contribute === null) return null;
  return {
    ...demo,
    label: `${demo.label} with the title screen`,
    description: `${demo.description} Includes ${title.label}.`,
    writes: `${demo.writes} ${title.writes}`,
    provenance: `${demo.provenance} ${title.provenance}`,
    verify: async () => {
      const demoFailure = await demo.verify?.();
      if (demoFailure !== undefined && demoFailure !== null) return demoFailure;
      return (await title.verify?.()) ?? null;
    },
    contribute: () => {
      const base = demo.contribute!();
      const extra = title.contribute!();
      return {
        files: [...base.files, ...extra.files],
        deferred: [...(base.deferred ?? []), ...(extra.deferred ?? [])],
        main: { ...base.main, ...extra.main },
      };
    },
  };
}

/** The catalogue a host offers when it can read the title payload; the plain catalogue otherwise. */
export function startersWithTitle(catalog: ContentCatalog): readonly StarterDefinition[] {
  const demo = demoWithTitleStarter(catalog);
  return demo === null ? STARTER_DEFINITIONS : STARTER_DEFINITIONS.map((item) => (item.id === "basic-demo" ? demo : item));
}

export interface NewProjectSettings {
  /** The game's title, stored in the main file. */
  readonly gameName: string;
  /** The main file's name inside `Main/`, with or without `.gam`. */
  readonly mainFile: string;
  /** The ids of the starter items to copy in; none by default. */
  readonly starters: readonly string[];
}

export const DEFAULT_NEW_PROJECT: NewProjectSettings = { gameName: "", mainFile: "", starters: [] };

export interface NewProjectProblem {
  readonly field: keyof NewProjectSettings;
  readonly message: string;
}

/** The game name with `\`, `/`, `:`, space and `.` removed: the project folder name the 3.1 editor used. */
export function folderSafeName(name: string): string {
  return name.replace(/[\\/: .]/g, "");
}

/** The main file name suggested for a game name: its folder-safe form with `.gam`, or `""` when that is empty. */
export function suggestedMainFile(gameName: string): string {
  const safe = folderSafeName(gameName.trim());
  return safe === "" ? "" : `${safe}.gam`;
}

/** The main file's name as stored: `.gam` is added when it is missing. */
export function mainFileName(input: string): string {
  const trimmed = input.trim();
  return /\.gam$/i.test(trimmed) ? trimmed : `${trimmed}.gam`;
}

const PORTABLE_BAD = /[<>:"|?*\u0000-\u001f]/;

/** Every reason these settings cannot make a project, each on the field to blame. Empty when they can. */
export function validateNewProject(settings: NewProjectSettings, definitions: readonly StarterDefinition[] = STARTER_DEFINITIONS): readonly NewProjectProblem[] {
  const problems: NewProjectProblem[] = [];
  const name = settings.gameName.trim();
  if (name === "") problems.push({ field: "gameName", message: "Give the game a name." });
  else if (name.length > NEW_PROJECT_MAX_NAME) problems.push({ field: "gameName", message: `A game name has at most ${NEW_PROJECT_MAX_NAME} characters.` });
  else if (/[\u0000-\u001f]/.test(name)) problems.push({ field: "gameName", message: "A game name is one line of text." });
  else if (folderSafeName(name) === "") problems.push({ field: "gameName", message: "The name needs at least one character other than \\ / : . and space, because the project folder name is made from it." });

  const file = mainFileName(settings.mainFile);
  const stem = file.slice(0, -".gam".length);
  const unusable = settings.mainFile.trim() === "" ? "Give the main file a name." : unusableName(file);
  if (unusable !== null) problems.push({ field: "mainFile", message: unusable });
  else if (stem.trim() === "" || stem.startsWith(" ")) problems.push({ field: "mainFile", message: "The main file needs a name before .gam." });
  else if (PORTABLE_BAD.test(file) || /[ .]$/.test(stem)) problems.push({ field: "mainFile", message: 'The main file name cannot hold < > : " | ? * or a control character, and cannot end in a space or a dot.' });

  const seen = new Set<string>();
  for (const id of settings.starters) {
    const item = definitions.find((candidate) => candidate.id === id);
    if (item === undefined) problems.push({ field: "starters", message: `"${id}" is not a starter item.` });
    else if (item.unavailable !== null || item.contribute === null) problems.push({ field: "starters", message: `${item.label} is not available: ${item.unavailable ?? "it has no material to copy."}` });
    else if (seen.has(id)) problems.push({ field: "starters", message: `${item.label} is chosen twice.` });
    else {
      const clash = item.excludes?.find((other) => settings.starters.includes(other));
      if (clash !== undefined) problems.push({ field: "starters", message: `${item.label} sets the game's start itself, so it cannot be chosen together with ${definitions.find((candidate) => candidate.id === clash)?.label ?? clash}. Untick one of them.` });
    }
    seen.add(id);
  }
  return problems;
}

export interface PlannedFile {
  /** The project-relative path, with `/`. */
  readonly path: string;
  readonly bytes: Uint8Array;
  /** The main file is written last. */
  readonly role: "starter" | "main";
}

/** What creating the project will do, before anything is read or written. */
export interface NewProjectPlan {
  /** The 14 reserved folders, in the order the spec lists them, then `Main`: all project-relative. */
  readonly folders: readonly string[];
  /** The files whose bytes are known now, in order: starter files, then the main file. */
  readonly files: readonly PlannedFile[];
  /** Starter paths that only the verified install can supply (a deferred content payload); not in `files`. */
  readonly deferred: readonly string[];
  /** The main file's project-relative path. */
  readonly mainPath: string;
  /** The `Game/<folder-safe name>` folder that must not exist, because a host would read the type folders from it. */
  readonly reservedGameFolder: string;
}

export type PlanResult = { readonly ok: true; readonly plan: NewProjectPlan } | { readonly ok: false; readonly problems: readonly NewProjectProblem[] };

/** The main file of a project: minor 9, the template fields of `docs/spec/formats/packaging-and-paths.md#new-project`, and `contributions`. */
function buildMainFile(settings: NewProjectSettings, contributions: readonly StarterContribution[]): MainFile {
  const base = createEmptyMainFile();
  const fields = Object.assign({}, ...contributions.map((contribution) => contribution.main)) as StarterContribution["main"];
  return {
    ...base,
    minor: 9,
    registrationFlag: 1,
    projectPath: `Game\\${folderSafeName(settings.gameName.trim())}\\`,
    gameTitle: settings.gameName.trim(),
    screenType: 1,
    languageFile: "0english.lng",
    menuKey: 13,
    activationKey: 32,
    fightType: 0,
    chances: 20,
    mouseCursor: "TK DEFAULT",
    transparent: { r: 255, g: 0, b: 0 },
    pathfindHeuristic: 2,
    pathColor: { r: 255, g: 255, b: 255 },
    movementControls: 5,
    movementScanCodes: [...DEFAULT_MOVEMENT_SCAN_CODES],
    ...fields,
  };
}

/** Plan the project: the folders, the starter files and the main file. Pure; a problem is returned, never thrown for a bad answer. */
export function planNewProject(settings: NewProjectSettings, definitions: readonly StarterDefinition[] = STARTER_DEFINITIONS): PlanResult {
  const problems = validateNewProject(settings, definitions);
  if (problems.length > 0) return { ok: false, problems };
  const chosen = definitions.filter((definition) => settings.starters.includes(definition.id));
  const contributions = chosen.map((definition) => definition.contribute!());
  const folders = [...ASSET_KINDS.map((kind) => reservedFolder({ projectFolder: "" }, kind)), MAIN_FOLDER];
  const files: PlannedFile[] = contributions.flatMap((contribution) => contribution.files.map((file): PlannedFile => ({ ...file, role: "starter" })));
  // Keep every contribution's deferred path for the conflict checks; two items may name the same one.
  const deferredPaths = contributions.flatMap((contribution) => contribution.deferred ?? []);
  const deferred = [...new Set(deferredPaths)].sort();
  // Deferred paths are written by the verified install, so they take part in every path check even though they carry no bytes here.
  const plannedPaths = [...files.map((file) => file.path), ...deferredPaths];
  const duplicate = plannedPaths.find((path, index) => plannedPaths.findIndex((other) => foldPath(other) === foldPath(path)) !== index);
  if (duplicate !== undefined) return { ok: false, problems: [{ field: "starters", message: `Two starter items both write ${duplicate}.` }] };
  const directorySpellings = new Map<string, string>();
  const plannedFiles = new Map<string, string>();
  for (const path of plannedPaths) {
    const parts = path.split("/");
    for (let index = 1; index < parts.length; index += 1) {
      const directory = parts.slice(0, index).join("/");
      const folded = foldPath(directory);
      const fileAtDirectory = plannedFiles.get(folded);
      if (fileAtDirectory !== undefined) {
        return { ok: false, problems: [{ field: "starters", message: `Starter path ${fileAtDirectory} is a file, but ${directory} is needed as a folder.` }] };
      }
      const previous = directorySpellings.get(folded);
      if (previous !== undefined && previous !== directory) {
        return { ok: false, problems: [{ field: "starters", message: `Starter paths use both ${previous} and ${directory} for the same folder.` }] };
      }
      directorySpellings.set(folded, directory);
    }
    const fileDirectory = directorySpellings.get(foldPath(path));
    if (fileDirectory !== undefined) {
      return { ok: false, problems: [{ field: "starters", message: `Starter path ${path} is a file, but ${fileDirectory} is needed as a folder.` }] };
    }
    plannedFiles.set(foldPath(path), path);
  }
  for (const folder of folders) {
    const folded = foldPath(folder);
    const previous = directorySpellings.get(folded);
    if (previous !== undefined && previous !== folder) {
      return { ok: false, problems: [{ field: "starters", message: `Starter paths use ${previous} where the project needs ${folder}.` }] };
    }
    const file = plannedFiles.get(folded);
    if (file !== undefined) {
      return { ok: false, problems: [{ field: "starters", message: `Starter path ${file} is a file, but the project needs ${folder} as a folder.` }] };
    }
    directorySpellings.set(folded, folder);
  }
  const mainPath = `${MAIN_FOLDER}/${mainFileName(settings.mainFile)}`;
  if (plannedFiles.has(foldPath(mainPath)) || directorySpellings.has(foldPath(mainPath))) {
    return { ok: false, problems: [{ field: "starters", message: `A starter path conflicts with the main file ${mainPath}.` }] };
  }
  const written = writeMainFile(buildMainFile(settings, contributions));
  if (!written.ok) return { ok: false, problems: [{ field: "gameName", message: `The main file could not be written: ${written.error.message}` }] };
  files.push({ path: mainPath, bytes: written.value, role: "main" });
  return { ok: true, plan: { folders, files, mainPath, deferred, reservedGameFolder: `Game/${folderSafeName(settings.gameName.trim())}` } };
}

/** The part of the file system a project is made with: the destination folder is its root. */
export type NewProjectStorage = Pick<FileSystemService, "list" | "write" | "createFolder" | "stat">;

/** One planned path that the destination already holds and therefore prevents creation. */
export interface ProjectConflict {
  readonly path: string;
  readonly message: string;
}

export type CreateProjectResult =
  | {
      readonly ok: true;
      /** The main file's path, as it is spelled in the destination. */
      readonly mainPath: string;
      /** Files written now. */
      readonly written: readonly string[];
    }
  | { readonly ok: false; readonly reason: "invalid"; readonly problems: readonly NewProjectProblem[]; readonly message: string }
  | { readonly ok: false; readonly reason: "conflicts"; readonly conflicts: readonly ProjectConflict[]; readonly message: string }
  | {
      readonly ok: false;
      readonly reason: "failed";
      readonly message: string;
      /** What reached the destination before the failure; it is kept (ADR 0022 D4.2). */
      readonly written: readonly string[];
      /** What was not written, the failed item first. */
      readonly pending: readonly string[];
    };


interface Listing {
  /** Folded name to the entry as stored. */
  readonly entries: Map<string, { readonly name: string; readonly kind: "file" | "directory" | "link" }>;
}

/** Counts include only completed operations in this phase. A phase with no known total is indeterminate. */
export type NewProjectProgress = { readonly label: string; readonly completed: number; readonly total: number }
  | { readonly label: string; readonly completed?: never; readonly total?: never };

/**
 * Create the project in the destination (T-04). Every planned path is checked first: any existing destination file blocks
 * creation, even when its bytes match the planned output, and type mismatches are reported without writing anything.
 * Folders are then made, starter files written, and the main file last. The wizard never deletes files. This check before
 * the write is not atomic: an external program can create a file between the check and write, and the wizard may replace
 * it. Names are compared ASCII-folded; differently-cased existing reserved asset folders are refused because stored
 * references use their canonical spelling, which may not resolve on case-sensitive storage.
 */
export async function createNewProject(
  storage: NewProjectStorage, settings: NewProjectSettings, definitions: readonly StarterDefinition[] = STARTER_DEFINITIONS,
  history?: WizardHistory, report?: (progress: NewProjectProgress) => void,
): Promise<CreateProjectResult> {
  const problems = validateNewProject(settings, definitions);
  if (problems.length > 0) return { ok: false, reason: "invalid", problems, message: problems[0]!.message };
  if (settings.starters.length > 0) report?.({ label: "Checking starter content…" });
  // A pack-backed item is verified against its recorded hashes before anything is planned, so a bad bundle writes nothing.
  for (const definition of definitions) {
    if (!settings.starters.includes(definition.id) || definition.verify === undefined) continue;
    const refusal = await definition.verify();
    if (refusal !== null) return { ok: false, reason: "failed", message: `${definition.label} was not copied because its content failed verification: ${refusal.replace(/\.$/, "")}. Nothing was written.`, written: [], pending: [] };
  }
  const planned = planNewProject(settings, definitions);
  if (!planned.ok) return { ok: false, reason: "invalid", problems: planned.problems, message: planned.problems[0]!.message };
  const { plan } = planned;
  // Every verified contribution carries its bytes. A starter that still names deferred paths was not verified, and writing
  // the project without them would leave a main file pointing at files that were never installed.
  if (plan.deferred.length > 0) {
    return { ok: false, reason: "failed", message: `The starter content names ${plan.deferred.join(", ")} as deferred and did not verify it. Nothing was written.`, written: [], pending: plan.files.map((file) => file.path) };
  }

  report?.({ label: "Checking the project folder…" });
  const listings = new Map<string, Listing>();
  const unreadable = (path: string, message: string): CreateProjectResult => ({ ok: false, reason: "failed", message: `Could not read ${path === "" ? "the destination folder" : path}: ${message}`, written: [], pending: plan.files.map((file) => file.path) });
  const listing = async (folder: string): Promise<Listing | { readonly failure: string }> => {
    const key = foldPath(folder);
    const known = listings.get(key);
    if (known !== undefined) return known;
    const listed = await storage.list(folder);
    const entries: Listing["entries"] = new Map();
    if (!listed.ok) {
      // The destination itself must exist; a missing reserved folder is simply empty.
      if (folder === "" || listed.error.code !== "not-found") return { failure: listed.error.message };
    } else {
      for (const entry of listed.value) {
        const key = foldPath(entry.name);
        const previous = entries.get(key);
        if (previous !== undefined) return { failure: `${previous.name} and ${entry.name} have the same case-insensitive name.` };
        entries.set(key, entry);
      }
    }
    const made = { entries };
    listings.set(key, made);
    return made;
  };

  const root = await listing("");
  if ("failure" in root) return unreadable("", root.failure);
  const conflicts: ProjectConflict[] = [];
  const reserved = root.entries.get(foldPath("Game"));
  if (reserved !== undefined && reserved.kind === "directory") {
    const inner = await listing(reserved.name);
    if ("failure" in inner) return unreadable(reserved.name, inner.failure);
    const clash = inner.entries.get(foldPath(plan.reservedGameFolder.slice("Game/".length)));
    if (clash !== undefined) conflicts.push({ path: `${reserved.name}/${clash.name}`, message: `${reserved.name}/${clash.name} exists, and the editor would read this project's folders from it instead of from the project root.` });
  } else if (reserved?.kind === "link") {
    conflicts.push({ path: reserved.name, message: `${reserved.name} is a link; the editor cannot safely check where this project's folders would be read from.` });
  }

  const toMake: string[] = [];
  for (const folder of plan.folders) {
    const existing = root.entries.get(foldPath(folder));
    if (existing === undefined) toMake.push(folder);
    else if (existing.kind !== "directory") conflicts.push({ path: existing.name, message: `${existing.name} is a ${existing.kind === "file" ? "file" : "link"}, and the project needs a folder of that name.` });
    else if (folder !== MAIN_FOLDER && existing.name !== folder) conflicts.push({
      path: existing.name,
      message: `${existing.name} uses different casing from the reserved folder ${folder}; the editor's stored references use ${folder}, which may not resolve on case-sensitive storage.`,
    });
  }

  /** Resolve each component independently so nested starter paths cannot hide a file or link in an ancestor. */
  const resolvePath = async (path: string): Promise<{ readonly path: string; readonly conflict?: ProjectConflict; readonly failure?: string }> => {
    const parts = path.split("/");
    let parent = "";
    const resolved: string[] = [];
    for (let index = 0; index < parts.length; index += 1) {
      const part = parts[index]!;
      const current = await listing(parent);
      if ("failure" in current) return { path, failure: `${parent}: ${current.failure}` };
      const existing = current.entries.get(foldPath(part));
      const final = index === parts.length - 1;
      if (existing === undefined) {
        resolved.push(part, ...parts.slice(index + 1));
        break;
      }
      const actual = [...resolved, existing.name].join("/");
      if (final) {
        const message = existing.kind === "file"
          ? `${actual} already exists; the editor refuses existing files, even when their contents match. Choose another folder or name, or remove it yourself.`
          : `${actual} is a ${existing.kind === "directory" ? "folder" : "link"}, and the project needs a file of that name.`;
        return { path: actual, conflict: { path: actual, message } };
      }
      if (existing.kind !== "directory") {
        return { path: actual, conflict: { path: actual, message: `${actual} is a ${existing.kind === "file" ? "file" : "link"}, and the project needs a folder of that name.` } };
      }
      resolved.push(existing.name);
      parent = resolved.join("/");
    }
    return { path: resolved.join("/") };
  };

  const actions: { readonly file: PlannedFile; readonly path: string }[] = [];
  for (const file of plan.files) {
    const resolved = await resolvePath(file.path);
    if (resolved.failure !== undefined) return unreadable(resolved.path, resolved.failure);
    if (resolved.conflict !== undefined && !conflicts.some((conflict) => foldPath(conflict.path) === foldPath(resolved.conflict!.path))) conflicts.push(resolved.conflict);
    const parts = resolved.path.split("/");
    for (let index = 1; index < parts.length; index += 1) {
      const folder = parts.slice(0, index).join("/");
      if (!toMake.some((existing) => foldPath(existing) === foldPath(folder))) {
        const stat = await storage.stat(folder);
        if (stat.ok) continue;
        if (stat.error.code !== "not-found") return unreadable(folder, stat.error.message);
        toMake.push(folder);
      }
    }
    actions.push({ file, path: resolved.path });
  }
  if (conflicts.length > 0) {
    const first = conflicts[0]!;
    return { ok: false, reason: "conflicts", conflicts, message: conflicts.length === 1 ? `${first.message} Nothing was written.` : `${conflicts.length} conflicting paths were found, starting with: ${first.message} Nothing was written.` };
  }

  const written: string[] = [];
  const failed = (message: string, pending: readonly string[]): CreateProjectResult => ({ ok: false, reason: "failed", message, written, pending });
  const todo = actions;
  // The group naming every planned destination, absent ones included, is durably recorded before the first write (D12.10 item 6).
  const group = history === undefined ? null : await history.begin("New project", todo.map((action) => action.path));
  if (group !== null && !group.ok) {
    return { ok: false, reason: "failed", message: `The project was not created because its history checkpoint could not be recorded: ${group.message}. Nothing was written.`, written, pending: todo.map((action) => action.path) };
  }
  for (const [completed, folder] of toMake.entries()) {
    report?.({ label: "Creating project folders…", completed, total: toMake.length });
    const made = await storage.createFolder(folder);
    if (!made.ok) return failed(`Could not create the folder ${folder}: ${made.error.message} ${describeProgress(written, todo.map((action) => action.path))}`, todo.map((action) => action.path));
  }
  for (const [index, action] of todo.entries()) {
    report?.(action.file.role === "main"
      ? { label: "Saving the main file…" }
      : { label: "Importing starter content…", completed: index, total: todo.length - 1 });
    const result = await storage.write(action.path, action.file.bytes);
    if (!result.ok) {
      const pending = todo.slice(index).map((item) => item.path);
      const leftover = await describeLeftover(storage, action.path);
      const reason = `${result.error.message.replace(/\.$/, "")}.${leftover === "" ? "" : ` ${leftover}`}`;
      return failed(`Could not write ${action.path}: ${reason} ${describeProgress(written, pending)}`, pending);
    }
    written.push(action.path);
    if (group !== null && history !== undefined) {
      const recorded = await history.written(group.groupId, action.path, action.file.bytes);
      if (!recorded.ok) {
        return failed(`${action.path} was written, but its history could not be recorded: ${recorded.message} ${describeProgress(written, todo.slice(index + 1).map((item) => item.path))}`, todo.slice(index + 1).map((item) => item.path));
      }
    }
  }
  const main = actions[actions.length - 1]!;
  return { ok: true, mainPath: main.path, written };
}

/**
 * Say what a failed write left at `path`, if anything, and never touch it. The wizard cannot prove that a file at a path it
 * meant to create is its own: another writer can create or replace one between the preflight and this check, or between
 * this check and any delete, and no host offers an exclusive create that would settle ownership. So nothing is deleted —
 * not an empty file and not a partly written one — and the author is told what is there and how to go on.
 */
async function describeLeftover(storage: Pick<NewProjectStorage, "stat">, path: string): Promise<string> {
  const stat = await storage.stat(path);
  if (!stat.ok || stat.value.kind !== "file") return "";
  const ownership = "the editor deletes nothing here, because it cannot prove that file is this write's own and not another program's";
  return stat.value.size === 0
    ? `An empty file is at ${path}; ${ownership}. Remove it yourself before running the wizard again.`
    : `A partly written file is at ${path} and is kept; ${ownership}. Remove it yourself before running the wizard again.`;
}

/** A sentence that says what a failed creation left behind and how to finish it. */
function describeProgress(written: readonly string[], pending: readonly string[]): string {
  const parts = [`Written: ${written.length === 0 ? "nothing" : written.join(", ")}.`];
  parts.push(`Not written: ${pending.join(", ")}.`, "Nothing that existed before was changed, and the editor deleted nothing.");
  return parts.join(" ");
}
