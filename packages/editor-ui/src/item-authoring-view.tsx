import {
  ITEM_REFERENCE_FOLDERS,
  canCreateReference,
  createEditTracker,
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
} from "@tk-reawakened/editor-model";
import type { Capabilities, DocumentEdited, FileSystemService } from "@tk-reawakened/platform-services";
import type { ComponentChildren, JSX } from "preact";
import { Fragment } from "preact";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { CommandButton } from "./command-scope.tsx";
import type { SpriteViewDocument } from "./sprite-view.tsx";
import { useDocumentSnapshot } from "./use-document.ts";

/**
 * The item editor's four authoring sections (story 29.7, #1722;
 * docs/design/definition-authoring-workspace.md#item-sections-story-297-1722). Overview, Equipment, Board and Uses are
 * views of the one `.itm` document; Appearance stays the shared SpriteView. Capability switches are commands in the
 * workspace; the field entry here is an edit, as ADR 0038 decision 1 says.
 */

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

type Drafts = Readonly<Record<string, string>>;
type Cleanup = readonly (readonly [string, string])[];
type PendingDraft = { readonly generation: number; readonly count: number };

let viewsMade = 0;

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

function without(drafts: Drafts, key: string): Drafts {
  const { [key]: _removed, ...rest } = drafts;
  return rest;
}

function integerValue(raw: string, minimum: number, maximum: number): number | null {
  if (raw.trim() === "") return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= minimum && value <= maximum ? value : null;
}

export function ItemAuthoringView({ doc, fs: _fs, capabilities: _capabilities, onEdited, pickAsset, referenceCreation, open,
  pendingEdits, sections, handlers, onReferenceFocus }: ItemAuthoringViewProps) {
  const snapshot = useDocumentSnapshot(doc);
  const item = snapshot.item;
  const [drafts, setDrafts] = useState<Drafts>({});
  const [feedback, setFeedback] = useState("");
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const [ids] = useState(() => {
    viewsMade += 1;
    return `tkr-item-${viewsMade}`;
  });
  const [pendingCount, setPendingCount] = useState(0);
  const submitted = useRef(createEditTracker());
  const draftVersions = useRef(new Map<string, number>());
  const mutationGeneration = useRef(0);
  const observedSnapshot = useRef(snapshot);
  const pendingDraftKeys = useRef(new Map<string, PendingDraft>());
  const disabled = snapshot.readOnly !== null || snapshot.conflict !== null || snapshot.saving;
  const layout = projectLayoutForDocumentPath(doc.identity.path);

  const isDraftPending = (key: string): boolean => {
    const pending = pendingDraftKeys.current.get(key);
    return pending?.generation === mutationGeneration.current && pending.count > 0;
  };

  useLayoutEffect(() => { pendingEdits?.register(submitted.current); }, [pendingEdits]);

  useEffect(() => {
    observedSnapshot.current = doc.getSnapshot();
    return doc.subscribe(() => {
      const previous = observedSnapshot.current;
      const next = doc.getSnapshot();
      observedSnapshot.current = next;
      if (previous.conflict !== null && next.conflict === null && !next.dirty && next.edits.length === 0) {
        mutationGeneration.current += 1;
        pendingDraftKeys.current.clear();
        draftVersions.current.clear();
        setDrafts({});
        setErrors({});
        setFeedback("Item fields were reloaded from disk.");
      }
    });
  }, [doc]);

  const submit = (command: SpriteCommand, clear: Cleanup = []): void => {
    const generation = mutationGeneration.current;
    const finishSubmission = submitted.current.begin();
    for (const [key] of clear) {
      const pending = pendingDraftKeys.current.get(key);
      pendingDraftKeys.current.set(key, { generation, count: pending?.generation === generation ? pending.count + 1 : 1 });
    }
    setPendingCount((count) => count + 1);
    void (async (): Promise<void> => {
      try {
        if (generation !== mutationGeneration.current) return;
        if (doc.getSnapshot().conflict !== null) {
          setFeedback("Resolve the external-change conflict before applying item edits.");
          return;
        }
        const result = await doc.apply(command);
        if (generation !== mutationGeneration.current) return;
        if (!result.ok) {
          setFeedback(result.rejection.message);
          return;
        }
        setFeedback("Item change recorded. Save the document to keep it.");
        onEdited({ document: doc.identity.key, editId: result.editId, label: "Edit item" });
        if (clear.length > 0) {
          setDrafts((current) => {
            const next = { ...current };
            for (const [key, value] of clear) if (next[key] === value) delete next[key];
            return next;
          });
        }
      } catch (error) {
        if (generation === mutationGeneration.current) setFeedback(error instanceof Error ? error.message : "The item change could not be applied.");
      } finally {
        for (const [key] of clear) {
          const pending = pendingDraftKeys.current.get(key);
          if (pending?.generation !== generation) continue;
          if (pending.count <= 1) pendingDraftKeys.current.delete(key);
          else pendingDraftKeys.current.set(key, { generation, count: pending.count - 1 });
        }
        setPendingCount((count) => Math.max(0, count - 1));
        finishSubmission();
      }
    })();
  };

  const text = (key: string, value: string): string => drafts[key] ?? value;
  const editText = (key: string, value: string): void => {
    draftVersions.current.set(key, (draftVersions.current.get(key) ?? 0) + 1);
    setDrafts((current) => ({ ...current, [key]: value }));
  };
  const setError = (key: string, message: string | null): void => setErrors((current) => {
    if (message === null) return key in current ? without(current, key) : current;
    return current[key] === message ? current : { ...current, [key]: message };
  });

  const referenceCommand = (field: ItemReferenceField, value: string): SpriteCommand =>
    field === "battleAnimation" ? { type: "set-item-battle-animation", file: value } : { type: "set-item-text", field, value };

  const applyTextValue = (key: string, value: string, command: (value: string) => SpriteCommand): void => {
    if (value.includes("\0")) { setFeedback("This text field cannot contain a NUL character."); return; }
    submit(command(value), [[key, value]]);
  };

  const commitInteger = (raw: string, minimum: number, maximum: number, current: number, command: (value: number) => SpriteCommand, key: string): void => {
    const value = integerValue(raw, minimum, maximum);
    if (value === null) {
      const message = `Enter a whole number from ${minimum} to ${maximum}.`;
      setError(key, message);
      setFeedback(message);
      return;
    }
    setError(key, null);
    if (value === current && !isDraftPending(key)) {
      setDrafts((draft) => without(draft, key));
      return;
    }
    submit(command(value), [[key, raw]]);
  };

  const choose = async (field: ItemReferenceField): Promise<void> => {
    if (pickAsset === undefined) { setFeedback("This host has no asset picker; type the reference instead."); return; }
    const label = REFERENCE_LABELS[field];
    const version = draftVersions.current.get(field) ?? 0;
    const generation = mutationGeneration.current;
    try {
      const outcome = await pickAsset({ kind: REFERENCE_KINDS[field], extensions: REFERENCE_EXTENSIONS[field], field: `Choose the item's ${label.toLowerCase()}` });
      if (!outcome.chosen || generation !== mutationGeneration.current) return;
      if ((draftVersions.current.get(field) ?? 0) !== version) {
        setFeedback("A newer reference edit was kept; the picker selection was not applied.");
        return;
      }
      editText(field, outcome.reference);
      applyTextValue(field, outcome.reference, (value) => referenceCommand(field, value));
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "The asset picker could not complete.");
    }
  };

  const createReference = async (field: ItemReferenceField): Promise<void> => {
    if (!canCreateReference(referenceCreation, REFERENCE_KINDS[field])) {
      setFeedback("This host cannot create that kind of file; choose an existing one or type the reference.");
      return;
    }
    const label = REFERENCE_LABELS[field];
    const version = draftVersions.current.get(field) ?? 0;
    const generation = mutationGeneration.current;
    try {
      const outcome = await referenceCreation!.create({ kind: REFERENCE_KINDS[field], extensions: REFERENCE_EXTENSIONS[field], field: `New item ${label.toLowerCase()}` });
      if (!outcome.created) {
        if (outcome.message !== undefined) setFeedback(outcome.message);
        return;
      }
      if (generation !== mutationGeneration.current) return;
      if ((draftVersions.current.get(field) ?? 0) !== version) {
        setFeedback("A newer reference edit was kept; the new file was not selected.");
        return;
      }
      editText(field, outcome.reference);
      applyTextValue(field, outcome.reference, (value) => referenceCommand(field, value));
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "The host could not create the file.");
    }
  };

  const openReference = async (field: ItemReferenceField): Promise<void> => {
    const reference = referenceValue(field).trim();
    if (reference === "") { setFeedback("This reference field is empty."); return; }
    if (open === undefined) { setFeedback("This host cannot open referenced files."); return; }
    const path = referencePath(layout, ITEM_REFERENCE_FOLDERS[field], reference);
    const message = await open(path);
    if (message !== null) setFeedback(message);
  };

  const referenceValue = (field: ItemReferenceField): string => {
    if (field === "battleAnimation") return snapshot.battleAnimations[0] ?? "";
    return item?.[field] ?? "";
  };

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

  const textInput = (label: string, key: string, value: string, command: (value: string) => SpriteCommand, extraDisabled = false, onFocus?: () => void): JSX.Element => (
    <label>{label}<input aria-label={label} value={text(key, value)} disabled={disabled || extraDisabled}
      onFocus={onFocus}
      onInput={(event) => editText(key, event.currentTarget.value)}
      onBlur={(event) => { if (drafts[key] !== undefined) applyTextValue(key, event.currentTarget.value, command); }} /></label>
  );

  const numericInput = (label: string, key: string, value: number, minimum: number, maximum: number,
    command: (value: number) => SpriteCommand, extraDisabled = false): JSX.Element => {
    const error = errors[key];
    const errorId = `${ids}-error-${key.replace(/[^a-zA-Z0-9]/g, "-")}`;
    return <Fragment key={key}><label>{label}<input aria-label={label} type="number" step="1" min={minimum} max={maximum}
      value={text(key, String(value))} disabled={disabled || extraDisabled}
      aria-invalid={error === undefined ? undefined : "true"} aria-describedby={error === undefined ? undefined : errorId}
      onInput={(event) => editText(key, event.currentTarget.value)}
      onBlur={(event) => commitInteger(event.currentTarget.value, minimum, maximum, value, command, key)} /></label>
      {error !== undefined && <p class="tkr-field-error" id={errorId} role="alert">{error}</p>}</Fragment>;
  };

  const referenceRow = (field: ItemReferenceField, disabledByCapability: boolean): JSX.Element => {
    const label = REFERENCE_LABELS[field];
    const commandSuffix = field[0]?.toUpperCase() ?? "";
    return <div class="tkr-item-reference">
      {textInput(label, field, referenceValue(field), (value) => referenceCommand(field, value), disabledByCapability, () => onReferenceFocus(field))}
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
    return <section class="tkr-item-authoring" aria-label="Item authoring"><p>This document has no item-only fields.</p></section>;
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
  const referenceNote = <p class="tkr-item-hint">Unlinked references can be typed or chosen. Opening a referenced program or animation depends on this host; a host that cannot open it says so.</p>;
  const inactiveNote = (label: string, on: boolean): ComponentChildren =>
    on ? null : <p class="tkr-item-inactive">The <strong>{label}</strong> capability is off. Turn it on in Overview to edit these fields; the values below are kept.</p>;

  return <section class="tkr-item-authoring" aria-label="Item authoring">
    <div {...panelProps(sections, "overview")} class="tkr-definition-panel tkr-item-panel tkr-item-overview">
      {/* The character editor's Overview shape (connected-editor mockup): identity, then values, then what it can do. */}
      <fieldset class="tkr-item-identity">
        <legend>Identity</legend>
        {textInput("Item name", "name", item.name, (value) => ({ type: "set-item-text", field: "name", value }))}
        {textInput("Description", "description", item.description, (value) => ({ type: "set-item-text", field: "description", value }))}
      </fieldset>
      <fieldset class="tkr-item-value">
        <legend>Price</legend>
        <div class="tkr-item-prices">
          {numericInput("Buy price", "buyPrice", item.buyPrice, range.minimum, range.maximum,
            (value) => ({ type: "set-item-price", field: "buyPrice", value }))}
          {numericInput("Sell price", "sellPrice", item.sellPrice, range.minimum, range.maximum,
            (value) => ({ type: "set-item-price", field: "sellPrice", value }))}
        </div>
        <label class="tkr-item-check"><input type="checkbox" aria-label="Key item" checked={item.keyItem === 1} disabled={disabled}
          onChange={(event) => submit({ type: "set-item-flag", field: "keyItem", value: event.currentTarget.checked ? 1 : 0 })} />Key item</label>
        <p class="tkr-item-hint">A flag menus and plugins can read; the engine attaches no rule to it.</p>
      </fieldset>
      <fieldset class="tkr-item-capabilities" disabled={disabled}>
        <legend>What this item can do</legend>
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
      {textInput("Accessory name", "accessoryName", item.accessoryName, (value) => ({ type: "set-item-text", field: "accessoryName", value }), equipDisabled)}
      <fieldset class="tkr-item-bonuses" disabled={disabled || equipDisabled}>
        <legend>Bonuses while equipped</legend>
        <div class="tkr-item-bonus-grid">{ITEM_EQUIP_BONUSES.map((label, index) => numericInput(label, `equipBonus-${index}`, item.equipBonus[index] ?? 0, range.minimum, range.maximum,
          (value) => ({ type: "set-item-bonus", index, value }), equipDisabled))}</div>
      </fieldset>
      <fieldset class="tkr-item-programs" disabled={disabled || equipDisabled}>
        <legend>Equip and remove</legend>
        {referenceRow("onEquipProgram", equipDisabled)}
        {referenceRow("onRemoveProgram", equipDisabled)}
      </fieldset>
      <fieldset class="tkr-item-animation" disabled={disabled || equipDisabled}>
        <legend>Battle animation</legend>
        <p class="tkr-item-hint">The same animation Appearance shows when the item is held.</p>
        {referenceRow("battleAnimation", equipDisabled)}
      </fieldset>
      <fieldset class="tkr-item-eligibility" disabled={disabled || equipDisabled}>
        <legend>Who may equip it</legend>
        <CommandButton command="item.setEligibilityListed" aria-pressed={item.usedBy === 1}>Only listed characters</CommandButton>
        <p class="tkr-item-hint">{item.usedBy === 0 ? "Every character may equip this item. The names below are kept for when you limit it." : "Only the named characters may equip this item."}</p>
        <div class="tkr-item-character-slots">
          {Array.from({ length: 50 }, (_, index) => index + 1).map((slot) => textInput(`Character slot ${slot}`, `character-${slot}`,
            item.allowedCharacters[slot] ?? "", (value) => ({ type: "set-item-character", index: slot, value }), equipDisabled))}
        </div>
        <p class="tkr-item-hint">An eligible character must also have the matching equipment slot. Eligibility constrains equipment only; it does not restrict menu use.</p>
      </fieldset>
      {referenceNote}
    </div>

    <div {...panelProps(sections, "board")} class="tkr-definition-panel tkr-item-panel tkr-item-board">
      {inactiveNote("Board-usable", !boardDisabled)}
      <p class="tkr-item-hint">While this item stands on a board, its board program runs continuously. Its activation program runs when the player talks to it or interacts with it — activation is an interaction, not automatic inventory pickup.</p>
      <fieldset class="tkr-item-programs" disabled={disabled || boardDisabled}>
        <legend>Programs on a board</legend>
        {referenceRow("multitaskProgram", boardDisabled)}
        {referenceRow("activationProgram", boardDisabled)}
      </fieldset>
      <p class="tkr-item-hint">A board placement adds its position and may override these two programs. Those overrides belong to the placement; editing this definition does not change them.</p>
      {referenceNote}
    </div>

    <div {...panelProps(sections, "uses")} class="tkr-definition-panel tkr-item-panel tkr-item-uses">
      <div class="tkr-item-use-columns">
      <fieldset class="tkr-item-use" disabled={disabled || menuDisabled}>
        <legend>Used from the menu</legend>
        {inactiveNote("Menu-usable", !menuDisabled)}
        <p class="tkr-item-hint">Positive values restore; negative values reduce. The effect applies to the character using the item. Character eligibility does not restrict menu use.</p>
        {numericInput("Menu HP change", "menuUseHp", item.menuUseHp, range.minimum, range.maximum,
          (value) => ({ type: "set-item-use", context: "menu", field: "hp", value }), menuDisabled)}
        {numericInput("Menu SMP change", "menuUseSmp", item.menuUseSmp, range.minimum, range.maximum,
          (value) => ({ type: "set-item-use", context: "menu", field: "smp", value }), menuDisabled)}
        {referenceRow("menuUseProgram", menuDisabled)}
      </fieldset>
      <fieldset class="tkr-item-use" disabled={disabled || battleDisabled}>
        <legend>Used in battle</legend>
        {inactiveNote("Battle-usable", !battleDisabled)}
        <p class="tkr-item-hint">Positive values restore; negative values reduce. The effect applies to the target the battle rules choose.</p>
        {numericInput("Battle HP change", "battleUseHp", item.battleUseHp, range.minimum, range.maximum,
          (value) => ({ type: "set-item-use", context: "battle", field: "hp", value }), battleDisabled)}
        {numericInput("Battle SMP change", "battleUseSmp", item.battleUseSmp, range.minimum, range.maximum,
          (value) => ({ type: "set-item-use", context: "battle", field: "smp", value }), battleDisabled)}
        {referenceRow("battleUseProgram", battleDisabled)}
      </fieldset>
      </div>
      {referenceNote}
    </div>

    <p class="tkr-definition-status" role="status">{feedback}{pendingCount > 0 ? ` (${pendingCount} pending)` : ""}</p>
  </section>;
}
