import { classifyImageReference, type ActorStance } from "@tk-reawakened/core";

/**
 * The reusable stance presentation contract for the shared sprite editor (story 29.3, #2964;
 * docs/design/definition-authoring-workspace.md#character-appearance-in-detail-story-293-2964 and
 * docs/editor-features.md T-52).
 *
 * This module is pure data: it names the stances a document stores, whether its version stores them, what a preview's
 * reference denotes, and the affected assignments of a walk filename template. It reads no file and keeps no state, so
 * the same list serves the editor's stance browser, its command palette and an enemy-shaped contract fixture.
 */

export const SPRITE_DIRECTIONS = ["South", "North", "East", "West", "North-west", "North-east", "South-west", "South-east"] as const;
export const SPRITE_DIRECTION_CODES = ["S", "N", "E", "W", "NW", "NE", "SW", "SE"] as const;
export type SpriteDirection = (typeof SPRITE_DIRECTIONS)[number];

/** The three definition kinds that share the stance presentation; an enemy shows only its documented battle and custom subset. */
export type SpriteAppearanceKind = "character" | "item" | "enemy";
export type SpriteStanceGroupId = "walk" | "idle" | "battle" | "custom";

/** The fields of `SpriteDocumentSnapshot` this contract reads. */
export interface SpriteStanceFields {
  readonly actorType: SpriteAppearanceKind;
  readonly minor: number;
  readonly movementAnimations: readonly string[];
  readonly idleAnimations: readonly string[];
  readonly battleAnimations: readonly string[];
  readonly customStances: readonly ActorStance[];
}

export interface SpriteStanceEntry {
  /** Stable within one snapshot, for selection and test assertions: `walk:0`, `battle:2`, `custom:1`. */
  readonly id: string;
  readonly group: SpriteStanceGroupId;
  readonly index: number;
  readonly label: string;
  readonly file: string;
  readonly supported: boolean;
}

export interface SpriteStanceGroup {
  readonly id: SpriteStanceGroupId;
  readonly label: string;
  readonly entries: readonly SpriteStanceEntry[];
  readonly supported: boolean;
  readonly note: string | null;
}

/** `docs/spec/formats/character.md` field 29: FIGHT, DEFEND, SPECIAL MOVE, DIE, REST. */
export const CHARACTER_BATTLE_STANCES = ["Attack", "Defend", "Special Move", "Die", "Rest"] as const;
/** `docs/spec/formats/enemy.md` field 22: REST, FIGHT, DEFEND, SPECIAL MOVE, DIE. */
export const ENEMY_BATTLE_STANCES = ["Rest", "Attack", "Defend", "Special Move", "Die"] as const;

/**
 * Thresholds mirrored from `docs/spec/formats/{character,item,enemy}.md`; the document codec refuses writes below them.
 * An enemy stores no walk, idle, movement timing or polygon data at any version, so those are always false for it.
 */
export function spriteWalkSupported(kind: SpriteAppearanceKind, minor: number): boolean {
  return kind !== "enemy" && minor >= (kind === "character" ? 5 : 4);
}

export function spriteIdleSupported(kind: SpriteAppearanceKind, minor: number): boolean {
  return kind !== "enemy" && minor >= (kind === "character" ? 6 : 5);
}

export function spriteBattleSupported(kind: SpriteAppearanceKind, minor: number): boolean {
  return kind === "enemy" || (kind === "character" && minor >= 5);
}

export function spriteCustomSupported(kind: SpriteAppearanceKind, minor: number): boolean {
  return kind === "enemy" || minor >= (kind === "character" ? 5 : 4);
}

export function spriteTimingSupported(kind: SpriteAppearanceKind, _minor: number): boolean {
  return kind !== "enemy" && _minor >= (kind === "character" ? 7 : 5);
}

export function spriteBasesSupported(kind: SpriteAppearanceKind, _minor: number): boolean {
  return kind !== "enemy" && _minor >= (kind === "character" ? 8 : 7);
}

function entries(group: SpriteStanceGroupId, files: readonly string[], labels: readonly string[], supported: boolean): readonly SpriteStanceEntry[] {
  return labels.map((label, index) => ({
    id: `${group}:${index}`,
    group,
    index,
    label,
    file: files[index] ?? "",
    supported,
  }));
}

function customEntries(customStances: readonly ActorStance[], supported: boolean): readonly SpriteStanceEntry[] {
  return customStances.map((stance, index) => ({
    id: `custom:${index}`,
    group: "custom" as const,
    index,
    label: stance.handle.trim() === "" ? `Custom stance ${index + 1}` : stance.handle,
    file: stance.animation,
    supported,
  }));
}

/**
 * The stance groups a character, item or enemy-shaped presentation shows, in reading order. An unsupported version
 * keeps its groups visible with a note, so the author sees that the slot exists but the file cannot store it. An
 * enemy has only its documented battle and custom stances; it never gains walk, idle, timing or polygon entries.
 */
export function spriteStanceGroups(fields: SpriteStanceFields, kind: SpriteAppearanceKind = fields.actorType): readonly SpriteStanceGroup[] {
  if (kind === "enemy") {
    return [
      {
        id: "battle",
        label: "Battle stances",
        entries: entries("battle", fields.battleAnimations, ENEMY_BATTLE_STANCES, true),
        supported: true,
        note: null,
      },
      {
        id: "custom",
        label: "Custom stances",
        entries: customEntries(fields.customStances, true),
        supported: true,
        note: null,
      },
    ];
  }
  const character = kind === "character";
  const walk = character ? "This file version does not store directional walk animations." : "This item file version does not store directional walk animations.";
  const idle = character ? "This file version does not store idle animations." : "This item file version does not store idle animations.";
  const groups: SpriteStanceGroup[] = [
    {
      id: "walk",
      label: "Walk",
      entries: entries("walk", fields.movementAnimations, SPRITE_DIRECTIONS, spriteWalkSupported(kind, fields.minor)),
      supported: spriteWalkSupported(kind, fields.minor),
      note: spriteWalkSupported(kind, fields.minor) ? null : walk,
    },
    {
      id: "idle",
      label: "Idle",
      entries: entries("idle", fields.idleAnimations, SPRITE_DIRECTIONS, spriteIdleSupported(kind, fields.minor)),
      supported: spriteIdleSupported(kind, fields.minor),
      note: spriteIdleSupported(kind, fields.minor) ? null : idle,
    },
  ];
  if (character) {
    groups.push({
      id: "battle",
      label: "Battle stances",
      entries: entries("battle", fields.battleAnimations, CHARACTER_BATTLE_STANCES, spriteBattleSupported(kind, fields.minor)),
      supported: spriteBattleSupported(kind, fields.minor),
      note: spriteBattleSupported(kind, fields.minor) ? null : "This file version does not store battle stances.",
    });
  }
  groups.push({
    id: "custom",
    label: "Custom stances",
    entries: customEntries(fields.customStances, spriteCustomSupported(kind, fields.minor)),
    supported: spriteCustomSupported(kind, fields.minor),
    note: spriteCustomSupported(kind, fields.minor) ? null : "This file version does not store custom stances.",
  });
  return groups;
}

/** The stance the detail should show first: walk South when it exists, otherwise the first supported assigned slot. */
export function defaultSpriteStance(groups: readonly SpriteStanceGroup[]): SpriteStanceEntry | null {
  const supported = groups.flatMap((group) => group.entries).filter((entry) => entry.supported);
  return supported.find((entry) => entry.id === "walk:0")
    ?? supported.find((entry) => entry.file !== "")
    ?? supported[0]
    ?? null;
}

/** The group a stance belongs to, for the detail's legend and its context-sensitive controls. */
export function spriteStanceGroup(groups: readonly SpriteStanceGroup[], id: string | null): SpriteStanceGroup | null {
  if (id === null) return null;
  return groups.find((group) => group.entries.some((entry) => entry.id === id)) ?? null;
}

export function spriteStanceEntry(groups: readonly SpriteStanceGroup[], id: string | null): SpriteStanceEntry | null {
  if (id === null) return null;
  for (const group of groups) {
    const entry = group.entries.find((candidate) => candidate.id === id);
    if (entry !== undefined) return entry;
  }
  return null;
}

export type SpriteAnimationSourceKind = "empty" | "animation" | "gif" | "tileAnimation" | "tile" | "singleTile" | "tileBitmap" | "picture";

export interface SpriteAnimationSource {
  readonly kind: SpriteAnimationSourceKind;
  /** Plain wording for the detail's source line. */
  readonly label: string;
}

/** What a stance's reference denotes, from the string alone. Reads no file, so a missing file is the reader's report. */
export function spriteAnimationSource(reference: string): SpriteAnimationSource {
  const value = reference.trim();
  if (value === "") return { kind: "empty", label: "No animation assigned yet." };
  const lower = value.toLowerCase();
  if (lower.endsWith(".anm")) return { kind: "animation", label: "Animation file (.anm)" };
  if (lower.endsWith(".gif")) return { kind: "gif", label: "Animated GIF" };
  if (lower.endsWith(".tan")) return { kind: "tileAnimation", label: "Tile animation (.tan)" };
  const referenceKind = classifyImageReference(value);
  if (referenceKind.kind === "tile") return { kind: "tile", label: "Tileset tile" };
  if (referenceKind.kind === "singleTile") return { kind: "singleTile", label: "Single tile (.gph)" };
  if (referenceKind.kind === "tileBitmap") return { kind: "tileBitmap", label: "Tile bitmap (.tbm)" };
  return { kind: "picture", label: "Picture file" };
}

export interface SpriteAssignmentRow {
  readonly index: number;
  readonly code: string;
  readonly direction: SpriteDirection;
  readonly file: string;
  readonly previous: string;
}

export type SpriteAssignmentPlan =
  | { readonly ok: true; readonly rows: readonly SpriteAssignmentRow[] }
  | { readonly ok: false; readonly message: string };

/**
 * The eight assignments a walk filename template would make, before anything is written. A template needs exactly one
 * `*`, which the direction code replaces in stored order S, N, E, W, NW, NE, SW, SE.
 */
export function planSpriteWalkAssignment(template: string, current: readonly string[]): SpriteAssignmentPlan {
  const parts = template.split("*");
  if (parts.length !== 2) {
    return { ok: false, message: "Use exactly one * in the filename template for the direction code." };
  }
  const rows = SPRITE_DIRECTION_CODES.map((code, index) => ({
    index,
    code,
    direction: SPRITE_DIRECTIONS[index]!,
    file: template.replace("*", code),
    previous: current[index] ?? "",
  }));
  return { ok: true, rows };
}
