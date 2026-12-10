import type { Item } from "@tk-reawakened/core";

/**
 * The item authoring contract (story 29.7, #1722;
 * docs/design/definition-authoring-workspace.md#item-sections-story-297-1722 and docs/editor-features.md T-55).
 *
 * An item's four capabilities are independent stored bytes. This module names them, says which stored flag each one
 * owns, and holds the one shared rule for the numeric width of prices and effects. It also holds the eligibility check
 * that stops an edit making equipment unwearable. Everything here is pure: no DOM, no file, no state.
 */

export type ItemCapabilityId = "equipable" | "menuUsable" | "boardUsable" | "battleUsable";

export interface ItemCapability {
  readonly id: ItemCapabilityId;
  readonly label: string;
  /** The stored flag this capability owns (docs/spec/formats/item.md#layout fields 5). */
  readonly field: ItemCapabilityId;
  /** The section that holds the capability's fields. Overview always holds its switch. */
  readonly section: "equipment" | "board" | "uses";
  /** One line, in game-author words, for the switch's usefulness. */
  readonly summary: string;
}

export const ITEM_CAPABILITIES: readonly ItemCapability[] = [
  {
    id: "equipable",
    label: "Equipable",
    field: "equipable",
    section: "equipment",
    summary: "A character can wear it in one of its equipment slots.",
  },
  {
    id: "menuUsable",
    label: "Menu-usable",
    field: "menuUsable",
    section: "uses",
    summary: "A character can use it from the menu.",
  },
  {
    id: "boardUsable",
    label: "Board-usable",
    field: "boardUsable",
    section: "board",
    summary: "It can stand on a board as an object or NPC.",
  },
  {
    id: "battleUsable",
    label: "Battle-usable",
    field: "battleUsable",
    section: "uses",
    summary: "A character can use it in battle.",
  },
];

export type ItemTextField =
  | "name"
  | "description"
  | "accessoryName"
  | "onEquipProgram"
  | "onRemoveProgram"
  | "menuUseProgram"
  | "battleUseProgram"
  | "multitaskProgram"
  | "activationProgram";
export type ItemFlagField = "equipable" | "menuUsable" | "boardUsable" | "battleUsable" | "usedBy" | "keyItem";
export type ItemPriceField = "buyPrice" | "sellPrice";
export type ItemUseContext = "menu" | "battle";
export type ItemUseEffectField = "hp" | "smp";

export const ITEM_TEXT_FIELDS: readonly ItemTextField[] = [
  "name", "description", "accessoryName", "onEquipProgram", "onRemoveProgram",
  "menuUseProgram", "battleUseProgram", "multitaskProgram", "activationProgram",
];
export const ITEM_FLAG_FIELDS: readonly ItemFlagField[] = [
  "equipable", "menuUsable", "boardUsable", "battleUsable", "usedBy", "keyItem",
];

/** The seven editor equipment slots (docs/spec/formats/item.md#layout field 10); stored slot 0 is reserved. */
export const ITEM_EQUIP_SLOTS = [
  { index: 1, label: "Head" },
  { index: 2, label: "Neck" },
  { index: 3, label: "Left hand" },
  { index: 4, label: "Right hand" },
  { index: 5, label: "Body" },
  { index: 6, label: "Legs" },
  { index: 7, label: "Accessory" },
] as const;

/** The four equipment bonuses in stored order: HP, DP, FP, SMP (field 12). */
export const ITEM_EQUIP_BONUSES = ["Health (HP)", "Defence (DP)", "Fighting power (FP)", "Special-move power (SMP)"] as const;

export const ITEM_ALLOWED_CHARACTER_SLOTS = 51;

/** The item fields the shared document exposes to its editor; text the engine stores is kept in stored order. */
export type ItemAuthoringFields = Pick<Item,
  | "minor" | "name" | "description"
  | "equipable" | "menuUsable" | "boardUsable" | "battleUsable"
  | "usedBy" | "allowedCharacters"
  | "buyPrice" | "sellPrice" | "keyItem"
  | "equipSlots" | "accessoryName" | "equipBonus"
  | "onEquipProgram" | "onRemoveProgram"
  | "menuUseHp" | "menuUseSmp" | "menuUseProgram"
  | "battleUseHp" | "battleUseSmp" | "battleUseProgram"
  | "multitaskProgram" | "activationProgram"
>;

export const INT16_MIN = -32_768;
export const INT16_MAX = 32_767;
export const INT32_MIN = -2_147_483_648;
export const INT32_MAX = 2_147_483_647;

/**
 * Prices and the bonus/menu/battle effect values are 32-bit from item minor 3 (docs/spec/formats/item.md#layout:
 * `int` at `minor >= 3`, `short` below). This is the one place the width is decided, for the writer's refusal and the
 * editable field's range.
 */
export function itemNumbersAreWide(minor: number): boolean {
  return minor >= 3;
}

export function itemNumberRange(minor: number): { readonly minimum: number; readonly maximum: number } {
  return itemNumbersAreWide(minor) ? { minimum: INT32_MIN, maximum: INT32_MAX } : { minimum: INT16_MIN, maximum: INT16_MAX };
}

export function itemCapability(id: ItemCapabilityId): ItemCapability {
  const found = ITEM_CAPABILITIES.find((capability) => capability.id === id);
  if (found === undefined) throw new Error(`Unknown item capability "${id}".`);
  return found;
}

export function itemCapabilityEnabled(fields: Pick<Item, ItemCapabilityId>, id: ItemCapabilityId): boolean {
  return fields[id] === 1;
}

/** What the stored flags currently make this item, in game-author words; empty when no capability is on. */
export function itemCapabilitySummary(fields: Pick<Item, ItemCapabilityId>): string {
  const enabled = ITEM_CAPABILITIES.filter((capability) => fields[capability.id] === 1).map((capability) => capability.label.toLowerCase());
  if (enabled.length === 0) return "No capability is on yet.";
  if (enabled.length === 1) return `${enabled[0]} is on.`;
  return `${enabled.slice(0, -1).join(", ")} and ${enabled.at(-1)} are on.`;
}

/**
 * The one composition rule that can block an edit. Listing characters while the list holds no name would make the
 * equipment unwearable, so the edit is refused; the item keeps whatever eligibility and names it had. Every other
 * combination of capabilities is allowed and preserved.
 */
export function itemEligibilityIssue(fields: Pick<Item, "usedBy" | "allowedCharacters">): string | null {
  if (fields.usedBy !== 1) return null;
  if (fields.allowedCharacters.some((name) => name.trim() !== "")) return null;
  return "Choose at least one character in the list, or allow every character, before limiting this item.";
}

/** Whether a stored flag edit would leave "only listed characters" selected with no name at all. */
export function clearingLastItemCharacter(
  fields: Pick<Item, "usedBy" | "allowedCharacters">,
  index: number,
  value: string,
): boolean {
  if (fields.usedBy !== 1 || value.trim() !== "") return false;
  return fields.allowedCharacters.every((name, slot) => slot === index || name.trim() === "");
}

/** Whether the item is a board NPC by the documented definition: board-usable only. */
export function itemIsBoardNpc(fields: Pick<Item, ItemCapabilityId>): boolean {
  return fields.boardUsable === 1 && fields.equipable === 0 && fields.menuUsable === 0 && fields.battleUsable === 0;
}
