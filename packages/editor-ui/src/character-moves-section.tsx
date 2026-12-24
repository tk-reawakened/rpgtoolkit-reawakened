import {
  CHARACTER_MOVE_COMMANDS,
  CHARACTER_MOVE_FIRST_SLOT,
  CHARACTER_MOVE_INTEGER_MAX,
  CHARACTER_MOVE_INTEGER_MIN,
  CHARACTER_MOVE_LAST_SLOT,
  characterMoveAvailability,
  characterMoveFileName,
  configuredCharacterMoves,
  projectLayoutForDocumentPath,
  referencePath,
  type CharacterAuthoringFields,
  type SpriteCommand,
} from "@tk-reawakened/editor-model";
import type { FileSystemService } from "@tk-reawakened/platform-services";
import type { JSX } from "preact";
import { useContext, useEffect, useRef, useState } from "preact/hooks";
import { AssetRefreshContext } from "./asset-refresh.ts";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";
import { CharacterReferenceRow } from "./character-reference-row.tsx";
import type { SpriteForm } from "./sprite-form.tsx";

/**
 * The character's Moves section (story 29.4, #2965; docs/design/definition-authoring-workspace.md#character-moves-in-detail-story-294-2965).
 * A sparse list of configured slots beside the selected slot's fields; every slot keeps its stored number.
 */

const MOVE_FIELDS = [
  ["file", "Special-move file"],
  ["minExp", "Minimum experience"],
  ["minLevel", "Minimum level"],
  ["condVar", "Condition variable"],
  ["condValue", "Required variable value"],
] as const;

type MoveField = (typeof MOVE_FIELDS)[number][0];
type MoveFieldChange = Extract<SpriteCommand, { readonly type: "set-character-move-fields" }>["changes"][number];

export interface CharacterMovesSectionProps {
  readonly character: CharacterAuthoringFields;
  readonly form: SpriteForm;
  readonly disabled: boolean;
  /** Ask the host for a file and put it in this box and the document. */
  readonly chooseAsset: (key: string, request: { readonly kind: "specialMoves"; readonly extensions: readonly string[]; readonly field: string }) => Promise<void>;
  readonly pickerAvailable: boolean;
  /** The slot on screen, owned by the parent so a problem in another slot can be shown from anywhere in the editor. */
  readonly slot: number;
  readonly setSlot: (slot: number) => void;
  /** Counts requests to put the keyboard in the shown slot's invalid field. */
  readonly recovery: number;
  readonly fs: Pick<FileSystemService, "readProject">;
  readonly projectId: string;
  readonly documentPath: string;
  /** Open the selected slot's linked file in its editor, remembering the way back; resolves with a message when it could not. */
  readonly open?: (path: string) => Promise<string | null>;
  /** Whether this host can open a project path; absent means the registered document kind decides. */
  readonly canOpen?: (path: string) => boolean;
}

const SLOTS = Array.from(
  { length: CHARACTER_MOVE_LAST_SLOT - CHARACTER_MOVE_FIRST_SLOT + 1 },
  (_, index) => index + CHARACTER_MOVE_FIRST_SLOT,
);

export function CharacterMovesSection({ character, form, disabled, chooseAsset, pickerAvailable, slot, setSlot, recovery, fs, projectId, documentPath, open, canOpen }: CharacterMovesSectionProps) {
  const detail = useRef<HTMLDivElement>(null);
  // After layout: showing the section first puts the pane back at its top, and focusing then scrolls to the field.
  useEffect(() => {
    if (recovery > 0) detail.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [recovery]);
  const assetRevision = useContext(AssetRefreshContext);
  const rows = configuredCharacterMoves(character);
  const stored = character.specialMoves[slot];
  const current = stored ?? { file: "", minExp: 0, minLevel: 0, condVar: "", condValue: "" };
  const configured = stored !== undefined && stored.file !== "";
  const fieldKey = (field: MoveField): string => `move:${slot}:${field}`;
  const storedReference = current.file.trim();
  const referencePathInProject = storedReference === "" ? null : referencePath(projectLayoutForDocumentPath(documentPath), "specialMoves", storedReference);
  const [referenceStatus, setReferenceStatus] = useState("No move file");

  useEffect(() => {
    let active = true;
    if (referencePathInProject === null) {
      setReferenceStatus("No move file");
      return () => { active = false; };
    }
    setReferenceStatus("Checking project…");
    void fs.readProject(projectId, referencePathInProject).then((result) => {
      if (!active) return;
      if (result.ok) setReferenceStatus(`Found: ${referencePathInProject}`);
      else if (result.error.code === "not-found") setReferenceStatus(`Missing file: ${referencePathInProject}`);
      else setReferenceStatus(`Unreadable file: ${referencePathInProject} (${result.error.message})`);
    }).catch((error: unknown) => {
      if (active) setReferenceStatus(`Unreadable file: ${referencePathInProject}${error instanceof Error ? ` (${error.message})` : ""}`);
    });
    return () => { active = false; };
  }, [referencePathInProject, fs, projectId, assetRevision]);

  const removeMove = async (): Promise<void> => {
    if (!configured) return;
    form.fields.drop((key) => key.startsWith(`move:${slot}:`));
    await form.submit({ type: "set-character-move-fields", index: slot, changes: [{ field: "file", value: "" }] });
  };

  const chooseMoveFile = (): Promise<void> => chooseAsset(fieldKey("file"), { kind: "specialMoves", extensions: [".spc"], field: "the special-move file" });

  const canOpenMoveFile = open !== undefined
    && /\.spc$/i.test(storedReference)
    && referencePathInProject !== null
    && (canOpen?.(referencePathInProject) ?? true);
  const openMoveFile = async (): Promise<void> => {
    if (storedReference === "") { form.setFeedback("No move file"); return; }
    if (!/\.spc$/i.test(storedReference)) { form.setFeedback("Enter .spc file"); return; }
    if (open === undefined || referencePathInProject === null) { form.setFeedback("Opening unavailable"); return; }
    const problem = await open(referencePathInProject);
    if (problem !== null) form.setFeedback(problem);
  };

  const addMove = (): void => {
    const empty = SLOTS.find((candidate) => (character.specialMoves[candidate]?.file ?? "") === "");
    if (empty === undefined) {
      form.setFeedback("All slots used");
      return;
    }
    setSlot(empty);
  };

  const commands = useEditorCommands(CHARACTER_MOVE_COMMANDS, {
    slot,
    disabled,
    pickerAvailable,
    configured,
    moveFile: storedReference,
    canOpenMoveFile,
    chooseMoveFile,
    removeMove,
    openMoveFile,
  });

  const availability = characterMoveAvailability(current);
  const box = (field: MoveField, label: string): JSX.Element => {
    const name = `${label} of special-move slot ${slot}`;
    const change = (value: string | number): SpriteCommand => ({ type: "set-character-move-fields", index: slot, changes: [{ field, value } as MoveFieldChange] });
    return field === "minExp" || field === "minLevel"
      ? form.number(fieldKey(field), label, (now) => now.character!.specialMoves[slot]?.[field] ?? 0, { minimum: CHARACTER_MOVE_INTEGER_MIN, maximum: CHARACTER_MOVE_INTEGER_MAX }, change, disabled, { name })
      : form.text(fieldKey(field), label, (now) => now.character!.specialMoves[slot]?.[field] ?? "", change, disabled, field === "file" ? { name, class: "tkr-character-reference" } : { name });
  };

  return <CommandScope commands={commands} as="div" class="tkr-character-moves">
    <div class="tkr-character-move-list" role="group" aria-label="Configured special moves">
      <h3>Configured moves</h3>
      {rows.length === 0
        ? <p role="status">No configured moves</p>
        : <ul class="tkr-character-move-rows">
          {rows.map((row) => <li key={row.slot}>
            <button type="button" data-editor-commands="exclude" aria-pressed={row.slot === slot}
              aria-label={`Select special-move slot ${row.slot}`} onClick={() => setSlot(row.slot)}>
              <span class="tkr-character-move-row-title">Slot {row.slot}: {characterMoveFileName(row.move.file)}</span>
              <span class="tkr-character-move-row-summary">{row.availability.availableFromStart ? "Available from start" : "Any condition unlocks"}</span>
            </button>
            <details>
              <summary aria-label={`Unlock conditions, slot ${row.slot}`}>Unlock conditions</summary>
              <p>{row.availability.summary}</p>
            </details>
          </li>)}
        </ul>}
      <button type="button" data-editor-commands="exclude" aria-label="Add a special move" onClick={addMove}>Add a move…</button>
    </div>

    <div ref={detail} class="tkr-character-move-detail">
      <label>Special-move slot (1–200)
        <select aria-label="Special-move slot" value={String(slot)} disabled={disabled} onChange={(event) => setSlot(Number(event.currentTarget.value))}>
          {SLOTS.map((number) => <option value={String(number)} key={number}>{number}</option>)}
        </select>
      </label>
      <details>
        <summary>Slot details</summary>
        <ul class="tkr-character-section-help"><li>Slot number stays</li><li>Empty slot adds</li><li>Used slot replaces</li><li>Other fields stay</li></ul>
      </details>
      <p role="status" aria-label="Special-move unlock summary">{availability.summary}</p>
      {MOVE_FIELDS.map(([field, label]) => {
        if (field !== "file") return <div class="tkr-character-move-field" key={field}>{box(field, label)}</div>;
        return <CharacterReferenceRow key={field} input={box(field, label)}
          actionsLabel="Move file actions" actions={<>
            <CommandButton command="character.chooseMoveFile" aria-label="Choose special-move file…">Choose special-move file…</CommandButton>
            <CommandButton command="character.openMoveFile" aria-label="Open special-move file">Open special-move file</CommandButton>
          </>}>
            <p role="status" aria-label="Special-move reference status">{referenceStatus}</p>
            {/* Open follows the document's file, so say which one that is while a different file is typed above it. */}
            {storedReference !== "" && form.fields.text(fieldKey("file"), current.file).trim() !== storedReference
              && <p class="tkr-character-move-applied">Opens the current file: <code>{storedReference}</code></p>}
            {!pickerAvailable && <p>Type a reference</p>}
          </CharacterReferenceRow>;
      })}
      <div role="group" aria-label="Special-move slot actions">
        <CommandButton command="character.removeMove" aria-label={`Remove special-move slot ${slot}`}>Remove special-move slot {slot}</CommandButton>
      </div>
    </div>
  </CommandScope>;
}
