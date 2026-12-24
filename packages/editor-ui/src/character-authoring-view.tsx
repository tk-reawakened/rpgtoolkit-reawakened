import {
  CHARACTER_AUTHORING_COMMANDS,
  CHARACTER_MOVE_FIRST_SLOT,
  classifyImageReference,
  projectLayoutForDocumentPath,
  reservedFolder,
  spritePicturePreview,
  referencePath,
  spriteTileBitmapPreviewFromAssets,
  spriteTileFrameFromReference,
  type AssetKind,
  type CharacterSection,
  type PendingEdits,
  type PickOutcome,
  type SpriteCommand,
  type SpritePreviewFrame,
} from "@tk-reawakened/editor-model";
import type { Capabilities, DocumentEdited, FileSystemService } from "@tk-reawakened/platform-services";
import type { ComponentChildren, JSX } from "preact";
import { useContext, useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { AssetRefreshContext } from "./asset-refresh.ts";
import { CharacterEquipmentSection } from "./character-equipment-section.tsx";
import { useSpriteForm, type SpriteForm } from "./sprite-form.tsx";
import { CharacterMovesSection } from "./character-moves-section.tsx";
import { CharacterReferenceRow } from "./character-reference-row.tsx";
import { CharacterProgressionPreview } from "./character-progression-preview.tsx";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";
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
const INCREASES = [[0, "HP"], [1, "DP"], [2, "FP"], [3, "SMP"]] as const;
const INT32_MIN = -2_147_483_648;
const INT32_MAX = 2_147_483_647;
const INT16_MIN = -32_768;
const INT16_MAX = 32_767;
const INT8_MIN = -128;
const INT8_MAX = 127;
/** The Overview's starting-stat tables (connected-editor mockup): values with a maximum, then single starting values. */
const STAT_TABLES: readonly { readonly title: string; readonly paired: boolean; readonly rows: readonly (readonly [string, string, readonly (typeof STATS)[number][0][]])[] }[] = [
  { title: "Vitality", paired: true, rows: [["Health", "HP", ["hp", "maxHp"]], ["Special-move power", "SMP", ["smp", "maxSmp"]]] },
  { title: "Combat & level", paired: false, rows: [["Fighting power", "FP", ["fp"]], ["Defence", "DP", ["dp"]], ["Level", "", ["level"]], ["Experience", "XP", ["experience"]]] },
];

export interface CharacterAuthoringViewProps {
  readonly doc: SpriteViewDocument;
  readonly fs: Pick<FileSystemService, "readProject">;
  readonly capabilities: Capabilities;
  readonly onEdited: (event: DocumentEdited) => void;
  readonly pickAsset?: (request: { readonly kind: AssetKind; readonly extensions: readonly string[]; readonly field: string }) => Promise<PickOutcome>;
  /** Open a linked project file in its editor, remembering the way back; resolves with a message when it could not. */
  readonly open?: (path: string) => Promise<string | null>;
  /** Whether this host can open a project path; absent means the registered document kind decides. */
  readonly canOpen?: (path: string) => boolean;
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
  readonly show: (section: CharacterSection) => void;
}

type TextField = "name" | "profilePicture" | "specialMoveCategory" | "levelUpProgram";
type Character = NonNullable<ReturnType<SpriteViewDocument["getSnapshot"]>["character"]>;
type AssetPickRequest = { readonly kind: AssetKind; readonly extensions: readonly string[]; readonly field: string };


const PROFILE_EMPTY = "No profile picture";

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

/** T-50/T-51/T-53/T-54 fields from `docs/spec/formats/character.md#layout`; shared graphics stay in SpriteView. */
export function CharacterAuthoringView({ doc, fs, capabilities: _capabilities, onEdited, pickAsset, open, canOpen, pendingEdits, sections }: CharacterAuthoringViewProps) {
  const snapshot = useDocumentSnapshot(doc);
  const character = snapshot.character;
  const [locked, setLocked] = useState(false);
  const unavailable = snapshot.readOnly !== null || snapshot.conflict !== null || snapshot.saving;
  // A lock stops new text, not what a save is about to take, so the form itself does not count as unavailable then.
  const disabled = locked || unavailable;
  const form = useSpriteForm({ doc, pendingEdits, onEdited, noun: "character", disabled: unavailable });
  const { feedback, setFeedback } = form;
  useLayoutEffect(() => pendingEdits?.register({ busy: () => false, lock: setLocked, idle: async () => undefined }), [pendingEdits]);
  const layout = projectLayoutForDocumentPath(doc.identity.path);
  const levelUpProgram = (character?.levelUpProgram ?? "").trim();
  const levelUpProgramPath = levelUpProgram === "" ? "" : referencePath(layout, "programs", levelUpProgram);
  const canOpenLevelUpProgram = open !== undefined
    && /\.prg$/i.test(levelUpProgram)
    && (canOpen?.(levelUpProgramPath) ?? true);
  const openLevelUpProgram = async (): Promise<void> => {
    if (levelUpProgram === "") { setFeedback("No level-up program"); return; }
    if (!/\.prg$/i.test(levelUpProgram)) { setFeedback("Enter .prg file"); return; }
    if (open === undefined) { setFeedback("Opening unavailable"); return; }
    const problem = await open(levelUpProgramPath);
    if (problem !== null) setFeedback(problem);
  };
  const [moveSlot, setMoveSlot] = useState(CHARACTER_MOVE_FIRST_SLOT);
  const [moveRecovery, setMoveRecovery] = useState(0);
  const projectId = doc.identity.projectId;

  if (character === null) return <section class="tkr-character-authoring" aria-label="Character authoring"><p>This document has no character-only fields.</p></section>;

  /** Ask the host for a file and put it in this box and the document. */
  const chooseAsset = async (key: string, request: AssetPickRequest): Promise<void> => {
    if (pickAsset === undefined) return;
    const typed = form.fields.typed(key);
    try {
      const outcome = await pickAsset(request);
      if (outcome.chosen) form.place(key, typed, outcome.reference);
    } catch (error) {
      setFeedback(error instanceof Error ? error.message : "The asset picker could not complete.");
    }
  };
  const pickProfileReference = (kind: "bitmaps" | "tiles"): Promise<void> => chooseAsset("profilePicture", {
    kind, extensions: kind === "bitmaps" ? [".bmp", ".png", ".jpg", ".gif", ".tbm"] : [".tan", ".gph"],
    field: kind === "bitmaps" ? "the character's profile picture" : "the character's profile tile",
  });
  const pickLevelUpProgram = (): Promise<void> => chooseAsset("levelUpProgram", { kind: "programs", extensions: [".prg"], field: "the level-up program" });
  // A move field that cannot be stored stops a save, but its slot or section may not be the one on screen.
  const invalidMoveSlots = form.fields.problems().flatMap((key) => {
    const match = /^move:(\d+):/.exec(key);
    return match === null ? [] : [Number(match[1])];
  });
  const movesShown = sections === undefined || sections.active === "moves";
  const hiddenMoveProblem = movesShown && invalidMoveSlots.includes(moveSlot) ? null : invalidMoveSlots[0] ?? null;
  const authoringCommands = useEditorCommands(CHARACTER_AUTHORING_COMMANDS, {
    disabled,
    pickerAvailable: pickAsset !== undefined,
    levelUpProgram,
    canOpenLevelUpProgram,
    chooseProfileBitmap: () => pickProfileReference("bitmaps"),
    chooseProfileTile: () => pickProfileReference("tiles"),
    chooseLevelUpProgram: pickLevelUpProgram,
    openLevelUpProgram,
    hiddenMoveProblem,
    showMoveProblem: () => {
      if (hiddenMoveProblem === null) return;
      sections?.show("moves");
      setMoveSlot(hiddenMoveProblem);
      setMoveRecovery((count) => count + 1);
    },
  });
  const textInput = (label: string, field: TextField, look: Parameters<SpriteForm["text"]>[5] = {}): JSX.Element =>
    form.text(field, label, (now) => now.character![field], (value) => ({ type: "set-character-text", field, value }), disabled, look);
  const numericInput = (label: string, key: string, read: (character: Character) => number, minimum: number, maximum: number, command: (value: number) => SpriteCommand, hideLabel = false): JSX.Element =>
    form.number(key, label, (now) => read(now.character!), { minimum, maximum }, command, disabled, { hideLabel });
  const choice = (label: string, key: string, read: (character: Character) => number, command: (value: number) => SpriteCommand, options: readonly (readonly [number, string])[]): JSX.Element => {
    const box = form.choice(key, label, (now) => read(now.character!), command);
    return <label>{label}
      <select aria-label={label} value={String(box.value)} onChange={(event) => box.choose(Number(event.currentTarget.value))}>
        {options.map(([value, name]) => <option key={value} value={String(value)}>{name}</option>)}
      </select>
    </label>;
  };

  // In the workspace each group is a tab panel that stays mounted while hidden, so drafts and the selected move slot
  // survive a section change (docs/design/definition-authoring-workspace.md). Standalone, every group shows at once.
  const panel = (name: CharacterSection, children: ComponentChildren): ComponentChildren => sections === undefined
    ? children
    : <div class="tkr-definition-panel" role="tabpanel" id={sections.panelId(name)} aria-labelledby={sections.tabId(name)} hidden={sections.active !== name}>{children}</div>;

  return <CommandScope commands={authoringCommands} as="section" class={sections === undefined ? "tkr-character-authoring" : "tkr-character-authoring tkr-character-authoring-sectioned"} aria-label="Character authoring">
    <div class="tkr-form-field" {...form.fields.events}>
    {sections === undefined && <h2>Character</h2>}
    {hiddenMoveProblem !== null && <p class="tkr-character-move-problem" role="alert">
      <CommandButton command="character.showMoveProblem">Fix move slot {hiddenMoveProblem}</CommandButton>
    </p>}
    {panel("overview", <>
    {/* Identity: the portrait beside the name and its reference, as in the connected-editor mockup. */}
    <fieldset class="tkr-character-identity" disabled={disabled}>
      <legend>Identity</legend>
      <div class="tkr-character-identity-grid">
        <div class="tkr-character-profile-frame">
          <ProfilePicturePreview reference={form.fields.text("profilePicture", character.profilePicture)} fs={fs} projectId={projectId} documentPath={doc.identity.path} />
        </div>
        <div class="tkr-character-identity-fields">
          {textInput("Character name", "name")}
          <CharacterReferenceRow input={textInput("Profile picture reference", "profilePicture", { class: "tkr-character-reference" })} actionsLabel="Profile picture actions" actions={<>
            <CommandButton command="character.chooseProfileBitmap" aria-label="Choose profile bitmap…">Choose profile bitmap…</CommandButton>
            <CommandButton command="character.chooseProfileTile" aria-label="Choose profile tile…">Choose profile tile…</CommandButton>
          </>}>
            {pickAsset === undefined && <p class="tkr-character-section-help">Type a reference</p>}
          </CharacterReferenceRow>
        </div>
      </div>
    </fieldset>

    {/* Starting stats as two compact tables: values with a maximum, then single starting values. */}
    <fieldset class="tkr-character-stats" disabled={disabled}>
      <legend>Starting stats</legend>
      <div class="tkr-character-stat-columns">
        {STAT_TABLES.map((table) => <div key={table.title} role="group" aria-label={table.title} class={`tkr-character-stat-table${table.paired ? "" : " tkr-character-stat-table-single"}`}>
          <div class="tkr-character-stat-heading" aria-hidden="true">
            <span>{table.title}</span>{table.paired ? <><span>Current</span><span>Maximum</span></> : <span>Starting</span>}
          </div>
          {table.rows.map(([name, abbreviation, fields]) => <div key={name} class="tkr-character-stat-row">
            <span class="tkr-character-stat-name" aria-hidden="true">{name}{abbreviation !== "" && <abbr>{abbreviation}</abbr>}</span>
            {fields.map((field) => {
              const label = STATS.find(([candidate]) => candidate === field)![1];
              const minimum = field === "experience" || field === "level" || field === "maxHp" || field === "maxSmp" ? 0 : INT32_MIN;
              return <div key={field} class="tkr-character-stat-cell">{numericInput(label, `stat:${field}`, (now) => now.stats[field], minimum, INT32_MAX, (value) => ({ type: "set-character-stat", field, value }), true)}</div>;
            })}
          </div>)}
        </div>)}
      </div>
      {sections !== undefined && <CommandButton command="character.showAdvanced" class="tkr-character-bindings-link">Script bindings</CommandButton>}
    </fieldset>
    </>)}

    {panel("advanced", <fieldset disabled={disabled}>
      <legend>Script bindings</legend>
      <details>
      <summary>Binding details</summary>
      <p class="tkr-character-section-help">The script variables that hold this character's values while the game runs. Renaming the character does not change them.</p>
      </details>
      {VARIABLES.map(([label, index]) => form.text(`variable:${index}`, `${label} variable`, (now) => now.character!.variableNames[index] ?? "",
        (value) => ({ type: "set-character-variable", index, value }), disabled))}
    </fieldset>)}

    {panel("moves", <fieldset disabled={disabled}>
      <legend>Special moves</legend>
      {textInput("Special-move category", "specialMoveCategory")}
      {choice("Character has special moves", "movesEnabled", (now) => now.hasSpecialMoves, (value) => ({ type: "set-character-moves-enabled", value }), [[0, "Yes"], [1, "No"]])}
      {character.hasSpecialMoves !== 0 && <p role="status" class="tkr-character-section-help"><span>Moves disabled</span>{" · "}<span>Slots stay editable</span></p>}
      <CharacterMovesSection slot={moveSlot} setSlot={setMoveSlot} recovery={moveRecovery} character={character} form={form} disabled={disabled} chooseAsset={chooseAsset} pickerAvailable={pickAsset !== undefined}
        fs={fs} projectId={projectId} documentPath={doc.identity.path}
        {...(open === undefined ? {} : { open })}
        {...(canOpen === undefined ? {} : { canOpen })} />
    </fieldset>)}

    {panel("equipment", <fieldset disabled={disabled}>
      <legend>Equipment slots</legend>
      <CharacterEquipmentSection character={character} form={form} disabled={disabled} />
    </fieldset>)}

    {panel("progression", <fieldset disabled={disabled}>
      <legend>Level progression</legend>
      {numericInput("Experience for first level-up", "growth:firstLevelExp", (now) => now.firstLevelExp, 0, snapshot.minor === 3 ? INT8_MAX : INT32_MAX, (value) => ({ type: "set-character-growth", field: "firstLevelExp", value }))}
      {numericInput("Experience increase per level", "growth:experienceIncrease", (now) => now.experienceIncrease, 0, INT16_MAX, (value) => ({ type: "set-character-growth", field: "experienceIncrease", value }))}
      {numericInput("Maximum level (0 disables progression)", "growth:maxLevel", (now) => now.maxLevel, 0, INT32_MAX, (value) => ({ type: "set-character-growth", field: "maxLevel", value }))}
      {INCREASES.map(([index, label]) => numericInput(`${label} increase per level`, `increase:${index}`, (now) => now.levelIncreases[index] ?? 0, 0, INT16_MAX, (value) => ({ type: "set-character-increase", index, value })))}
      {textInput("Level-up program", "levelUpProgram")}
      <CommandButton command="character.chooseLevelUpProgram" aria-label="Choose level-up program">Choose level-up program…</CommandButton>
      <CommandButton command="character.openLevelUpProgram" aria-label="Open level-up program">Open level-up program</CommandButton>
      {pickAsset === undefined && <p>Type a reference</p>}
      {choice("Level-up type", "growth:levelUpType", (now) => now.levelUpType, (value) => ({ type: "set-character-growth", field: "levelUpType", value }), [[0, "Percent increase"], [1, "Fixed-point increase"]])}
      <p class="tkr-character-section-help">The first level-up needs the starting experience shown above. Each later threshold adds this increase: a percentage of the previous requirement in percentage mode, or that many points in fixed-point mode. Stat increases use the same mode and are added to the maximum values.</p>
      <CharacterProgressionPreview character={character} />
    </fieldset>)}

    <p role="status" aria-live="polite" aria-label="Character edit status">{feedback || (form.pending > 0 ? "Applying character changes…" : "")}</p>
    </div>
  </CommandScope>;
}

