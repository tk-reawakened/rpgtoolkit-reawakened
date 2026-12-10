import type { Character } from "@tk-reawakened/core";

/**
 * The character's equipment slots as an author reads them (story 29.4, #2965;
 * docs/design/definition-authoring-workspace.md#character-equipment-in-detail-story-294-2965 and
 * docs/spec/formats/character.md#defaults-and-fall-backs).
 *
 * These fields say which positions the character allows and which custom accessory positions an item may name. They
 * carry no inventory and no worn items, so the editor language never presents them as equipment the character owns.
 */

export type CharacterEquipmentFields = Pick<Character, "accessorySlots" | "bodySlots">;

/** The six editable body slots in stored order; stored slot 0 is padding (docs/spec/formats/character.md#layout). */
export const CHARACTER_BODY_SLOT_LABELS = [
  "Head",
  "Neck",
  "Left hand",
  "Right hand",
  "Body",
  "Legs",
] as const;

/** The ten editable accessory name slots; stored slot 0 is padding (docs/spec/formats/character.md#layout). */
export const CHARACTER_ACCESSORY_SLOT_COUNT = 10;

/** One body position the character may or may not allow armour in. */
export interface CharacterBodySlotEntry {
  /** The stored slot index (1-6). */
  readonly index: number;
  readonly label: string;
  /** The stored byte is 1: the character may wear armour in this position. */
  readonly enabled: boolean;
}

/** One custom accessory position and the name an item may use for it. */
export interface CharacterAccessorySlotEntry {
  /** The stored slot index (1-10). */
  readonly index: number;
  /** The stored name; `""` means the position is unused. */
  readonly name: string;
  /** The name is not empty, so an item may name this position. */
  readonly named: boolean;
}

/** The six body slots, in stored order, with missing stored entries read as not enabled. */
export function characterBodySlots(fields: CharacterEquipmentFields): readonly CharacterBodySlotEntry[] {
  return CHARACTER_BODY_SLOT_LABELS.map((label, position) => {
    const index = position + 1;
    return { index, label, enabled: fields.bodySlots[index] === 1 };
  });
}

/** The ten accessory positions, in stored order, with missing stored entries read as empty and unused. */
export function characterAccessorySlots(fields: CharacterEquipmentFields): readonly CharacterAccessorySlotEntry[] {
  return Array.from({ length: CHARACTER_ACCESSORY_SLOT_COUNT }, (_, position) => {
    const index = position + 1;
    const name = fields.accessorySlots[index] ?? "";
    return { index, name, named: name !== "" };
  });
}

/** One sentence saying which positions and names the character allows; it never implies items or worn equipment. */
export function characterEquipmentSummary(fields: CharacterEquipmentFields): string {
  const body = characterBodySlots(fields).filter((entry) => entry.enabled).map((entry) => entry.label);
  const accessories = characterAccessorySlots(fields)
    .filter((entry) => entry.named)
    .map((entry) => `Accessory ${entry.index} (${entry.name})`);
  return `Wearable body slots: ${body.length === 0 ? "none" : body.join(", ")}. `
    + `Named accessory positions: ${accessories.length === 0 ? "none" : accessories.join(", ")}.`;
}
