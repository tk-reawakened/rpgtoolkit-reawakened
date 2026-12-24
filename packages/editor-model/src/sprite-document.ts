import {
  classifyImageReference,
  BinaryReader,
  assetKey,
  compositeTileBitmap,
  decodeGif,
  decodeTexture,
  decodeTileTexture,
  readAnimation,
  readCharacter,
  readEnemy,
  readItem,
  readTileAnimation,
  readTileBitmap,
  tileBitmapCell,
  writeCharacter,
  writeEnemy,
  writeItem,
  type ActorBase,
  type ActorPoint,
  type ActorStance,
  type Character,
  type Enemy,
  type Item,
  type TileBitmapTile,
} from "@tk-reawakened/core";
export type { ActorBase, ActorPoint } from "@tk-reawakened/core";
export { classifyImageReference };
import { spriteBasesSupported, spriteBattleSupported, spriteCustomSupported, spriteIdleSupported, spriteTimingSupported, spriteWalkSupported } from "./sprite-appearance.ts";
import {
  ENEMY_LIST_FIELDS,
  enemyAiLevelProblem,
  enemyFlagProblem,
  enemyListIndexProblem,
  enemyMinorSupported,
  enemyNumberProblem,
  enemyTextProblem,
  enemyVersionReason,
  type EnemyAuthoringFields,
  type EnemyFlagField,
  type EnemyListField,
  type EnemyNumberField,
  type EnemyTextField,
} from "./enemy-authoring.ts";
import {
  ITEM_FLAG_FIELDS,
  ITEM_TEXT_FIELDS,
  ITEM_ALLOWED_CHARACTER_SLOTS,
  clearingLastItemCharacter,
  itemEligibilityIssue,
  itemNumberRange,
  type ItemAuthoringFields,
  type ItemFlagField,
  type ItemPriceField,
  type ItemTextField,
  type ItemUseContext,
  type ItemUseEffectField,
} from "./item-authoring.ts";
import {
  createBinaryDocument,
  openBinaryDocument,
  type DocumentCodec,
  type DocumentSnapshot,
  type DocumentStorage,
  type EditorDocument,
  type OpenResult as GenericOpenResult,
  type ReadOnlyReason,
  type Rejection,
} from "./binary-document.ts";
import type { DocumentIdentity } from "./identity.ts";
/** The three actor asset kinds that use the shared T-52 graphics editor. */
export type SpriteActor = Character | Item | Enemy;
export type SpriteActorKind = "character" | "item" | "enemy";
export type SpriteGroup = "walk" | "idle" | "battle" | "custom";

export type CharacterAuthoringFields = Pick<Character,
  | "name" | "variableNames" | "stats" | "profilePicture" | "specialMoves"
  | "specialMoveCategory" | "hasSpecialMoves" | "accessorySlots" | "bodySlots"
  | "firstLevelExp" | "experienceIncrease" | "maxLevel" | "levelIncreases"
  | "levelUpProgram" | "levelUpType"
>;

export type SpriteCommand =
  | { readonly type: "set-sprite-animation"; readonly group: SpriteGroup; readonly index: number; readonly file: string }
  | { readonly type: "add-custom-stance"; readonly name: string; readonly file: string }
  | { readonly type: "rename-custom-stance"; readonly index: number; readonly name: string }
  | { readonly type: "delete-custom-stance"; readonly index: number }
  | { readonly type: "set-sprite-timing"; readonly speed: number; readonly idleTime: number }
  | { readonly type: "set-sprite-bases"; readonly bases: readonly ActorBase[] }
  | { readonly type: "set-character-text"; readonly field: "name" | "profilePicture" | "specialMoveCategory" | "levelUpProgram"; readonly value: string }
  | { readonly type: "set-character-variable"; readonly index: number; readonly value: string }
  | { readonly type: "set-character-stat"; readonly field: keyof Character["stats"]; readonly value: number }
  | { readonly type: "set-character-move-fields"; readonly index: number; readonly changes: readonly SpriteMoveFieldChange[] }
  | { readonly type: "set-character-accessory"; readonly index: number; readonly value: string }
  | { readonly type: "set-character-body-slot"; readonly index: number; readonly value: number }
  | { readonly type: "set-character-growth"; readonly field: "firstLevelExp" | "experienceIncrease" | "maxLevel" | "levelUpProgram" | "levelUpType"; readonly value: number | string }
  | { readonly type: "set-character-increase"; readonly index: number; readonly value: number }
  | { readonly type: "set-character-moves-enabled"; readonly value: number }
  | { readonly type: "set-item-text"; readonly field: ItemTextField; readonly value: string }
  | { readonly type: "set-item-flag"; readonly field: ItemFlagField; readonly value: number }
  | { readonly type: "set-item-price"; readonly field: ItemPriceField; readonly value: number }
  | { readonly type: "set-item-character"; readonly index: number; readonly value: string }
  | { readonly type: "set-item-equip-slot"; readonly index: number; readonly value: number }
  | { readonly type: "set-item-bonus"; readonly index: number; readonly value: number }
  | { readonly type: "set-item-use"; readonly context: ItemUseContext; readonly field: ItemUseEffectField; readonly value: number }
  | { readonly type: "set-item-battle-animation"; readonly file: string }
  | { readonly type: "set-enemy-text"; readonly field: EnemyTextField; readonly value: string }
  | { readonly type: "set-enemy-number"; readonly field: EnemyNumberField; readonly value: number }
  | { readonly type: "set-enemy-flag"; readonly field: EnemyFlagField; readonly value: number }
  | { readonly type: "set-enemy-ai-level"; readonly value: number }
  | { readonly type: "set-enemy-list-entry"; readonly list: EnemyListField; readonly index: number; readonly value: string }
  | { readonly type: "add-enemy-list-entry"; readonly list: EnemyListField }
  | { readonly type: "remove-enemy-list-entry"; readonly list: EnemyListField; readonly index: number };
type SpriteMoveFieldChange =
  | { readonly field: "file" | "condVar" | "condValue"; readonly value: string }
  | { readonly field: "minExp" | "minLevel"; readonly value: number };

export interface SpriteDocumentFields {
  readonly actorType: SpriteActorKind;
  readonly actorName: string;
  readonly minor: number;
  readonly movementAnimations: readonly string[];
  readonly idleAnimations: readonly string[];
  readonly battleAnimations: readonly string[];
  readonly customStances: readonly ActorStance[];
  readonly speed: number | null;
  readonly idleTime: number | null;
  readonly vectorBases: readonly ActorBase[] | null;
  readonly graphicsUnavailable: string | null;
  readonly character: CharacterAuthoringFields | null;
  readonly item: ItemAuthoringFields | null;
  readonly enemy: EnemyAuthoringFields | null;
}

export type { EnemyAuthoringFields, ItemAuthoringFields };


export type SpriteDocumentSnapshot = DocumentSnapshot<SpriteCommand> & SpriteDocumentFields;
export type SpriteDocument = EditorDocument<SpriteDocumentSnapshot, SpriteCommand>;
export type SpriteOpenResult = GenericOpenResult<SpriteDocument>;

const DIRECTION_COUNT = 8;
const DEFAULT_COLLISION: ActorBase = { points: [{ x: -15, y: -15 }, { x: 15, y: -15 }, { x: 15, y: 0 }, { x: -15, y: 0 }] };
const DEFAULT_ACTIVATION: ActorBase = { points: [{ x: -24, y: -24 }, { x: 24, y: -24 }, { x: 24, y: 8 }, { x: -24, y: 8 }] };
const MIN_COLLISION_POINTS = 3;

function isCharacter(model: SpriteActor): model is Character {
  return model.magic === "RPGTLKIT CHAR";
}

function isEnemy(model: SpriteActor): model is Enemy {
  return model.magic === "RPGTLKIT ENEMY";
}

function isItem(model: SpriteActor): model is Item {
  return !isCharacter(model) && !isEnemy(model);
}

function actorType(model: SpriteActor): SpriteActorKind {
  return isCharacter(model) ? "character" : isEnemy(model) ? "enemy" : "item";
}

/** Version gates follow character.md and item.md; never write a newer minor implicitly. */
function supports(model: SpriteActor, command: SpriteCommand): boolean {
  const kind = actorType(model);
  switch (command.type) {
    case "set-sprite-animation":
      if (command.group === "walk") return spriteWalkSupported(kind, model.minor);
      if (command.group === "idle") return spriteIdleSupported(kind, model.minor);
      if (command.group === "battle") return spriteBattleSupported(kind, model.minor);
      return spriteCustomSupported(kind, model.minor);
    case "add-custom-stance":
    case "rename-custom-stance":
    case "delete-custom-stance":
      return spriteCustomSupported(kind, model.minor);
    case "set-sprite-timing":
      return spriteTimingSupported(kind, model.minor);
    case "set-sprite-bases":
      return spriteBasesSupported(kind, model.minor);
    default:
      if (command.type.startsWith("set-character-")) return isCharacter(model);
      if (command.type.startsWith("set-item-")) return !isCharacter(model) && !isEnemy(model);
      return isEnemy(model) && enemyMinorSupported(model.minor);
  }
}

function withGroup(model: SpriteActor, group: SpriteGroup, index: number, file: string): SpriteActor {
  if (group === "walk") {
    if (isEnemy(model)) return model;
    const movementAnimations = [...(model.movementAnimations ?? Array(DIRECTION_COUNT).fill(""))];
    movementAnimations[index] = file;
    return { ...model, movementAnimations };
  }
  if (group === "idle") {
    if (isEnemy(model)) return model;
    const idleAnimations = [...(model.idleAnimations ?? Array(DIRECTION_COUNT).fill(""))];
    idleAnimations[index] = file;
    return { ...model, idleAnimations };
  }
  if (group === "custom") {
    const customStances = [...(model.customStances ?? [])];
    const old = customStances[index];
    if (old === undefined) return model;
    customStances[index] = { ...old, animation: file };
    return { ...model, customStances };
  }
  if (isCharacter(model)) {
    const battleStances = [...(model.battleStances ?? Array(6).fill(""))];
    battleStances[index] = file;
    return { ...model, battleStances };
  }
  if (isEnemy(model)) {
    const stances = [...model.stances];
    if (index >= stances.length) return model;
    stances[index] = file;
    return { ...model, stances };
  }
  return { ...model, battleAnimation: file };
}
function applyCharacter(model: Character, command: SpriteCommand): Character {
  switch (command.type) {
    case "set-character-text":
      return { ...model, [command.field]: command.value };
    case "set-character-variable": {
      const variableNames = [...model.variableNames];
      variableNames[command.index] = command.value;
      return { ...model, variableNames };
    }
    case "set-character-stat":
      return { ...model, stats: { ...model.stats, [command.field]: command.value } };
    case "set-character-move-fields": {
      const specialMoves = [...model.specialMoves];
      const current = specialMoves[command.index];
      if (current === undefined) return model;
      const move = { ...current };
      for (const change of command.changes) {
        switch (change.field) {
          case "file": move.file = change.value; break;
          case "minExp": move.minExp = change.value; break;
          case "minLevel": move.minLevel = change.value; break;
          case "condVar": move.condVar = change.value; break;
          case "condValue": move.condValue = change.value; break;
        }
      }
      specialMoves[command.index] = move;
      return { ...model, specialMoves };
    }
    case "set-character-accessory": {
      const accessorySlots = [...model.accessorySlots];
      accessorySlots[command.index] = command.value;
      return { ...model, accessorySlots };
    }
    case "set-character-body-slot": {
      const bodySlots = [...model.bodySlots];
      bodySlots[command.index] = command.value;
      return { ...model, bodySlots };
    }
    case "set-character-growth":
      return { ...model, [command.field]: command.value };
    case "set-character-increase": {
      const levelIncreases = [...model.levelIncreases];
      levelIncreases[command.index] = command.value;
      return { ...model, levelIncreases };
    }
    case "set-character-moves-enabled":
      return { ...model, hasSpecialMoves: command.value };
    default:
      return model;
  }
}


function applyItem(model: Item, command: SpriteCommand): Item {
  switch (command.type) {
    case "set-item-text":
      return { ...model, [command.field]: command.value };
    case "set-item-flag":
      return { ...model, [command.field]: command.value };
    case "set-item-price":
      return { ...model, [command.field]: command.value };
    case "set-item-character": {
      const allowedCharacters = [...model.allowedCharacters];
      allowedCharacters[command.index] = command.value;
      return { ...model, allowedCharacters };
    }
    case "set-item-equip-slot": {
      const equipSlots = [...model.equipSlots];
      equipSlots[command.index] = command.value;
      return { ...model, equipSlots };
    }
    case "set-item-bonus": {
      const equipBonus = [...model.equipBonus];
      equipBonus[command.index] = command.value;
      return { ...model, equipBonus };
    }
    case "set-item-use": {
      if (command.context === "menu") {
        return command.field === "hp" ? { ...model, menuUseHp: command.value } : { ...model, menuUseSmp: command.value };
      }
      return command.field === "hp" ? { ...model, battleUseHp: command.value } : { ...model, battleUseSmp: command.value };
    }
    case "set-item-battle-animation":
      return { ...model, battleAnimation: command.file };
    default:
      return model;
  }
}


function applyEnemy(model: Enemy, command: SpriteCommand): Enemy {
  switch (command.type) {
    case "set-enemy-text":
      return { ...model, [command.field]: command.value };
    case "set-enemy-number":
      return { ...model, [command.field]: command.value };
    case "set-enemy-flag":
      return { ...model, [command.field]: command.value };
    case "set-enemy-ai-level":
      return { ...model, aiLevel: command.value };
    case "set-enemy-list-entry": {
      const list = [...model[command.list]];
      const current = list[command.index];
      if (current === undefined) return model;
      list[command.index] = command.value;
      return { ...model, [command.list]: list };
    }
    case "add-enemy-list-entry":
      return { ...model, [command.list]: [...model[command.list], ""] };
    case "remove-enemy-list-entry":
      return { ...model, [command.list]: model[command.list].filter((_entry, index) => index !== command.index) };
    default:
      return model;
  }
}

function apply(model: SpriteActor, command: SpriteCommand): SpriteActor {
  if (command.type.startsWith("set-character-")) return isCharacter(model) ? applyCharacter(model, command) : model;
  if (command.type.startsWith("set-item-")) return isItem(model) ? applyItem(model, command) : model;
  if (command.type.startsWith("set-enemy-") || command.type === "add-enemy-list-entry" || command.type === "remove-enemy-list-entry") {
    return isEnemy(model) ? applyEnemy(model, command) : model;
  }
  if (command.type === "set-sprite-animation") return withGroup(model, command.group, command.index, command.file);
  if (command.type === "add-custom-stance") return { ...model, customStances: [...(model.customStances ?? []), { handle: command.name, animation: command.file }] };
  if (command.type === "rename-custom-stance") {
    const customStances = [...(model.customStances ?? [])];
    const old = customStances[command.index];
    if (old !== undefined) customStances[command.index] = { ...old, handle: command.name };
    return { ...model, customStances };
  }
  if (command.type === "delete-custom-stance") return { ...model, customStances: (model.customStances ?? []).filter((_stance, index) => index !== command.index) };
  if (command.type === "set-sprite-timing") return { ...model, speed: command.speed, idleTime: command.idleTime };
  if (command.type === "set-sprite-bases") return { ...model, vectorBases: command.bases.map((base) => ({ points: base.points.map((point) => ({ ...point })) })) };
  return model;
}

function fieldSnapshot(model: SpriteActor): SpriteDocumentFields {
  const characterModel = isCharacter(model) ? model : null;
  const enemyModel = isEnemy(model) ? model : null;
  const itemModel: Item | null = characterModel === null && enemyModel === null ? model as Item : null;
  const kind = characterModel !== null ? "character" : enemyModel !== null ? "enemy" : "item";
  const rawBases = characterModel?.vectorBases ?? itemModel?.vectorBases;
  const enemyFields: EnemyAuthoringFields | null = enemyModel === null ? null : {
    minor: enemyModel.minor,
    name: enemyModel.name,
    hp: enemyModel.hp,
    smp: enemyModel.smp,
    fp: enemyModel.fp,
    dp: enemyModel.dp,
    canRun: enemyModel.canRun,
    criticalOn: enemyModel.criticalOn,
    criticalBy: enemyModel.criticalBy,
    specialMoves: enemyModel.specialMoves,
    weaknesses: enemyModel.weaknesses,
    strengths: enemyModel.strengths,
    aiLevel: enemyModel.aiLevel,
    customAi: enemyModel.customAi,
    aiProgram: enemyModel.aiProgram,
    experienceReward: enemyModel.experienceReward,
    goldReward: enemyModel.goldReward,
    defeatProgram: enemyModel.defeatProgram,
    runAwayProgram: enemyModel.runAwayProgram,
  };
  return {
    actorType: kind,
    actorName: model.name,
    minor: model.minor,
    movementAnimations: characterModel?.movementAnimations ?? itemModel?.movementAnimations ?? Array(DIRECTION_COUNT).fill(""),
    idleAnimations: characterModel?.idleAnimations ?? itemModel?.idleAnimations ?? Array(DIRECTION_COUNT).fill(""),
    battleAnimations: characterModel !== null ? (characterModel.battleStances ?? []).slice(0, 5)
      : enemyModel !== null ? enemyModel.stances.slice(0, 5)
        : [itemModel?.battleAnimation ?? ""],
    customStances: model.customStances ?? [],
    speed: characterModel?.speed ?? itemModel?.speed ?? null,
    idleTime: characterModel?.idleTime ?? itemModel?.idleTime ?? null,
    // The format stores a base count; zero stored bases mean the file has no polygons, which the editable snapshot
    // represents as the default pair (exactly as an omitted list). An empty array is not a valid pair. An enemy
    // stores no bases at all, so its pair is absent rather than defaulted.
    vectorBases: enemyModel !== null ? null : rawBases === undefined || rawBases.length === 0 ? [DEFAULT_COLLISION, DEFAULT_ACTIVATION] : rawBases,
    graphicsUnavailable: enemyModel !== null
      ? "Enemies store no movement timing or collision and activation bases."
      : spriteBasesSupported(kind, model.minor) ? null : `This ${kind} file version does not store editable collision and activation bases. The file version is preserved; upgrade it with the format conversion workflow before editing bases.`,
    character: characterModel === null ? null : {
      name: characterModel.name,
      variableNames: characterModel.variableNames,
      stats: characterModel.stats,
      profilePicture: characterModel.profilePicture,
      specialMoves: characterModel.specialMoves,
      specialMoveCategory: characterModel.specialMoveCategory,
      hasSpecialMoves: characterModel.hasSpecialMoves,
      accessorySlots: characterModel.accessorySlots,
      bodySlots: characterModel.bodySlots,
      firstLevelExp: characterModel.firstLevelExp,
      experienceIncrease: characterModel.experienceIncrease,
      maxLevel: characterModel.maxLevel,
      levelIncreases: characterModel.levelIncreases,
      levelUpProgram: characterModel.levelUpProgram,
      levelUpType: characterModel.levelUpType,
    },
    item: itemModel === null ? null : {
      minor: itemModel.minor,
      name: itemModel.name,
      description: itemModel.description,
      equipable: itemModel.equipable,
      menuUsable: itemModel.menuUsable,
      boardUsable: itemModel.boardUsable,
      battleUsable: itemModel.battleUsable,
      usedBy: itemModel.usedBy,
      allowedCharacters: itemModel.allowedCharacters,
      buyPrice: itemModel.buyPrice,
      sellPrice: itemModel.sellPrice,
      keyItem: itemModel.keyItem,
      equipSlots: itemModel.equipSlots,
      accessoryName: itemModel.accessoryName,
      equipBonus: itemModel.equipBonus,
      onEquipProgram: itemModel.onEquipProgram,
      onRemoveProgram: itemModel.onRemoveProgram,
      menuUseHp: itemModel.menuUseHp,
      menuUseSmp: itemModel.menuUseSmp,
      menuUseProgram: itemModel.menuUseProgram,
      battleUseHp: itemModel.battleUseHp,
      battleUseSmp: itemModel.battleUseSmp,
      battleUseProgram: itemModel.battleUseProgram,
      multitaskProgram: itemModel.multitaskProgram,
      activationProgram: itemModel.activationProgram,
    },
    enemy: enemyFields,
  };
}

function isBase(value: unknown): value is ActorBase {
  if (typeof value !== "object" || value === null || !("points" in value) || !Array.isArray(value.points) || value.points.length < MIN_COLLISION_POINTS) return false;
  return value.points.every((point: unknown) =>
    typeof point === "object" && point !== null && "x" in point && "y" in point
    && typeof point.x === "number" && Number.isInteger(point.x)
    && typeof point.y === "number" && Number.isInteger(point.y));
}

function isCommand(value: unknown): value is SpriteCommand {
  if (typeof value !== "object" || value === null || !("type" in value)) return false;
  const record = value as Record<string, unknown>;
  if (record.type === "set-sprite-animation") return ["walk", "idle", "battle", "custom"].includes(String(record.group)) && Number.isInteger(record.index) && typeof record.file === "string";
  if (record.type === "add-custom-stance") return typeof record.name === "string" && record.name.trim() !== "" && typeof record.file === "string";
  if (record.type === "rename-custom-stance") return typeof record.index === "number" && Number.isInteger(record.index) && record.index >= 0 && typeof record.name === "string" && record.name.trim() !== "";
  if (record.type === "delete-custom-stance") return typeof record.index === "number" && Number.isInteger(record.index) && record.index >= 0;
  if (record.type === "set-sprite-timing") return typeof record.speed === "number" && Number.isFinite(record.speed) && record.speed > 0 && typeof record.idleTime === "number" && Number.isFinite(record.idleTime) && record.idleTime >= 0;
  if (record.type === "set-sprite-bases") {
    return Array.isArray(record.bases) && record.bases.length === 2 && record.bases.every((base: unknown) => isBase(base));
  }
  if (record.type === "set-character-text") return ["name", "profilePicture", "specialMoveCategory", "levelUpProgram"].includes(String(record.field)) && typeof record.value === "string";
  if (record.type === "set-character-variable" || record.type === "set-character-accessory") return typeof record.index === "number" && Number.isInteger(record.index) && record.index >= 0 && typeof record.value === "string";
  if (record.type === "set-character-stat") return ["experience", "hp", "maxHp", "dp", "fp", "smp", "maxSmp", "level"].includes(String(record.field)) && typeof record.value === "number" && Number.isInteger(record.value);
  if (record.type === "set-character-move-fields") {
    if (typeof record.index !== "number" || !Number.isInteger(record.index) || record.index < 0
      || !Array.isArray(record.changes) || record.changes.length === 0 || record.changes.length > 5) return false;
    const seen = new Set<string>();
    for (const change of record.changes) {
      if (typeof change !== "object" || change === null || !("field" in change) || !("value" in change)) return false;
      if (typeof change.field !== "string" || seen.has(change.field)) return false;
      if (["file", "condVar", "condValue"].includes(change.field)) {
        if (typeof change.value !== "string") return false;
      } else if (["minExp", "minLevel"].includes(change.field)) {
        if (typeof change.value !== "number" || !Number.isInteger(change.value)) return false;
      } else return false;
      seen.add(change.field);
    }
    return true;
  }
  if (record.type === "set-character-body-slot") return typeof record.index === "number" && Number.isInteger(record.index) && record.index >= 0 && typeof record.value === "number" && Number.isInteger(record.value);
  if (record.type === "set-character-growth") return ["firstLevelExp", "experienceIncrease", "maxLevel", "levelUpProgram", "levelUpType"].includes(String(record.field))
    && (record.field === "levelUpProgram" ? typeof record.value === "string" : typeof record.value === "number" && Number.isInteger(record.value));
  if (record.type === "set-character-increase") return typeof record.index === "number" && Number.isInteger(record.index) && record.index >= 0 && typeof record.value === "number" && Number.isInteger(record.value);
  if (record.type === "set-character-moves-enabled") return typeof record.value === "number" && Number.isInteger(record.value);
  if (record.type === "set-item-text") return ITEM_TEXT_FIELDS.includes(record.field as ItemTextField) && typeof record.value === "string";
  if (record.type === "set-item-flag") return ITEM_FLAG_FIELDS.includes(record.field as ItemFlagField) && typeof record.value === "number" && Number.isInteger(record.value);
  if (record.type === "set-item-price") return (record.field === "buyPrice" || record.field === "sellPrice") && typeof record.value === "number" && Number.isInteger(record.value);
  if (record.type === "set-item-character") return typeof record.index === "number" && Number.isInteger(record.index) && record.index >= 0 && typeof record.value === "string";
  if (record.type === "set-item-equip-slot") return typeof record.index === "number" && Number.isInteger(record.index) && record.index >= 0 && typeof record.value === "number" && Number.isInteger(record.value);
  if (record.type === "set-item-bonus") return typeof record.index === "number" && Number.isInteger(record.index) && record.index >= 0 && typeof record.value === "number" && Number.isInteger(record.value);
  if (record.type === "set-item-use") return (record.context === "menu" || record.context === "battle") && (record.field === "hp" || record.field === "smp") && typeof record.value === "number" && Number.isInteger(record.value);
  if (record.type === "set-item-battle-animation") return typeof record.file === "string";
  if (record.type === "set-enemy-text") return ["name", "aiProgram", "defeatProgram", "runAwayProgram"].includes(String(record.field)) && typeof record.value === "string";
  if (record.type === "set-enemy-number") {
    return ["hp", "smp", "fp", "dp", "criticalOn", "criticalBy", "experienceReward", "goldReward"].includes(String(record.field))
      && typeof record.value === "number" && Number.isInteger(record.value);
  }
  if (record.type === "set-enemy-flag") return (record.field === "canRun" || record.field === "customAi") && typeof record.value === "number" && Number.isInteger(record.value);
  if (record.type === "set-enemy-ai-level") return typeof record.value === "number" && Number.isInteger(record.value);
  if (record.type === "set-enemy-list-entry") {
    return ENEMY_LIST_FIELDS.includes(record.list as EnemyListField)
      && typeof record.index === "number" && Number.isInteger(record.index) && record.index >= 0
      && typeof record.value === "string";
  }
  if (record.type === "add-enemy-list-entry") return ENEMY_LIST_FIELDS.includes(record.list as EnemyListField);
  if (record.type === "remove-enemy-list-entry") {
    return ENEMY_LIST_FIELDS.includes(record.list as EnemyListField)
      && typeof record.index === "number" && Number.isInteger(record.index) && record.index >= 0;
  }
  return false;
}

function invalidValue(model: SpriteActor, command: SpriteCommand): string | null {
  if (command.type.startsWith("set-item-") && !isItem(model)) return `This ${actorType(model)} file has no item fields.`;
  if (command.type.startsWith("set-character-") && !isCharacter(model)) return `This ${actorType(model)} file has no character fields.`;
  if (command.type.startsWith("set-enemy-") || command.type === "add-enemy-list-entry" || command.type === "remove-enemy-list-entry") {
    if (!isEnemy(model)) return `This ${actorType(model)} file has no enemy fields.`;
    const version = enemyVersionReason(model.minor);
    if (version !== null) return version;
    switch (command.type) {
      case "set-enemy-text": {
        const issue = enemyTextProblem(command.value);
        return issue;
      }
      case "set-enemy-number":
        return enemyNumberProblem(command.field, command.value);
      case "set-enemy-flag":
        return enemyFlagProblem(command.value);
      case "set-enemy-ai-level":
        return enemyAiLevelProblem(command.value);
      case "set-enemy-list-entry":
        return enemyListIndexProblem(command.index, model[command.list].length) ?? enemyTextProblem(command.value);
      case "remove-enemy-list-entry":
        return enemyListIndexProblem(command.index, model[command.list].length);
      default:
        return null;
    }
  }
  if (!supports(model, command)) return `This ${actorType(model)} file version ${model.minor} does not store this graphics field; the editor will not upgrade it on open.`;
  if (command.type === "set-character-text" || command.type === "set-character-variable" || command.type === "set-character-accessory" || command.type === "set-character-growth" && command.field === "levelUpProgram") {
    if (typeof command.value !== "string" || command.value.includes("\0")) return "Text fields cannot contain a null character.";
  }
  if (command.type === "set-character-move-fields" && command.changes.some((change) => typeof change.value === "string" && change.value.includes("\0"))) {
    return "Special-move text fields cannot contain a null character.";
  }
  if (command.type === "set-character-variable" && command.index >= 9) return "Choose one of the nine RPGCode stat bindings.";
  if (command.type === "set-character-accessory" && command.index >= 11) return "Choose one of the eleven accessory slots.";
  if (command.type === "set-character-body-slot" && (command.index >= 7 || command.value < 0 || command.value > 1)) return "Body slot flags are 0 or 1 in one of seven stored slots.";
  if (command.type === "set-character-move-fields" && command.index >= 201) return "Choose one of the 201 stored special-move slots.";
  if (command.type === "set-character-increase" && command.index >= 4) return "Choose one of the four level-increase fields.";
  if (command.type === "set-character-moves-enabled" && command.value !== 0 && command.value !== 1) return "Special-move flag must be 0 or 1.";
  if (command.type === "set-character-stat" && (command.field === "experience" || command.field === "level" || command.field === "maxHp" || command.field === "maxSmp") && command.value < 0) {
    return `${command.field} cannot be negative in actor runtime data.`;
  }
  if (command.type === "set-character-growth" && command.field !== "levelUpProgram" && command.field !== "levelUpType" && typeof command.value === "number" && command.value < 0) {
    return `${command.field} cannot be negative in actor runtime data.`;
  }
  if (command.type === "set-character-increase" && command.value < 0) return "Level increases cannot be negative in actor runtime data.";
  if (command.type === "set-character-growth" && command.field === "levelUpType" && command.value !== 0 && command.value !== 1) return "Level-up type must be 0 (percentage) or 1 (fixed-point).";
  if (command.type === "set-sprite-animation") {
    const max = command.group === "walk" || command.group === "idle" ? 8
      : command.group === "battle" ? (actorType(model) === "item" ? 1 : 5)
        : (model.customStances ?? []).length;
    if (!Number.isInteger(command.index) || command.index < 0 || command.index >= max) return "Choose an existing stance slot.";
    if (command.group === "battle" && actorType(model) === "item") return "Items do not have character battle stances.";
  }
  if (command.type === "rename-custom-stance" || command.type === "delete-custom-stance") {
    if (command.index >= (model.customStances ?? []).length) return "That custom stance no longer exists.";
  }
  if (command.type === "set-sprite-timing" && (command.speed <= 0 || command.idleTime < 0)) return "Speed must be greater than zero and idle delay cannot be negative.";
  if (command.type === "set-sprite-bases") {
    if (command.bases.length !== 2 || command.bases.some((base) => base.points.length < MIN_COLLISION_POINTS)) return "Collision and activation bases each need at least three points.";
    if (command.bases.some((base) => base.points.some((point) => !Number.isInteger(point.x) || !Number.isInteger(point.y) || point.x < -2147483648 || point.x > 2147483647 || point.y < -2147483648 || point.y > 2147483647))) return "Base coordinates must be whole pixels in the signed 32-bit range.";
  }
  if (command.type === "set-item-text" && command.value.includes("\0")) return "Item text fields cannot contain a null character.";
  if (command.type === "set-item-battle-animation" && command.file.includes("\0")) return "The battle animation reference cannot contain a null character.";
  if (command.type === "set-item-flag") {
    if (command.value !== 0 && command.value !== 1) return "Item flags are 0 or 1.";
    if (command.field === "usedBy") {
      const issue = itemEligibilityIssue(applyItem(model as Item, command));
      if (issue !== null) return issue;
    }
  }
  if (command.type === "set-item-character") {
    if (command.index >= ITEM_ALLOWED_CHARACTER_SLOTS) return "Choose one of the 51 stored character slots.";
    if (clearingLastItemCharacter(model as Item, command.index, command.value)) return "Keep at least one character listed, or allow every character, before clearing this name.";
  }
  if (command.type === "set-item-price") {
    const range = itemNumberRange(model.minor);
    if (command.value < range.minimum || command.value > range.maximum) {
      return `This item file version ${model.minor} stores prices from ${range.minimum} to ${range.maximum}.`;
    }
  }
  if (command.type === "set-item-equip-slot" && (command.index >= 8 || (command.value !== 0 && command.value !== 1))) return "Equipment slot flags are 0 or 1 in one of eight stored slots.";
  if (command.type === "set-item-bonus") {
    if (command.index >= 4) return "Choose one of the four equipment bonuses.";
    const range = itemNumberRange(model.minor);
    if (command.value < range.minimum || command.value > range.maximum) {
      return `This item file version ${model.minor} stores equipment bonuses from ${range.minimum} to ${range.maximum}.`;
    }
  }
  if (command.type === "set-item-use") {
    const range = itemNumberRange(model.minor);
    if (command.value < range.minimum || command.value > range.maximum) {
      return `This item file version ${model.minor} stores ${command.context} HP and SMP changes from ${range.minimum} to ${range.maximum}.`;
    }
  }
  return null;
}

function sameStances(left: readonly ActorStance[], right: readonly ActorStance[]): boolean {
  return left.length === right.length && left.every((stance, index) =>
    stance.handle === right[index]?.handle && stance.animation === right[index]?.animation);
}

function sameBases(left: readonly ActorBase[] | undefined, right: readonly ActorBase[] | undefined): boolean {
  return left !== undefined && right !== undefined
    && left.length === right.length
    && left.every((base, baseIndex) => {
      const other = right[baseIndex];
      return other !== undefined && base.points.length === other.points.length
        && base.points.every((point, pointIndex) => {
          const candidate = other.points[pointIndex];
          return candidate !== undefined && point.x === candidate.x && point.y === candidate.y;
        });
    });
}

function commandSurvivedWriteback(actual: SpriteActor, next: SpriteActor, command: SpriteCommand): boolean {
  if (command.type === "set-sprite-animation") {
    if (command.group === "walk" || command.group === "idle") {
      if (isEnemy(actual)) return false;
      const animations = command.group === "walk" ? actual.movementAnimations : actual.idleAnimations;
      return animations?.[command.index] === command.file;
    }
    if (command.group === "custom") return actual.customStances?.[command.index]?.animation === command.file;
    if (isEnemy(actual)) return actual.stances[command.index] === command.file;
    if (isCharacter(actual)) return actual.battleStances?.[command.index] === command.file;
    return actual.battleAnimation === command.file;
  }
  if (command.type === "set-sprite-timing") {
    if (!isCharacter(actual) && !isItem(actual)) return false;
    const nextGraphical = isCharacter(next) || isItem(next) ? next : null;
    return actual.speed === nextGraphical?.speed && actual.idleTime === nextGraphical?.idleTime;
  }
  if (command.type === "set-sprite-bases") {
    if (!isCharacter(actual) && !isItem(actual)) return false;
    return sameBases(actual.vectorBases, isCharacter(next) || isItem(next) ? next.vectorBases : undefined);
  }
  if (command.type.startsWith("set-character-")) {
    if (!isCharacter(actual) || !isCharacter(next)) return false;
    if (command.type === "set-character-text") return actual[command.field] === next[command.field];
    if (command.type === "set-character-variable") return actual.variableNames[command.index] === next.variableNames[command.index];
    if (command.type === "set-character-stat") return actual.stats[command.field] === next.stats[command.field];
    if (command.type === "set-character-move-fields") {
      const actualMove = actual.specialMoves[command.index];
      return actualMove !== undefined && command.changes.every((change) => actualMove[change.field] === change.value);
    }
    if (command.type === "set-character-accessory") return actual.accessorySlots[command.index] === next.accessorySlots[command.index];
    if (command.type === "set-character-body-slot") return actual.bodySlots[command.index] === next.bodySlots[command.index];
    if (command.type === "set-character-growth") return actual[command.field] === next[command.field];
    if (command.type === "set-character-increase") return actual.levelIncreases[command.index] === next.levelIncreases[command.index];
    return actual.hasSpecialMoves === next.hasSpecialMoves;
  }
  if (command.type === "set-enemy-text" || command.type === "set-enemy-number" || command.type === "set-enemy-flag"
    || command.type === "set-enemy-ai-level" || command.type === "set-enemy-list-entry"
    || command.type === "add-enemy-list-entry" || command.type === "remove-enemy-list-entry") {
    if (!isEnemy(actual) || !isEnemy(next)) return false;
    switch (command.type) {
      case "set-enemy-list-entry":
      case "add-enemy-list-entry":
      case "remove-enemy-list-entry":
        return actual[command.list].length === next[command.list].length
          && actual[command.list].every((entry, index) => entry === next[command.list][index]);
      case "set-enemy-ai-level":
        return actual.aiLevel === next.aiLevel;
      default:
        return actual[command.field] === next[command.field];
    }
  }
  if (command.type.startsWith("set-item-")) {
    if (!isItem(actual) || !isItem(next)) return false;
    if (command.type === "set-item-text") return actual[command.field] === next[command.field];
    if (command.type === "set-item-flag") return actual[command.field] === next[command.field];
    if (command.type === "set-item-price") return actual[command.field] === next[command.field];
    if (command.type === "set-item-character") return actual.allowedCharacters[command.index] === next.allowedCharacters[command.index];
    if (command.type === "set-item-equip-slot") return actual.equipSlots[command.index] === next.equipSlots[command.index];
    if (command.type === "set-item-bonus") return actual.equipBonus[command.index] === next.equipBonus[command.index];
    if (command.type === "set-item-use") {
      const stored = command.context === "menu"
        ? command.field === "hp" ? next.menuUseHp : next.menuUseSmp
        : command.field === "hp" ? next.battleUseHp : next.battleUseSmp;
      const actualStored = command.context === "menu"
        ? command.field === "hp" ? actual.menuUseHp : actual.menuUseSmp
        : command.field === "hp" ? actual.battleUseHp : actual.battleUseSmp;
      return actualStored === stored;
    }
    return actual.battleAnimation === next.battleAnimation;
  }
  return sameStances(actual.customStances ?? [], next.customStances ?? []);
}

function makeCodec(kind: SpriteActorKind): DocumentCodec<SpriteActor, SpriteCommand, SpriteDocumentFields> {
  const read = (bytes: Uint8Array, path: string) => kind === "character" ? readCharacter(new BinaryReader(bytes, path))
    : kind === "enemy" ? readEnemy(new BinaryReader(bytes, path))
      : readItem(new BinaryReader(bytes, path));
  const write = (model: SpriteActor) => kind === "character" ? writeCharacter(model as Character)
    : kind === "enemy" ? writeEnemy(model as Enemy)
      : writeItem(model as Item);
  return {
    kind,
    read,
    write,
    formatVersion: (model) => `${model.major}.${model.minor}`,
    readOnlyReason(model, bytes): ReadOnlyReason | null {
      if (isEnemy(model)) {
        const version = enemyVersionReason(model.minor);
        if (version !== null) return { code: "no-same-version-writer", message: version };
      }
      const encoded = write(model);
      if (!encoded.ok) return { code: "no-same-version-writer", message: encoded.error.message };
      const first = encoded.value.findIndex((byte, index) => bytes[index] !== byte);
      if (first < 0 && encoded.value.length === bytes.length) return null;
      return { code: "no-same-version-writer", message: `The writer does not reproduce this ${kind} file byte for byte; the first difference is at offset ${first < 0 ? Math.min(encoded.value.length, bytes.length) : first}.` };
    },
    isCommand,
    apply,
    label(command) {
      if (command.type === "set-sprite-animation") return `Set ${command.group} animation`;
      if (command.type === "add-custom-stance") return `Add custom stance ${command.name}`;
      if (command.type === "rename-custom-stance") return `Rename custom stance ${command.name}`;
      if (command.type === "delete-custom-stance") return "Delete custom stance";
      if (command.type === "set-sprite-timing") return "Change sprite timing";
      if (command.type.startsWith("set-character-")) return `Edit character ${command.type.slice("set-character-".length)}`;
      if (command.type.startsWith("set-item-")) return `Edit item ${command.type.slice("set-item-".length)}`;
      if (command.type.startsWith("set-enemy-") || command.type === "add-enemy-list-entry" || command.type === "remove-enemy-list-entry") return "Edit enemy fields";
      return "Edit collision and activation bases";
    },
    refuse(next, command, previous): Rejection | null {
      const error = invalidValue(previous, command);
      if (error !== null) return { reason: "invalid", message: error };
      const encoded = write(next);
      if (!encoded.ok) return { reason: "invalid", message: encoded.error.message };
      const reread = read(encoded.value, "");
      if (!reread.ok) return { reason: "invalid", message: reread.error.message };
      if (!commandSurvivedWriteback(reread.value, next, command)) return { reason: "invalid", message: "The file writer cannot store that value exactly as entered." };
      return null;
    },
    summary: (model) => `${kind === "character" ? "Character" : kind === "enemy" ? "Enemy" : "Item"}: ${model.name}`,
    fields: fieldSnapshot,
  };
}

export const characterSpriteCodec = makeCodec("character");
export const itemSpriteCodec = makeCodec("item");
export const enemySpriteCodec = makeCodec("enemy");

const SPRITE_CODECS: Readonly<Record<SpriteActorKind, DocumentCodec<SpriteActor, SpriteCommand, SpriteDocumentFields>>> = {
  character: characterSpriteCodec,
  item: itemSpriteCodec,
  enemy: enemySpriteCodec,
};

export function openSpriteDocument(kind: SpriteActorKind, storage: DocumentStorage, identity: DocumentIdentity): Promise<SpriteOpenResult> {
  return openBinaryDocument(SPRITE_CODECS[kind], storage, identity);
}

export function createSpriteDocument(kind: SpriteActorKind, storage: DocumentStorage, identity: DocumentIdentity, bytes: Uint8Array): SpriteOpenResult {
  return createBinaryDocument(SPRITE_CODECS[kind], storage, identity, bytes);
}
/** Read only the polygon pair for cross-sprite import; this never gives a view a save-capable source document. */
export function spriteBasesFromFile(kind: "character" | "item", bytes: Uint8Array, path: string): { readonly bases: readonly ActorBase[] | null; readonly unavailable: string | null } | null {
  const parsed = kind === "character" ? readCharacter(new BinaryReader(bytes, path)) : readItem(new BinaryReader(bytes, path));
  if (!parsed.ok) return null;
  const fields = fieldSnapshot(parsed.value);
  return { bases: fields.vectorBases, unavailable: fields.graphicsUnavailable };
}


export interface SpriteAnimationPreview {
  readonly width: number;
  readonly height: number;
  readonly frames: readonly { readonly image: string; readonly transparent: { readonly r: number; readonly g: number; readonly b: number } }[];
  readonly delay: number;
}

export function spriteAnimationPreview(bytes: Uint8Array, path: string): SpriteAnimationPreview | null {
  const animation = readAnimation(new BinaryReader(bytes, path));
  if (!animation.ok) return null;
  return {
    width: animation.value.width,
    height: animation.value.height,
    frames: animation.value.frames.filter((frame) => frame.image !== "").map((frame) => ({ image: frame.image, transparent: frame.transparent })),
    delay: animation.value.delay,
  };
}

export function spriteProjectAssetPath(folder: string, reference: string): string {
  const normal = reference.replaceAll("\\", "/");
  return normal.split("/", 1)[0]?.toLowerCase() === folder.toLowerCase() ? normal : `${folder}/${normal}`;
}

export function spriteTileAnimationFirstFrame(bytes: Uint8Array, path: string): string | null {
  const animation = readTileAnimation(new BinaryReader(bytes, path));
  return animation.ok ? animation.value.frames[0] ?? null : null;
}
export type SpriteAssetLoader = (path: string) => Promise<Uint8Array | null>;

/** Resolve a direct tile, single-tile graphic, or animated tile using project-relative asset paths. */
export async function spriteTileFrameFromReference(
  reference: string,
  load: SpriteAssetLoader,
  depth = 0,
): Promise<SpritePreviewFrame | null> {
  if (depth >= 8) return null;
  if (reference.toLowerCase().endsWith(".tan")) {
    const path = spriteProjectAssetPath("Tiles", reference);
    const bytes = await load(path);
    if (bytes === null) return null;
    const firstFrame = spriteTileAnimationFirstFrame(bytes, path);
    return firstFrame === null ? null : spriteTileFrameFromReference(firstFrame, load, depth + 1);
  }
  const tile = classifyImageReference(reference);
  if (tile.kind === "tile") {
    const path = spriteProjectAssetPath("Tiles", tile.tileset);
    const bytes = await load(path);
    return bytes === null ? null : spriteTilePreview(bytes, path, tile.index);
  }
  if (tile.kind === "singleTile") {
    const path = spriteProjectAssetPath("Tiles", tile.path);
    const bytes = await load(path);
    return bytes === null ? null : spriteTilePreview(bytes, path);
  }
  return null;
}

/** Compose a TBM after resolving its tile refs, including TAN refs, through the shared project asset loader. */
export async function spriteTileBitmapPreviewFromAssets(
  bytes: Uint8Array,
  path: string,
  load: SpriteAssetLoader,
): Promise<SpritePreviewFrame | null> {
  const references = spriteTileBitmapReferences(bytes, path);
  if (references === null) return null;
  const tiles = new Map<string, SpritePreviewFrame>();
  for (const reference of references) {
    const frame = await spriteTileFrameFromReference(reference, load);
    if (frame !== null) tiles.set(reference, frame);
  }
  return spriteTileBitmapPreview(bytes, path, tiles);
}

/** Draw a picture on the ANM canvas; direct tile frames retain their native size and transparency. */
export function spriteAnimationCanvasPreview(
  source: SpritePreviewFrame,
  width: number,
  height: number,
  transparent?: { readonly r: number; readonly g: number; readonly b: number },
  scaleToCanvas = false,
): SpritePreviewFrame {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const sourceY = scaleToCanvas ? Math.min(source.height - 1, Math.floor(y * source.height / height)) : y;
    if (sourceY < 0 || sourceY >= source.height) continue;
    for (let x = 0; x < width; x += 1) {
      const sourceX = scaleToCanvas ? Math.min(source.width - 1, Math.floor(x * source.width / width)) : x;
      if (sourceX < 0 || sourceX >= source.width) continue;
      const from = (sourceY * source.width + sourceX) * 4;
      const to = (y * width + x) * 4;
      const r = source.rgba[from] ?? 0;
      const g = source.rgba[from + 1] ?? 0;
      const b = source.rgba[from + 2] ?? 0;
      rgba[to] = r;
      rgba[to + 1] = g;
      rgba[to + 2] = b;
      const isKey = transparent !== undefined && r === transparent.r && g === transparent.g && b === transparent.b;
      rgba[to + 3] = isKey ? 0 : source.rgba[from + 3] ?? 0;
    }
  }
  return { width, height, rgba };
}

/** Decode one 1-based .tst/.iso cell or .gph through the core's shared tile renderer. */
export function spriteTilePreview(bytes: Uint8Array, path: string, index = 1): SpritePreviewFrame | null {
  const decoded = decodeTileTexture(assetKey(path), bytes);
  if (!decoded.ok) return null;
  if (path.toLowerCase().endsWith(".gph")) return { width: decoded.texture.w, height: decoded.texture.h, rgba: decoded.texture.rgba };
  const tileWidth = path.toLowerCase().endsWith(".iso") ? decoded.texture.h * 2 : decoded.texture.h;
  if (!Number.isInteger(index) || index < 1 || (index - 1) * tileWidth + tileWidth > decoded.texture.w) return null;
  const rgba = new Uint8Array(tileWidth * decoded.texture.h * 4);
  for (let y = 0; y < decoded.texture.h; y += 1) {
    const from = (y * decoded.texture.w + (index - 1) * tileWidth) * 4;
    rgba.set(decoded.texture.rgba.subarray(from, from + tileWidth * 4), y * tileWidth * 4);
  }
  return { width: tileWidth, height: decoded.texture.h, rgba };
}

/** Names of tile assets required to compose a .tbm animation frame. */
export function spriteTileBitmapReferences(bytes: Uint8Array, path: string): readonly string[] | null {
  const parsed = readTileBitmap(new BinaryReader(bytes, path));
  if (!parsed.ok) return null;
  const references = new Set<string>();
  for (let x = 0; x < Math.max(0, parsed.value.width); x += 1) {
    for (let y = 0; y < Math.max(0, parsed.value.height); y += 1) {
      const cell = tileBitmapCell(parsed.value, x, y);
      if (cell !== undefined && cell.tile !== "") references.add(cell.tile);
    }
  }
  return [...references];
}

/** Compose a .tbm from its resolved tiles using the engine's shared compositor. */
export function spriteTileBitmapPreview(bytes: Uint8Array, path: string, tiles: ReadonlyMap<string, SpritePreviewFrame>): SpritePreviewFrame | null {
  const parsed = readTileBitmap(new BinaryReader(bytes, path));
  if (!parsed.ok) return null;
  const resolved = new Map<string, TileBitmapTile>();
  for (const [reference, frame] of tiles) resolved.set(reference, { w: frame.width, h: frame.height, rgba: frame.rgba });
  const composed = compositeTileBitmap(parsed.value, resolved);
  return composed.ok ? { width: composed.value.w, height: composed.value.h, rgba: composed.value.rgba } : null;
}

/** An already-decoded picture frame for the shared sprite editor preview (AD-28, images.md#the-shared-decode-contract). */
export interface SpritePreviewFrame {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

/** Decode an ordinary picture with the core image provider; no browser-specific image decoder is used. */
export function spritePicturePreview(bytes: Uint8Array, path: string): SpritePreviewFrame | null {
  const image = decodeTexture(bytes, path);
  return image.ok ? { width: image.value.w, height: image.value.h, rgba: image.value.rgba } : null;
}

export interface SpriteGifPreview {
  readonly frames: readonly SpritePreviewFrame[];
  readonly delay: number;
  readonly transparent: { readonly r: number; readonly g: number; readonly b: number };
}

/** Decode every GIF page with the same shared provider used by animation playback (AD-28, images.md#gif). */
export function spriteGifPreview(bytes: Uint8Array, path: string): SpriteGifPreview | null {
  const gif = decodeGif(bytes, path);
  if (!gif.ok || gif.value.frames.length === 0) return null;
  return {
    frames: gif.value.frames.map((frame) => ({ width: gif.value.w, height: gif.value.h, rgba: frame.rgba })),
    delay: gif.value.frames[0]?.delay ?? 0,
    transparent: gif.value.transparent,
  };
}
