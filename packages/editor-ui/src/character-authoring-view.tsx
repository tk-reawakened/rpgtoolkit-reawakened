import {
  classifyImageReference,
  projectLayoutForDocumentPath,
  reservedFolder,
  createEditTracker,
  spritePicturePreview,
  referencePath,
  spriteTileBitmapPreviewFromAssets,
  spriteTileFrameFromReference,
  type AssetKind,
  type CharacterAuthoringFields,
  type CharacterSection,
  type PendingEdits,
  type PickOutcome,
  type SpriteCommand,
  type SpritePreviewFrame,
} from "@tk-reawakened/editor-model";
import type { Capabilities, DocumentEdited, FileSystemService } from "@tk-reawakened/platform-services";
import { Fragment, type ComponentChildren, type JSX } from "preact";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { AssetRefreshContext } from "./asset-refresh.ts";
import { CharacterProgressionPreview } from "./character-progression-preview.tsx";
import type { SpriteViewDocument } from "./sprite-view.tsx";
import { useDocumentSnapshot } from "./use-document.ts";

const VARIABLES = [
  ["Experience", 0], ["Defence (DP)", 1], ["Fighting power (FP)", 2], ["Health (HP)", 3],
  ["Maximum health (max HP)", 4], ["Character name", 5], ["Special-move power (SMP)", 6],
  ["Maximum special-move power (max SMP)", 7], ["Level", 8],
] as const;
const STATS = [
  ["experience", "Experience"], ["hp", "Health (HP)"], ["maxHp", "Maximum health (max HP)"],
  ["dp", "Defence (DP)"], ["fp", "Fighting power (FP)"], ["smp", "Special-move power (SMP)"],
  ["maxSmp", "Maximum special-move power (max SMP)"], ["level", "Level"],
] as const;
const MOVE_FIELDS = [
  ["file", "Special-move file"], ["minExp", "Minimum experience"], ["minLevel", "Minimum level"],
  ["condVar", "Condition variable"], ["condValue", "Required variable value"],
] as const;
const INCREASES = [[0, "HP"], [1, "DP"], [2, "FP"], [3, "SMP"]] as const;
const ACCESSORY_SLOTS = Array.from({ length: 10 }, (_, index) => `Accessory ${index + 1}`);
const BODY_SLOTS = ["Head", "Neck", "Left hand", "Right hand", "Body", "Legs"] as const;
/**
 * This character editor has no linked-file navigation for level-up programs or special moves (#2609). Keep reference
 * editing available, but do not promise that another editor or host can open those linked files.
 */
const LINKED_AUTHORING_NOTICE = "This character editor cannot open linked level-up programs (.prg) or special-move files (.spc). You can choose or type their references here; whether you can open or edit those files depends on the other editor or host.";
const INT32_MIN = -2_147_483_648;
const INT32_MAX = 2_147_483_647;
const INT16_MIN = -32_768;
const INT16_MAX = 32_767;
const INT8_MIN = -128;
const INT8_MAX = 127;
let viewsMade = 0;
/** The four starting-stat pairs of the Overview (docs/design/definition-authoring-workspace.md, 29.2); current value first. */
const STAT_GROUPS = [
  ["Level and experience", ["level", "experience"]],
  ["Health", ["hp", "maxHp"]],
  ["Special-move power", ["smp", "maxSmp"]],
  ["Combat", ["dp", "fp"]],
] as const;

export interface CharacterAuthoringViewProps {
  readonly doc: SpriteViewDocument;
  readonly fs: Pick<FileSystemService, "readProject">;
  readonly capabilities: Capabilities;
  readonly onEdited: (event: DocumentEdited) => void;
  readonly pickAsset?: (request: { readonly kind: AssetKind; readonly extensions: readonly string[]; readonly field: string }) => Promise<PickOutcome>;
  /** Track submitted edit acknowledgements so host save, close and revert can settle this view's work (#2613). */
  readonly pendingEdits?: PendingEdits;
  /** Set by the character workspace: show only the active section's groups, as tab panels. Absent: show every group. */
  readonly sections?: CharacterPanels;
}

/** How the workspace's section tabs name the panels this view renders. */
export interface CharacterPanels {
  readonly active: CharacterSection;
  readonly panelId: (section: CharacterSection) => string;
  readonly tabId: (section: CharacterSection) => string;
}

type TextField = "name" | "profilePicture" | "specialMoveCategory" | "levelUpProgram";
type Command = SpriteCommand;
type Move = CharacterAuthoringFields["specialMoves"][number];
type MoveField = (typeof MOVE_FIELDS)[number][0];
type CommandInput = Command;
type MoveFieldChange = Extract<Command, { readonly type: "set-character-move-fields" }>["changes"][number];
type Cleanup = readonly (readonly [string, string])[];
type Drafts = Readonly<Record<string, string>>;
type AssetPickRequest = { readonly kind: AssetKind; readonly extensions: readonly string[]; readonly field: string };
type PendingDraft = { readonly generation: number; readonly count: number };


const PROFILE_EMPTY = "No profile picture yet. Choose a bitmap or tile, or type a project reference.";

function paintFrame(canvas: HTMLCanvasElement | null, frame: SpritePreviewFrame | null): void {
  if (canvas === null || frame === null) return;
  canvas.width = frame.width;
  canvas.height = frame.height;
  const context = canvas.getContext("2d");
  if (context !== null) context.putImageData(new ImageData(new Uint8ClampedArray(frame.rgba), frame.width, frame.height), 0, 0);
}

export function ProfilePicturePreview({
  reference, fs, projectId, documentPath, compact = false,
}: {
  readonly reference: string;
  readonly fs: Pick<FileSystemService, "readProject">;
  readonly projectId: string;
  readonly documentPath: string;
  /** A small thumbnail with no status text, for the workspace header; shows nothing until a picture loads. */
  readonly compact?: boolean;
}) {
  const assetRevision = useContext(AssetRefreshContext);
  const [frame, setFrame] = useState<SpritePreviewFrame | null>(null);
  const [message, setMessage] = useState(PROFILE_EMPTY);
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let active = true;
    setFrame(null);
    if (reference.trim() === "") {
      setMessage(PROFILE_EMPTY);
      return () => { active = false; };
    }
    setMessage("Loading the preview…");
    const value = reference.trim();
    const kind = classifyImageReference(value);
    const layout = projectLayoutForDocumentPath(documentPath);
    // The first project path that could not be read, so a missing file is reported as missing, not as unpreviewable.
    let missing: string | null = null;
    const load = async (path: string): Promise<Uint8Array | null> => {
      const rooted = path.startsWith("Tiles/") ? `${reservedFolder(layout, "tiles")}/${path.slice(6)}` : path;
      const result = await fs.readProject(projectId, rooted);
      if (!result.ok) missing ??= rooted;
      return result.ok ? result.value : null;
    };
    // Every non-empty reference that is not a tile is a picture path (docs/spec/formats/character.md field 14).
    const readFrame = async (): Promise<SpritePreviewFrame | null> => {
      if (kind.kind === "picture") {
        const path = referencePath(layout, "bitmaps", kind.path);
        const bytes = await load(path);
        return bytes === null ? null : spritePicturePreview(bytes, path);
      }
      if (kind.kind === "tile" || kind.kind === "singleTile" || value.toLowerCase().endsWith(".tan")) {
        return spriteTileFrameFromReference(value, load);
      }
      if (kind.kind === "tileBitmap") {
        const path = referencePath(layout, "bitmaps", kind.path);
        const bytes = await load(path);
        return bytes === null ? null : spriteTileBitmapPreviewFromAssets(bytes, path, load);
      }
      return null;
    };
    void readFrame().then((preview) => {
      if (!active) return;
      setFrame(preview);
      setMessage(preview !== null ? `${preview.width} × ${preview.height} profile picture preview.`
        : missing !== null ? `Not found in the project: ${missing}.`
          : "Preview unavailable: the file could not be shown as a picture.");
    }).catch((error: unknown) => {
      if (active) setMessage(`Preview unavailable: ${error instanceof Error ? error.message : "project file could not be read"}`);
    });
    return () => { active = false; };
  }, [reference, fs, projectId, documentPath, assetRevision]);
  useEffect(() => paintFrame(canvas.current, frame), [frame]);
  if (compact) return frame === null ? null : <canvas ref={canvas} class="tkr-definition-portrait" role="img" aria-label="Profile picture" />;
  return <div class="tkr-character-picture-preview">
    {frame === null ? <p role="status">{message}</p> : <canvas ref={canvas} role="img" aria-label={`Profile picture: ${message}`} />}
    {frame !== null && <p role="status">{message}</p>}
  </div>;
}

function integerValue(raw: string, minimum: number, maximum: number): number | null {
  if (raw.trim() === "") return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) && value >= minimum && value <= maximum ? value : null;
}

/** T-50/T-51/T-53/T-54 fields from `docs/spec/formats/character.md#layout`; shared graphics stay in SpriteView. */
export function CharacterAuthoringView({ doc, fs, capabilities: _capabilities, onEdited, pickAsset, pendingEdits, sections }: CharacterAuthoringViewProps) {
  const snapshot = useDocumentSnapshot(doc);
  const character = snapshot.character;
  const [drafts, setDrafts] = useState<Drafts>({});
  const [feedback, setFeedback] = useState("");
  // Field-level number errors, keyed like drafts. An invalid value is never submitted; its text stays for correction.
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  // `useId` would repeat across separately rendered views (see settings-view.tsx), so take a prefix once.
  const [ids] = useState(() => {
    viewsMade += 1;
    return `tkr-character-${viewsMade}`;
  });
  const [pendingCount, setPendingCount] = useState(0);
  // Hand each accepted command directly to the shared document; no later edit waits in this page for an earlier acknowledgement.
  const submitted = useRef(createEditTracker());
  const draftVersions = useRef(new Map<string, number>());
  const mutationGeneration = useRef(0);
  const observedSnapshot = useRef(snapshot);
  const pendingDraftKeys = useRef(new Map<string, PendingDraft>());
  const disabled = snapshot.readOnly !== null || snapshot.conflict !== null || snapshot.saving;
  const projectId = doc.identity.projectId;
  const isDraftPending = (key: string): boolean => {
    const pending = pendingDraftKeys.current.get(key);
    return pending?.generation === mutationGeneration.current && pending.count > 0;
  };
  const hasPendingPrefix = (prefix: string): boolean => [...pendingDraftKeys.current].some(([key, pending]) =>
    key.startsWith(prefix) && pending.generation === mutationGeneration.current && pending.count > 0);

  useLayoutEffect(() => pendingEdits?.register(submitted.current), [pendingEdits]);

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
        setFeedback("Character fields were reloaded from disk.");
      }
    });
  }, [doc]);

  const submit = (command: CommandInput, clear: Cleanup = []): void => {
    const generation = mutationGeneration.current;
    const finishSubmission = submitted.current.begin();
    for (const [key] of clear) {
      const pending = pendingDraftKeys.current.get(key);
      pendingDraftKeys.current.set(key, {
        generation,
        count: pending?.generation === generation ? pending.count + 1 : 1,
      });
    }
    setPendingCount((count) => count + 1);
    const apply = async (): Promise<void> => {
      try {
        if (generation !== mutationGeneration.current) return;
        if (doc.getSnapshot().conflict !== null) {
          setFeedback("Resolve the external-change conflict before applying character edits.");
          return;
        }
        // Submit at acceptance so the shared document owns this command if this view closes before its result arrives.
        const result = await doc.apply(command);
        if (generation !== mutationGeneration.current) return;
        if (!result.ok) {
          setFeedback(result.rejection.message);
          return;
        }
        setFeedback("Character change recorded. Save the document to keep it.");
        onEdited({ document: doc.identity.key, editId: result.editId, label: "Edit character" });
        if (clear.length > 0) {
          setDrafts((current) => {
            const next = { ...current };
            for (const [key, submitted] of clear) if (next[key] === submitted) delete next[key];
            return next;
          });
        }
      } catch (error) {
        if (generation === mutationGeneration.current) setFeedback(error instanceof Error ? error.message : "The character change could not be applied.");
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
    };
    void apply();
  };

  if (character === null) return <section class="tkr-character-authoring" aria-label="Character authoring"><p>This document has no character-only fields.</p></section>;

  const text = (key: string, value: string): string => drafts[key] ?? value;
  const editText = (key: string, value: string): void => {
    draftVersions.current.set(key, (draftVersions.current.get(key) ?? 0) + 1);
    setDrafts((current) => ({ ...current, [key]: value }));
  };
  const clearDrafts = (keys: readonly string[]): void => setDrafts((current) => keys.reduce(without, current));
  const requestAsset = async (key: string, request: AssetPickRequest): Promise<string | null> => {
    if (pickAsset === undefined) return null;
    const version = draftVersions.current.get(key) ?? 0;
    const generation = mutationGeneration.current;
    try {
      const outcome = await pickAsset(request);
      if (!outcome.chosen) return null;
      if (generation !== mutationGeneration.current) return null;
      if ((draftVersions.current.get(key) ?? 0) !== version) {
        setFeedback("A newer reference edit was kept; the picker selection was not applied.");
        return null;
      }
      editText(key, outcome.reference);
      return outcome.reference;
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "The asset picker could not complete.");
      return null;
    }
  };
  const applyTextValue = (field: TextField, key: string, value: string): void => {
    if (value.includes("\0")) { setFeedback("This text field cannot contain NUL."); return; }
    if (value === character[field] && !isDraftPending(key)) { setDrafts((current) => without(current, key)); return; }
    submit({ type: "set-character-text", field, value }, [[key, value]]);
  };
  const commitText = (field: TextField, key: string, value: string): void => {
    if (drafts[key] !== value) return;
    applyTextValue(field, key, value);
  };
  const pickProfileReference = async (kind: "bitmaps" | "tiles"): Promise<void> => {
    const reference = await requestAsset("profilePicture", {
      kind, extensions: kind === "bitmaps" ? [".bmp", ".png", ".jpg", ".gif", ".tbm"] : [".tan", ".gph"],
      field: kind === "bitmaps" ? "the character's profile picture" : "the character's profile tile",
    });
    if (reference !== null) applyTextValue("profilePicture", "profilePicture", reference);
  };
  const pickLevelUpProgram = async (): Promise<void> => {
    const reference = await requestAsset("levelUpProgram", {
      kind: "programs", extensions: [".prg"], field: "the level-up program",
    });
    if (reference !== null) applyTextValue("levelUpProgram", "levelUpProgram", reference);
  };
  const rangeMessage = (minimum: number, maximum: number): string => `Enter a whole number from ${minimum} to ${maximum}.`;
  const setError = (key: string, message: string | null): void => setErrors((current) => {
    if (message === null) return key in current ? without(current, key) : current;
    return current[key] === message ? current : { ...current, [key]: message };
  });
  const commitInteger = (raw: string, minimum: number, maximum: number, current: number, command: (value: number) => Command, key: string): void => {
    const value = integerValue(raw, minimum, maximum);
    if (value === null) {
      setError(key, rangeMessage(minimum, maximum));
      setFeedback(rangeMessage(minimum, maximum));
      return;
    }
    setError(key, null);
    if (value === current && !isDraftPending(key)) {
      setDrafts((draft) => without(draft, key));
      return;
    }
    submit(command(value), [[key, raw]]);
  };
  const commitDiscrete = (key: string, value: number, command: Command): void => {
    const encoded = String(value);
    editText(key, encoded);
    submit(command, [[key, encoded]]);
  };
  const textInput = (label: string, key: string, value: string, field: TextField): JSX.Element => (
    <label>{label}<input aria-label={label} value={text(key, value)} disabled={disabled} onInput={(event) => editText(key, event.currentTarget.value)} onBlur={(event) => commitText(field, key, event.currentTarget.value)} /></label>
  );
  const numericInput = (label: string, key: string, value: number, minimum: number, maximum: number, command: (value: number) => Command): JSX.Element => {
    const error = errors[key];
    const errorId = `${ids}-error-${key.replace(/[^a-zA-Z0-9]/g, "-")}`;
    return <Fragment key={key}><label>{label}<input aria-label={label} type="number" step="1" min={minimum} max={maximum} value={text(key, String(value))} disabled={disabled}
      aria-invalid={error === undefined ? undefined : "true"} aria-describedby={error === undefined ? undefined : errorId}
      onInput={(event) => {
        const raw = event.currentTarget.value;
        editText(key, raw);
        if (error !== undefined && integerValue(raw, minimum, maximum) !== null) setError(key, null);
      }}
      onBlur={(event) => commitInteger(event.currentTarget.value, minimum, maximum, value, command, key)} /></label>
      {error !== undefined && <p id={errorId} class="tkr-field-error">{error}</p>}
    </Fragment>;
  };

  // In the workspace each group is a tab panel that stays mounted while hidden, so drafts and the selected move slot
  // survive a section change (docs/design/definition-authoring-workspace.md). Standalone, every group shows at once.
  const panel = (name: CharacterSection, children: ComponentChildren): ComponentChildren => sections === undefined
    ? children
    : <div class="tkr-definition-panel" role="tabpanel" id={sections.panelId(name)} aria-labelledby={sections.tabId(name)} hidden={sections.active !== name}>{children}</div>;

  return <section class={sections === undefined ? "tkr-character-authoring" : "tkr-character-authoring tkr-character-authoring-sectioned"} aria-label="Character authoring">
    {sections === undefined && <h2>Character</h2>}
    {panel("overview", <>
    <fieldset disabled={disabled}>
      <legend>Identity</legend>
      {textInput("Character name", "name", character.name, "name")}
      <p class="tkr-character-section-help">Shown in menus and battle. Changing it never changes the script variables in Advanced.</p>
    </fieldset>

    <fieldset class="tkr-character-stats" disabled={disabled}>
      <legend>Starting stats</legend>
      <p class="tkr-character-section-help">The values this character starts the game with.</p>
      {STAT_GROUPS.map(([group, fields]) => <div key={group} role="group" aria-label={group} class="tkr-character-stat-pair">
        <span class="tkr-character-stat-pair-label" aria-hidden="true">{group}</span>
        {fields.map((field) => {
          const label = STATS.find(([name]) => name === field)![1];
          const minimum = field === "experience" || field === "level" || field === "maxHp" || field === "maxSmp" ? 0 : INT32_MIN;
          return numericInput(label, `stat:${field}`, character.stats[field], minimum, INT32_MAX, (value) => ({ type: "set-character-stat", field, value }));
        })}
      </div>)}
    </fieldset>

    <fieldset disabled={disabled}>
      <legend>Profile picture</legend>
      {textInput("Profile picture reference", "profilePicture", character.profilePicture, "profilePicture")}
      <div role="group" aria-label="Profile picture asset pickers">
        <button type="button" aria-label="Choose profile bitmap…" disabled={disabled || pickAsset === undefined} onClick={() => { void pickProfileReference("bitmaps"); }}>Choose profile bitmap…</button>
        <button type="button" aria-label="Choose profile tile…" disabled={disabled || pickAsset === undefined} onClick={() => { void pickProfileReference("tiles"); }}>Choose profile tile…</button>
      </div>
      {pickAsset === undefined && <p>Asset picker unavailable here; enter a project reference above.</p>}
      <ProfilePicturePreview reference={text("profilePicture", character.profilePicture)} fs={fs} projectId={projectId} documentPath={doc.identity.path} />
    </fieldset>
    </>)}

    {panel("advanced", <fieldset disabled={disabled}>
      <legend>Script variable bindings</legend>
      <p class="tkr-character-section-help">The script variables that hold this character's values while the game runs. Renaming the character does not change them.</p>
      {VARIABLES.map(([label, index]) => {
        const key = `variable:${index}`;
        const value = character.variableNames[index] ?? "";
        return <label key={index}>{`${label} variable`}<input aria-label={`${label} variable`} value={text(key, value)} onInput={(event) => editText(key, event.currentTarget.value)} onBlur={(event) => {
          const next = event.currentTarget.value;
          if (drafts[key] !== next) return;
          if (next === value && !isDraftPending(key)) { setDrafts((current) => without(current, key)); return; }
          if (next.includes("\0")) { setFeedback("Script variable names cannot contain NUL."); return; }
          submit({ type: "set-character-variable", index, value: next }, [[key, next]]);
        }} /></label>;
      })}
    </fieldset>)}

    {panel("moves", <fieldset disabled={disabled}>
      <legend>Special moves</legend>
      {textInput("Special-move category", "specialMoveCategory", character.specialMoveCategory, "specialMoveCategory")}
      <label>Character has special moves
        <select aria-label="Character has special moves" value={text("movesEnabled", String(character.hasSpecialMoves))} onChange={(event) => {
          const value = Number(event.currentTarget.value);
          const current = Number(text("movesEnabled", String(character.hasSpecialMoves)));
          if (value !== current) commitDiscrete("movesEnabled", value, { type: "set-character-moves-enabled", value });
        }}>
          <option value="0">Yes</option><option value="1">No</option>
        </select>
      </label>
      <MoveEditor character={character} disabled={disabled} drafts={drafts} editText={editText} clearDrafts={clearDrafts} hasPendingPrefix={hasPendingPrefix} requestAsset={requestAsset} pickerAvailable={pickAsset !== undefined} submit={submit} feedback={setFeedback} />
    </fieldset>)}

    {panel("equipment", <fieldset disabled={disabled}>
      <legend>Equipment slots</legend>
      {ACCESSORY_SLOTS.map((label, slot) => {
        const index = slot + 1;
        const key = `accessory:${index}`;
        const value = character.accessorySlots[index] ?? "";
        return <label key={index}>{`${label} slot name`}<input aria-label={`${label} slot name`} value={text(key, value)} onInput={(event) => editText(key, event.currentTarget.value)} onBlur={(event) => {
          const next = event.currentTarget.value;
          if (drafts[key] !== next) return;
          if (next === value && !isDraftPending(key)) { setDrafts((current) => without(current, key)); return; }
          if (next.includes("\0")) { setFeedback("Accessory slot names cannot contain NUL."); return; }
          submit({ type: "set-character-accessory", index, value: next }, [[key, next]]);
        }} /></label>;
      })}
      {BODY_SLOTS.map((label, slot) => {
        const index = slot + 1;
        const value = character.bodySlots[index] ?? 0;
        return <label key={index}><input type="checkbox" aria-label={`${label} body slot used`} checked={Number(text(`body:${index}`, String(value))) !== 0} onChange={(event) => {
          const next = event.currentTarget.checked ? 1 : 0;
          const current = Number(text(`body:${index}`, String(value)));
          if (next !== current) commitDiscrete(`body:${index}`, next, { type: "set-character-body-slot", index, value: next });
        }} />{`${label} body slot used`}</label>;
      })}
    </fieldset>)}

    {panel("progression", <fieldset disabled={disabled}>
      <legend>Level progression</legend>
      {numericInput("Experience for first level-up", "growth:firstLevelExp", character.firstLevelExp, 0, snapshot.minor === 3 ? INT8_MAX : INT32_MAX, (value) => ({ type: "set-character-growth", field: "firstLevelExp", value }))}
      {numericInput("Experience increase per level", "growth:experienceIncrease", character.experienceIncrease, 0, INT16_MAX, (value) => ({ type: "set-character-growth", field: "experienceIncrease", value }))}
      {numericInput("Maximum level (0 disables progression)", "growth:maxLevel", character.maxLevel, 0, INT32_MAX, (value) => ({ type: "set-character-growth", field: "maxLevel", value }))}
      {INCREASES.map(([index, label]) => numericInput(`${label} increase per level`, `increase:${index}`, character.levelIncreases[index] ?? 0, 0, INT16_MAX, (value) => ({ type: "set-character-increase", index, value })))}
      {textInput("Level-up program", "levelUpProgram", character.levelUpProgram, "levelUpProgram")}
      <button type="button" aria-label="Choose level-up program" disabled={disabled || pickAsset === undefined} onClick={() => { void pickLevelUpProgram(); }}>Choose level-up program…</button>
      {pickAsset === undefined && <p>Asset picker unavailable here; enter the project program reference above.</p>}
      <label>Level-up type
        <select aria-label="Level-up type" value={text("growth:levelUpType", String(character.levelUpType))} onChange={(event) => {
          const value = Number(event.currentTarget.value);
          const current = Number(text("growth:levelUpType", String(character.levelUpType)));
          if (value !== current) commitDiscrete("growth:levelUpType", value, { type: "set-character-growth", field: "levelUpType", value });
        }}>
          <option value="0">Percent increase</option><option value="1">Fixed-point increase</option>
        </select>
      </label>
      <p class="tkr-character-section-help">The first level-up needs the starting experience shown above. Each later threshold adds this increase: a percentage of the previous requirement in percentage mode, or that many points in fixed-point mode. Stat increases use the same mode and are added to the maximum values.</p>
      <CharacterProgressionPreview character={character} />
    </fieldset>)}

    <p aria-label="Linked authoring availability">{LINKED_AUTHORING_NOTICE}</p>
    <p role="status" aria-live="polite" aria-label="Character edit status">{feedback || (pendingCount > 0 ? "Applying character changes…" : "")}</p>
  </section>;
}

function MoveEditor({
  character, disabled, drafts, editText, clearDrafts, hasPendingPrefix, requestAsset, pickerAvailable, submit, feedback,
}: {
  readonly character: CharacterAuthoringFields;
  readonly disabled: boolean;
  readonly drafts: Drafts;
  readonly editText: (key: string, value: string) => void;
  readonly clearDrafts: (keys: readonly string[]) => void;
  readonly hasPendingPrefix: (prefix: string) => boolean;
  readonly requestAsset: (key: string, request: AssetPickRequest) => Promise<string | null>;
  readonly pickerAvailable: boolean;
  readonly submit: (command: CommandInput, clear?: Cleanup) => void;
  readonly feedback: (message: string) => void;
}) {
  const [slot, setSlot] = useState(1);
  const current = character.specialMoves[slot] ?? EMPTY_MOVE;
  const slotKey = (field: MoveField): string => `move:${slot}:${field}`;
  const save = (): void => {
    const clear: Array<readonly [string, string]> = [];
    const changes: MoveFieldChange[] = [];
    for (const [field] of MOVE_FIELDS) {
      const key = slotKey(field);
      const raw = drafts[key];
      if (raw === undefined) continue;
      clear.push([key, raw]);
      if (field === "file" || field === "condVar" || field === "condValue") {
        if (raw.includes("\0")) {
          feedback("Special-move text fields cannot contain NUL.");
          return;
        }
        changes.push({ field, value: raw });
      } else {
        const value = integerValue(raw, INT32_MIN, INT32_MAX);
        if (value === null) {
          feedback(`Special-move experience and level must be whole numbers from ${INT32_MIN} to ${INT32_MAX}.`);
          return;
        }
        changes.push({ field, value });
      }
    }
    if (clear.length === 0) return;
    if (changes.every((change) => current[change.field] === change.value) && !hasPendingPrefix(`move:${slot}:`)) {
      clearDrafts(clear.map(([key]) => key));
      return;
    }
    submit({ type: "set-character-move-fields", index: slot, changes }, clear);
  };
  return <div class="tkr-character-move-editor">
    <label>Special-move slot (1–200)
      <select aria-label="Special-move slot" value={String(slot)} disabled={disabled} onChange={(event) => setSlot(Number(event.currentTarget.value))}>
        {Array.from({ length: 200 }, (_, index) => index + 1).map((number) => <option value={String(number)} key={number}>{number}</option>)}
      </select>
    </label>
    {MOVE_FIELDS.map(([field, label]) => {
      const key = slotKey(field);
      const value = String(current[field]);
      const input = field === "minExp" || field === "minLevel"
        ? <input aria-label={label} type="number" step="1" value={drafts[key] ?? value} disabled={disabled} onInput={(event) => editText(key, event.currentTarget.value)} />
        : <input aria-label={label} type="text" value={drafts[key] ?? value} disabled={disabled} onInput={(event) => editText(key, event.currentTarget.value)} />;
      return <label key={field}>{label}{input}</label>;
    })}
    <div role="group" aria-label="Special-move reference actions">
      <button type="button" aria-label="Choose special-move file…" disabled={disabled || !pickerAvailable} onClick={() => { void requestAsset(slotKey("file"), { kind: "specialMoves", extensions: [".spc"], field: "the special-move file" }); }}>Choose special-move file…</button>
      {!pickerAvailable && <p>Asset picker unavailable here; enter the special-move reference above.</p>}
    </div>
    <button type="button" aria-label={`Apply special-move slot ${slot}`} disabled={disabled} onClick={save}>Apply special-move slot {slot}</button>
  </div>;
}

const EMPTY_MOVE: Move = { file: "", minExp: 0, minLevel: 0, condVar: "", condValue: "" };

function without(drafts: Drafts, key: string): Drafts {
  if (!(key in drafts)) return drafts;
  const next = { ...drafts };
  delete next[key];
  return next;
}
