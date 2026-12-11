import type { Item } from "@tk-reawakened/core";
import { defineCommands } from "./command-definitions.ts";
import { ITEM_CAPABILITIES, itemIsBoardNpc, type ItemAuthoringFields, type ItemCapabilityId } from "./item-authoring.ts";

/**
 * The item editor's sections and commands (story 29.7, #1722;
 * docs/design/definition-authoring-workspace.md#item-sections-story-297-1722). A section is a view of the one open item
 * document. The capability switches are commands too, so the palette can turn a capability on or off and every control
 * only dispatches the command (ADR 0038).
 */
export const ITEM_SECTIONS = [
  { id: "overview", label: "Overview", command: "item.showOverview" },
  { id: "appearance", label: "Appearance", command: "item.showAppearance" },
  { id: "equipment", label: "Equipment", command: "item.showEquipment" },
  { id: "board", label: "Board", command: "item.showBoard" },
  { id: "uses", label: "Uses", command: "item.showUses" },
] as const;

export type ItemSection = (typeof ITEM_SECTIONS)[number]["id"];

/** The references an item stores that a host can pick or open. */
export type ItemReferenceField =
  | "battleAnimation"
  | "onEquipProgram"
  | "onRemoveProgram"
  | "menuUseProgram"
  | "battleUseProgram"
  | "multitaskProgram"
  | "activationProgram";

/** The project folder each reference belongs to, for a picker or an open path. */
export const ITEM_REFERENCE_FOLDERS: Readonly<Record<ItemReferenceField, "animations" | "programs">> = {
  battleAnimation: "animations",
  onEquipProgram: "programs",
  onRemoveProgram: "programs",
  menuUseProgram: "programs",
  battleUseProgram: "programs",
  multitaskProgram: "programs",
  activationProgram: "programs",
};

export interface ItemWorkspaceCommandContext {
  readonly section: ItemSection;
  readonly show: (section: ItemSection) => void;
  readonly item: ItemAuthoringFields | null;
  /** Why the item cannot be edited now (read-only file, conflict, saving), or null. */
  readonly readOnlyReason: string | null;
  readonly setCapability: (capability: ItemCapabilityId, enabled: boolean) => void;
  readonly setEligibilityListed: (listed: boolean) => void;
  readonly choose: (field: ItemReferenceField) => void;
  readonly createReference: (field: ItemReferenceField) => void;
  readonly canCreate: (field: ItemReferenceField) => boolean;
  readonly openReference: (field: ItemReferenceField) => void;
  readonly reference: (field: ItemReferenceField) => string;
  /** The reference field the author last focused, for the one palette action that opens a reference. */
  readonly activeReference: ItemReferenceField | null;
  readonly canOpen: boolean;
  readonly pickerAvailable: boolean;
}

/** The section an item opens on: a board NPC shows its look and interaction first; every other item opens on Overview. */
export function defaultItemSection(item: Pick<Item, "boardUsable" | "equipable" | "menuUsable" | "battleUsable"> | null): ItemSection {
  return item !== null && itemIsBoardNpc(item) ? "appearance" : "overview";
}

function capabilityCommandId(capability: ItemCapabilityId): string {
  return `item.toggle${capability[0]?.toUpperCase() ?? ""}${capability.slice(1)}`;
}

const CAPABILITY_COMMANDS = ITEM_CAPABILITIES.map((capability) => ({
  id: capabilityCommandId(capability.id),
  label: `Toggle ${capability.label} Capability`,
  description: `${capability.summary} This turns the capability on or off. It changes only the stored ${capability.label.toLowerCase()} flag: the fields it owns keep their values and return when it is turned on again.`,
  category: "Edit" as const,
  enabled: (context: ItemWorkspaceCommandContext): true | string =>
    context.item === null ? "Open an item to change its capabilities."
      : context.readOnlyReason ?? true,
  run: (context: ItemWorkspaceCommandContext) => {
    const item = context.item;
    if (item === null) return;
    context.setCapability(capability.id, item[capability.id] !== 1);
  },
}));

const REFERENCE_COMMANDS = ([
  ["battleAnimation", "Battle Animation", "the animation shown when the item is held or used in battle", "animations"],
  ["onEquipProgram", "Equip Program", "the program that runs when the item is equipped", "programs"],
  ["onRemoveProgram", "Remove Program", "the program that runs when the item is removed", "programs"],
  ["menuUseProgram", "Menu-Use Program", "the program that runs when the item is used from the menu", "programs"],
  ["battleUseProgram", "Battle-Use Program", "the program that runs when the item is used in battle", "programs"],
  ["multitaskProgram", "Board Program", "the program that runs continuously while the item is on a board", "programs"],
  ["activationProgram", "Activation Program", "the program that runs when the player activates the item on a board", "programs"],
] as const).map(([field, label, purpose, kind]) => ({
  id: `item.choose${field[0]?.toUpperCase() ?? ""}${field.slice(1)}`,
  label: `Choose ${label}`,
  description: `Choose ${purpose} from the project. A cancelled picker changes nothing; a failure keeps the current reference and shows why.`,
  category: "Edit" as const,
  enabled: (context: ItemWorkspaceCommandContext): true | string =>
    context.item === null ? "Open an item to choose its references."
      : context.readOnlyReason ?? (context.pickerAvailable ? true : "This host has no asset picker; type the reference instead."),
  run: (context: ItemWorkspaceCommandContext) => {
    if (kind === "animations" || kind === "programs") context.choose(field as ItemReferenceField);
  },
}));

export const ITEM_WORKSPACE_COMMANDS = defineCommands<ItemWorkspaceCommandContext>([
  {
    id: "item.showOverview",
    label: "Show Item Overview",
    description: "Shows the item's name, description, prices, key-item flag and what its capabilities currently make it. Changes only what the editor shows; nothing in the item file changes.",
    category: "View",
    run: (context) => context.show("overview"),
  },
  {
    id: "item.showAppearance",
    label: "Show Item Appearance",
    description: "Shows the item's sprite graphics: walk, idle and custom stances, movement timing and collision bases. Changes only what the editor shows; nothing in the item file changes.",
    category: "View",
    run: (context) => context.show("appearance"),
  },
  {
    id: "item.showEquipment",
    label: "Show Item Equipment",
    description: "Shows the equipment slots, accessory name, stat bonuses, equip and remove programs, the shared battle animation and which characters may wear it. Changes only what the editor shows.",
    category: "View",
    run: (context) => context.show("equipment"),
  },
  {
    id: "item.showBoard",
    label: "Show Item Board Behaviour",
    description: "Shows the program that runs while the item is on a board and the program that runs when the player activates it. Activation is an interaction, not automatic pickup. Changes only what the editor shows.",
    category: "View",
    run: (context) => context.show("board"),
  },
  {
    id: "item.showUses",
    label: "Show Item Uses",
    description: "Shows the separate menu-use and battle-use effects and programs, each with its signed HP and SMP change. Changes only what the editor shows; nothing in the item file changes.",
    category: "View",
    run: (context) => context.show("uses"),
  },
  ...CAPABILITY_COMMANDS,
  {
    id: "item.setEligibilityListed",
    label: "Switch Item Eligibility to Listed Characters",
    description: "Chooses whether every character may equip the item or only the listed ones. It changes the eligibility flag only; names already in the list stay stored. Choosing listed characters needs at least one name.",
    category: "Edit",
    enabled: (context) => {
      if (context.item === null) return "Open an item to change who may equip it.";
      if (context.readOnlyReason !== null) return context.readOnlyReason;
      if (context.item.usedBy === 0 && !context.item.allowedCharacters.some((name) => name.trim() !== "")) {
        return "Type at least one character name before limiting the item to listed characters.";
      }
      return true;
    },
    run: (context) => {
      if (context.item === null) return;
      context.setEligibilityListed(context.item.usedBy === 0);
    },
  },
  ...REFERENCE_COMMANDS,
  {
    id: "item.createReference",
    label: "Create New Item Reference",
    description: "Makes a new file for the reference field you last focused and stores it there, so the item points at a file that exists. The host asks where to put it and what to call it, then writes it through the same New command as the project tree; cancelling or a refusal keeps the current reference and says why. Nothing is created when the host cannot make that kind of file.",
    category: "Edit",
    enabled: (context) => {
      if (context.item === null) return "Open an item to create its references.";
      if (context.readOnlyReason !== null) return context.readOnlyReason;
      const field = context.activeReference;
      if (field === null) return "Focus a reference field first.";
      return context.canCreate(field) ? true : "This host cannot create that kind of file.";
    },
    run: (context) => {
      if (context.activeReference !== null) context.createReference(context.activeReference);
    },
  },
  {
    id: "item.openReference",
    label: "Open Focused Item Reference",
    description: "Opens the item reference in the field you last focused, in its own editor. A cancelled visit changes nothing; a host that cannot open it says why. Type a reference or choose one first.",
    category: "Edit",
    enabled: (context) => {
      if (context.item === null) return "Open an item to open its references.";
      const field = context.activeReference;
      if (field === null) return "Focus a reference field first.";
      if (context.reference(field).trim() === "") return "This reference field is empty.";
      return context.canOpen ? true : "This host cannot open that reference.";
    },
    run: (context) => {
      if (context.activeReference !== null) context.openReference(context.activeReference);
    },
  },
]);
