import {
  ITEM_REFERENCE_FOLDERS,
  canCreateReference,
  ITEM_CAPABILITIES,
  ITEM_EQUIP_BONUSES,
  ITEM_EQUIP_SLOTS,
  itemCapabilitySummary,
  itemNumberRange,
  projectLayoutForDocumentPath,
  referencePath,
  type AssetKind,
  type ItemCapabilityId,
  type ItemReferenceField,
  type ItemSection,
  type PendingEdits,
  type PickOutcome,
  type ReferenceCreation,
  type SpriteCommand,
  type SpriteDocumentSnapshot,
} from "@tk-reawakened/editor-model";
import type { Capabilities, DocumentEdited, FileSystemService } from "@tk-reawakened/platform-services";
import type { ComponentChildren, JSX } from "preact";
import { useEffect } from "preact/hooks";
import { CommandButton } from "./command-scope.tsx";
import type { SpriteViewDocument } from "./sprite-view.tsx";
import { useDocumentSnapshot } from "./use-document.ts";
import { useSpriteForm } from "./sprite-form.tsx";

/**
 * The item editor's four authoring sections (story 29.7, #1722;
 * docs/design/definition-authoring-workspace.md#item-sections-story-297-1722). Overview, Equipment, Board and Uses are
 * views of the one `.itm` document; Appearance stays the shared SpriteView. Capability switches are commands in the
 * workspace; the field entry here is an edit, as ADR 0038 decision 1 says.
 */

type ItemFields = NonNullable<SpriteDocumentSnapshot["item"]>;

export interface ItemAuthoringHandlers {
  choose(field: ItemReferenceField): void;
  createReference(field: ItemReferenceField): void;
  openReference(field: ItemReferenceField): void;
  setCapability(capability: ItemCapabilityId, enabled: boolean): void;
  setEligibilityListed(listed: boolean): void;
}

export interface ItemPanels {
  readonly active: ItemSection;
  readonly panelId: (section: ItemSection) => string;
  readonly tabId: (section: ItemSection) => string;
}

export interface ItemAuthoringViewProps {
  readonly doc: SpriteViewDocument;
  readonly fs: Pick<FileSystemService, "readProject">;
  readonly capabilities: Capabilities;
  readonly onEdited: (event: DocumentEdited) => void;
  readonly pickAsset?: (request: { readonly kind: AssetKind; readonly extensions: readonly string[]; readonly field: string }) => Promise<PickOutcome>;
  /** The host's route to make a new file for a reference that does not exist yet (issue #4972); absent when it cannot. */
  readonly referenceCreation?: ReferenceCreation;
  readonly open?: (path: string) => Promise<string | null>;
  readonly pendingEdits?: PendingEdits;
  readonly sections: ItemPanels;
  readonly handlers: { current: ItemAuthoringHandlers | null };
  readonly onReferenceFocus: (field: ItemReferenceField | null) => void;
}

const REFERENCE_LABELS: Readonly<Record<ItemReferenceField, string>> = {
  battleAnimation: "Battle animation",
  onEquipProgram: "Equip program",
  onRemoveProgram: "Remove program",
  menuUseProgram: "Menu-use program",
  battleUseProgram: "Battle-use program",
  multitaskProgram: "Board program",
  activationProgram: "Activation program",
};

const REFERENCE_KINDS: Readonly<Record<ItemReferenceField, AssetKind>> = {
  battleAnimation: "animations",
  onEquipProgram: "programs",
  onRemoveProgram: "programs",
  menuUseProgram: "programs",
  battleUseProgram: "programs",
  multitaskProgram: "programs",
  activationProgram: "programs",
};

const REFERENCE_EXTENSIONS: Readonly<Record<ItemReferenceField, readonly string[]>> = {
  battleAnimation: [".anm", ".gif"],
  onEquipProgram: [".prg"],
  onRemoveProgram: [".prg"],
  menuUseProgram: [".prg"],
  battleUseProgram: [".prg"],
  multitaskProgram: [".prg"],
  activationProgram: [".prg"],
};

const CAPABILITY_COMMAND: Readonly<Record<ItemCapabilityId, string>> = {
  equipable: "item.toggleEquipable",
  menuUsable: "item.toggleMenuUsable",
  boardUsable: "item.toggleBoardUsable",
  battleUsable: "item.toggleBattleUsable",
};

function panelProps(sections: ItemPanels, section: ItemSection): JSX.IntrinsicElements["div"] {
  return {
    class: "tkr-definition-panel",
    role: "tabpanel",
    id: sections.panelId(section),
    "aria-labelledby": sections.tabId(section),
    hidden: sections.active !== section,
  };
}

export function ItemAuthoringView({ doc, fs: _fs, capabilities: _capabilities, onEdited, pickAsset, referenceCreation, open,
  pendingEdits, sections, handlers, onReferenceFocus }: ItemAuthoringViewProps) {
  const snapshot = useDocumentSnapshot(doc);
  const item = snapshot.item;
  const disabled = snapshot.readOnly !== null || snapshot.conflict !== null || snapshot.saving;
  const layout = projectLayoutForDocumentPath(doc.identity.path);

  const form = useSpriteForm({ doc, pendingEdits, onEdited, noun: "item", disabled });
  const { feedback, setFeedback } = form;
  const submit = (command: SpriteCommand): void => { void form.submit(command); };

  const referenceCommand = (field: ItemReferenceField, value: string): SpriteCommand =>
    field === "battleAnimation" ? { type: "set-item-battle-animation", file: value } : { type: "set-item-text", field, value };

  const choose = async (field: ItemReferenceField): Promise<void> => {
    if (pickAsset === undefined) { setFeedback("Type a reference"); return; }
    const label = REFERENCE_LABELS[field];
    const typed = form.fields.typed(field);
    try {
      const outcome = await pickAsset({ kind: REFERENCE_KINDS[field], extensions: REFERENCE_EXTENSIONS[field], field: `Choose the item's ${label.toLowerCase()}` });
      if (!outcome.chosen) return;
      form.place(field, typed, outcome.reference);
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "Picker failed");
    }
  };

  const createReference = async (field: ItemReferenceField): Promise<void> => {
    if (!canCreateReference(referenceCreation, REFERENCE_KINDS[field])) {
      setFeedback("Creation unavailable");
      return;
    }
    const label = REFERENCE_LABELS[field];
    const typed = form.fields.typed(field);
    try {
      const outcome = await referenceCreation!.create({ kind: REFERENCE_KINDS[field], extensions: REFERENCE_EXTENSIONS[field], field: `New item ${label.toLowerCase()}` });
      if (!outcome.created) {
        if (outcome.message !== undefined) setFeedback(outcome.message);
        return;
      }
      form.place(field, typed, outcome.reference);
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "File not created");
    }
  };

  const openReference = async (field: ItemReferenceField): Promise<void> => {
    const reference = referenceValue(field).trim();
    if (reference === "") { setFeedback("No reference"); return; }
    if (open === undefined) { setFeedback("Opening unavailable"); return; }
    const path = referencePath(layout, ITEM_REFERENCE_FOLDERS[field], reference);
    const message = await open(path);
    if (message !== null) setFeedback(message);
  };

  const referenceValue = (field: ItemReferenceField, now: SpriteDocumentSnapshot = snapshot): string =>
    field === "battleAnimation" ? now.battleAnimations[0] ?? "" : now.item?.[field] ?? "";

  useEffect(() => {
    handlers.current = {
      choose: (field) => { void choose(field); },
      createReference: (field) => { void createReference(field); },
      openReference: (field) => { void openReference(field); },
      setCapability: (capability, enabled) => {
        submit({ type: "set-item-flag", field: capability, value: enabled ? 1 : 0 });
      },
      setEligibilityListed: (listed) => {
        submit({ type: "set-item-flag", field: "usedBy", value: listed ? 1 : 0 });
      },
    };
    return () => { handlers.current = null; };
  });

  const textInput = (label: string, key: string, read: (item: ItemFields) => string, command: (value: string) => SpriteCommand, extraDisabled = false): JSX.Element =>
    form.text(key, label, (now) => read(now.item!), command, disabled || extraDisabled);

  const numericInput = (label: string, key: string, read: (item: ItemFields) => number, minimum: number, maximum: number,
    command: (value: number) => SpriteCommand, extraDisabled = false): JSX.Element =>
    form.number(key, label, (now) => read(now.item!), { minimum, maximum }, command, disabled || extraDisabled);

  const referenceRow = (field: ItemReferenceField, disabledByCapability: boolean): JSX.Element => {
    const label = REFERENCE_LABELS[field];
    const commandSuffix = field[0]?.toUpperCase() ?? "";
    return <div class="tkr-item-reference">
      {form.text(field, label, (now) => referenceValue(field, now), (value) => referenceCommand(field, value), disabled || disabledByCapability, { onFocus: () => onReferenceFocus(field) })}
      <span class="tkr-item-reference-actions">
        <CommandButton command={`item.choose${commandSuffix}${field.slice(1)}`} aria-label={`Choose ${label.toLowerCase()}`}>Choose…</CommandButton>
        {canCreateReference(referenceCreation, REFERENCE_KINDS[field]) && <CommandButton command="item.createReference"
          aria-label={`New ${label.toLowerCase()}`}
          onPointerDown={() => onReferenceFocus(field)} onFocus={() => onReferenceFocus(field)}>New…</CommandButton>}
        <CommandButton command="item.openReference" aria-label={`Open ${label.toLowerCase()}`}
          onPointerDown={() => onReferenceFocus(field)} onFocus={() => onReferenceFocus(field)}>Open</CommandButton>
      </span>
    </div>;
  };

  if (item === null) {
    return <section class="tkr-item-authoring" aria-label="Item authoring"><p>No item fields</p></section>;
  }

  const range = itemNumberRange(item.minor);
  const equipDisabled = item.equipable !== 1;
  const boardDisabled = item.boardUsable !== 1;
  const menuDisabled = item.menuUsable !== 1;
  const battleDisabled = item.battleUsable !== 1;
  const capabilityButton = (id: ItemCapabilityId): JSX.Element => (
    <CommandButton command={CAPABILITY_COMMAND[id]} aria-pressed={item[id] === 1} class="tkr-item-capability">
      {ITEM_CAPABILITIES.find((capability) => capability.id === id)?.label ?? id}
    </CommandButton>
  );
  const referenceNote = <p class="tkr-item-hint">Type or choose</p>;
  const inactiveNote = (label: string, on: boolean): ComponentChildren =>
    on ? null : <p class="tkr-item-inactive"><span><strong>{label}</strong> is off</span>{" · "}<span>Enable in Overview</span>{" · "}<span>Values kept</span></p>;

  return <section class="tkr-item-authoring" aria-label="Item authoring" {...form.fields.events}>
    <div {...panelProps(sections, "overview")} class="tkr-definition-panel tkr-item-panel tkr-item-overview">
      {/* The character editor's Overview shape (connected-editor mockup): identity, then values, then what it can do. */}
      <fieldset class="tkr-item-identity">
        <legend>Identity</legend>
        {textInput("Item name", "name", (now) => now.name, (value) => ({ type: "set-item-text", field: "name", value }))}
        {textInput("Description", "description", (now) => now.description, (value) => ({ type: "set-item-text", field: "description", value }))}
      </fieldset>
      <fieldset class="tkr-item-value">
        <legend>Price</legend>
        <div class="tkr-item-prices">
          {numericInput("Buy price", "buyPrice", (now) => now.buyPrice, range.minimum, range.maximum,
            (value) => ({ type: "set-item-price", field: "buyPrice", value }))}
          {numericInput("Sell price", "sellPrice", (now) => now.sellPrice, range.minimum, range.maximum,
            (value) => ({ type: "set-item-price", field: "sellPrice", value }))}
        </div>
        <label class="tkr-item-check"><input type="checkbox" aria-label="Key item" checked={item.keyItem === 1} disabled={disabled}
          onChange={(event) => submit({ type: "set-item-flag", field: "keyItem", value: event.currentTarget.checked ? 1 : 0 })} />Key item</label>
        <p class="tkr-item-hint">No built-in effect</p>
      </fieldset>
      <fieldset class="tkr-item-capabilities" disabled={disabled}>
        <legend>Use contexts</legend>
        <div class="tkr-item-capability-choices">
          {capabilityButton("equipable")}
          {capabilityButton("menuUsable")}
          {capabilityButton("boardUsable")}
          {capabilityButton("battleUsable")}
        </div>
        <p role="status" class="tkr-item-capability-summary">{itemCapabilitySummary(item)}</p>
      </fieldset>
    </div>

    <div {...panelProps(sections, "equipment")} class="tkr-definition-panel tkr-item-panel tkr-item-equipment">
      {inactiveNote("Equipable", !equipDisabled)}
      <fieldset class="tkr-item-slots" disabled={disabled || equipDisabled}>
        <legend>Equipment slots</legend>
        <div class="tkr-item-slot-grid">{ITEM_EQUIP_SLOTS.map((slot) => <label key={slot.index} class="tkr-item-check">
          <input type="checkbox" aria-label={`${slot.label} slot`} checked={item.equipSlots[slot.index] === 1} disabled={disabled || equipDisabled}
            onChange={(event) => submit({ type: "set-item-equip-slot", index: slot.index, value: event.currentTarget.checked ? 1 : 0 })} />{slot.label}
        </label>)}</div>
      </fieldset>
      {textInput("Accessory name", "accessoryName", (now) => now.accessoryName, (value) => ({ type: "set-item-text", field: "accessoryName", value }), equipDisabled)}
      <fieldset class="tkr-item-bonuses" disabled={disabled || equipDisabled}>
        <legend>Bonuses while equipped</legend>
        <div class="tkr-item-bonus-grid">{ITEM_EQUIP_BONUSES.map((label, index) => numericInput(label, `equipBonus-${index}`, (now) => now.equipBonus[index] ?? 0, range.minimum, range.maximum,
          (value) => ({ type: "set-item-bonus", index, value }), equipDisabled))}</div>
      </fieldset>
      <fieldset class="tkr-item-programs" disabled={disabled || equipDisabled}>
        <legend>Equip and remove</legend>
        {referenceRow("onEquipProgram", equipDisabled)}
        {referenceRow("onRemoveProgram", equipDisabled)}
      </fieldset>
      <fieldset class="tkr-item-animation" disabled={disabled || equipDisabled}>
        <legend>Battle animation</legend>
        <p class="tkr-item-hint">Also in Appearance</p>
        {referenceRow("battleAnimation", equipDisabled)}
      </fieldset>
      <fieldset class="tkr-item-eligibility" disabled={disabled || equipDisabled}>
        <legend>Who may equip</legend>
        <CommandButton command="item.setEligibilityListed" aria-pressed={item.usedBy === 1}>Only listed characters</CommandButton>
        <p class="tkr-item-hint">{item.usedBy === 0 ? <><span>Everyone may equip</span>{" · "}<span>Names kept</span></> : "Listed characters only"}</p>
        <div class="tkr-item-character-slots">
          {Array.from({ length: 50 }, (_, index) => index + 1).map((slot) => textInput(`Character slot ${slot}`, `character-${slot}`,
            (now) => now.allowedCharacters[slot] ?? "", (value) => ({ type: "set-item-character", index: slot, value }), equipDisabled))}
        </div>
        <p class="tkr-item-hint"><span>Matching slot required</span>{" · "}<span>Menu use unaffected</span></p>
      </fieldset>
      {referenceNote}
    </div>

    <div {...panelProps(sections, "board")} class="tkr-definition-panel tkr-item-panel tkr-item-board">
      {inactiveNote("Board-usable", !boardDisabled)}
      <p class="tkr-item-hint"><span>Board program loops</span>{" · "}<span>Placement trigger activates</span>{" · "}<span>No automatic pickup</span></p>
      <fieldset class="tkr-item-programs" disabled={disabled || boardDisabled}>
        <legend>Programs on a board</legend>
        {referenceRow("multitaskProgram", boardDisabled)}
        {referenceRow("activationProgram", boardDisabled)}
      </fieldset>
      <p class="tkr-item-hint"><span>Placements may override</span>{" · "}<span>Overrides stay</span></p>
      {referenceNote}
    </div>

    <div {...panelProps(sections, "uses")} class="tkr-definition-panel tkr-item-panel tkr-item-uses">
      <div class="tkr-item-use-columns">
      <fieldset class="tkr-item-use" disabled={disabled || menuDisabled}>
        <legend>Menu use</legend>
        {inactiveNote("Menu-usable", !menuDisabled)}
        <p class="tkr-item-hint"><span>Negatives reduce</span>{" · "}<span>Affects item user</span>{" · "}<span>Ignores eligibility</span></p>
        {numericInput("Menu HP change", "menuUseHp", (now) => now.menuUseHp, range.minimum, range.maximum,
          (value) => ({ type: "set-item-use", context: "menu", field: "hp", value }), menuDisabled)}
        {numericInput("Menu SMP change", "menuUseSmp", (now) => now.menuUseSmp, range.minimum, range.maximum,
          (value) => ({ type: "set-item-use", context: "menu", field: "smp", value }), menuDisabled)}
        {referenceRow("menuUseProgram", menuDisabled)}
      </fieldset>
      <fieldset class="tkr-item-use" disabled={disabled || battleDisabled}>
        <legend>Used in battle</legend>
        {inactiveNote("Battle-usable", !battleDisabled)}
        <p class="tkr-item-hint"><span>Negatives reduce</span>{" · "}<span>Battle chooses target</span></p>
        {numericInput("Battle HP change", "battleUseHp", (now) => now.battleUseHp, range.minimum, range.maximum,
          (value) => ({ type: "set-item-use", context: "battle", field: "hp", value }), battleDisabled)}
        {numericInput("Battle SMP change", "battleUseSmp", (now) => now.battleUseSmp, range.minimum, range.maximum,
          (value) => ({ type: "set-item-use", context: "battle", field: "smp", value }), battleDisabled)}
        {referenceRow("battleUseProgram", battleDisabled)}
      </fieldset>
      </div>
      {referenceNote}
    </div>

    <p class="tkr-definition-status" role="status">{feedback}{form.pending > 0 ? ` (${form.pending} pending)` : ""}</p>
  </section>;
}
