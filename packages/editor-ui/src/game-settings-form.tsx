import {
  DEFAULT_GAME_SETTINGS_SECTION,
  GAME_SETTINGS_SECTIONS,
  GAME_SETTINGS_WORKSPACE_COMMANDS,
  type GameSettingsWorkspaceCommandContext,
  changedSettings,
  defineCommands,
  DEBUG_DRAWING_BITS,
  DEFAULT_CURSOR,
  ENEMY_SLOTS,
  EXT_KEY_SLOTS,
  keyOfScanCode,
  KNOWN_PACKAGES,
  MAIN_SETTING_KEYS,
  MAIN_SETTINGS,
  MOVEMENT_DIRECTION_LABELS,
  scanCodeOfKey,
  SETTINGS_CATEGORIES,
  settingsErrors,
  settingStored,
  settingsWarnings,
  type MainDocumentSnapshot,
  type MainSettingKey,
  type MainSettings,
  type MainSettingsChanges,
  type PendingEdits,
  type SettingIssue,
  type SettingsCategory,
} from "@tk-reawakened/editor-model";
import type { DocumentEdited } from "@tk-reawakened/platform-services";
import type { ComponentChildren } from "preact";
import { useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";
import { CommandButton, CommandProvider, CommandScope, useEditorCommands } from "./command-scope.tsx";
import { DISCARD_TEXT_COMMANDS, DiscardText, useFieldDrafts } from "./field-drafts.tsx";
import { HelpTip } from "./help-tip.tsx";
import type { ViewDocument } from "./mount.ts";

/**
 * One settings control drawn from its own declared command, so a row holds no action of its own (ADR 0038). The rows are
 * generated per slot, so each row owns a scope for the same stable command id; the palette lists the family once.
 */
function SettingsAction({ command, description, disabled, run, children, class: className }: {
  readonly command: string;
  readonly description: string;
  readonly disabled: boolean;
  readonly run: () => void;
  readonly children: ComponentChildren;
  readonly class?: string;
}) {
  const label = typeof children === "string" ? children : "Change settings";
  const commands = useEditorCommands(useMemo(() => defineCommands<{ readonly enabled: boolean; run(): void }>([
    { id: command, label: `Game settings: ${label}`, description, category: "Edit", enabled: (context) => context.enabled || "This change is not available now.", run: (context) => context.run() },
  ]), [command, label, description]), { enabled: !disabled, run });
  return <CommandProvider commands={commands}><CommandButton command={command} class={className}>{children}</CommandButton></CommandProvider>;
}

export interface GameSettingsFormProps {
  readonly doc: ViewDocument;
  readonly snapshot: MainDocumentSnapshot;
  /** The host's document-scoped registry for view work and held drafts. */
  readonly pendingEdits: PendingEdits;
  /** The view's id prefix, unique in the page. */
  readonly ids: string;
  readonly readOnly: boolean;
  readonly onEdited: (event: DocumentEdited) => void;
  /** Told the open section, so the view's document header can name it in its trail. */
  readonly onSection?: (label: string) => void;
  /** Told whether a field holds text the document does not, so Save can take it or refuse it. */
  readonly onDrafting?: (drafting: boolean) => void;
}

type Colour = MainSettings["pathColor"];

const hex = (colour: Colour): string => `#${[colour.r, colour.g, colour.b].map((channel) => channel.toString(16).padStart(2, "0")).join("")}`;

/** The words for a stored value of a row the file's minor does not store: what the engine uses instead. */
function shown(key: MainSettingKey, value: MainSettings[MainSettingKey]): string {
  if (typeof value === "boolean") return value ? "on" : "off";
  if (typeof value === "number") return MAIN_SETTINGS[key].choices?.find((choice) => choice.value === value)?.label ?? String(value);
  if (Array.isArray(value)) return key === "movementScanCodes" ? (value as number[]).map((code) => keyOfScanCode(code) ?? "unbound").join(", ") : `${value.length} entries`;
  if (value !== null && typeof value === "object" && "r" in value) return hex(value);
  return value === null || value === "" ? "none" : String(value);
}

const LIST_BLANKS = { movementScanCodes: 0, extKeys: { asciiKey: 0, program: "" }, enemies: { enemyFile: "", skillLevel: 0 }, commandPlugins: "" } as const;

/** The control of one value in a list, as the lists below name them. */
const listControl = (key: keyof typeof LIST_BLANKS, slot: number, part: string): string =>
  key === "movementScanCodes" ? `move-${slot}`
    : key === "commandPlugins" ? `plugin-${slot}`
      : key === "extKeys" ? `ext-${slot}-${part === "asciiKey" ? "key" : "program"}`
        : `enemy-${slot}-${part === "enemyFile" ? "file" : "skill"}`;

/**
 * A list is one setting, so one bad value holds every later change to it back. Discarding takes out only the values the
 * file cannot store and keeps the rest. `control` is where the first of them was typed. Null when nothing can be kept.
 */
function keepGoodRows(key: MainSettingKey, drafted: unknown, current: MainSettings, minor: number): { readonly changes: MainSettingsChanges; readonly control: string | null } | null {
  if (!Array.isArray(drafted)) return null;
  const wrong = (rows: readonly unknown[]): boolean => settingsErrors({ [key]: rows } as MainSettingsChanges, current, minor).length > 0;
  let control: string | null = null;
  let good: unknown[];
  if (key in LIST_BLANKS) {
    const list = key as keyof typeof LIST_BLANKS;
    const stored = drafted.map((_row, slot) => current[list][slot] ?? LIST_BLANKS[list]);
    // Each value is judged with everything else as stored, so one bad value does not condemn its neighbours.
    const fits = (slot: number, row: unknown): boolean => !wrong(stored.map((was, index) => (index === slot ? row : was)));
    const refuse = (slot: number, part: string): void => { control ??= listControl(list, slot, part); };
    good = drafted.map((row: unknown, slot) => {
      const was = stored[slot]!;
      if (typeof was === "object" && fits(slot, row)) return row;
      if (typeof was !== "object") {
        if (fits(slot, row)) return row;
        refuse(slot, "");
        return was;
      }
      return Object.fromEntries(Object.entries(row as object).map(([part, value]) => {
        if (fits(slot, { ...was, [part]: value })) return [part, value];
        refuse(slot, part);
        return [part, (was as unknown as Record<string, unknown>)[part]];
      }));
    });
  } else {
    good = [];
    for (const name of drafted) if (!wrong([...good, name])) good.push(name);
  }
  return wrong(good) ? null : { changes: { [key]: good } as MainSettingsChanges, control };
}

/**
 * The form over every game setting of editor-features T-10 to T-14. It edits like the character editor (UX review
 * 2026-12): a typed value is a draft until the field is left (its change event), a choice (checkbox, menu, a list's Add
 * or Remove, a captured key) goes in at once, and each goes into the document as one command, one undo step. There is
 * no Apply or Cancel: Undo takes a change back, and Save writes the document.
 *
 * A draft with an error stays in its field, with the error beside it and a count on its section, and never reaches the
 * document (`settingsErrors`); the rest still go in. Conflicts are warnings beside the field (`settingsWarnings`). Where a setting is stored is not
 * shown (UX review 2026-12, F30); a setting this file's version does not store is disabled and says which value the
 * game uses instead.
 */
export function GameSettingsForm({ doc, snapshot, pendingEdits, ids, readOnly, onEdited, onSection, onDrafting }: GameSettingsFormProps) {
  const [opened, setOpened] = useState<Readonly<Record<"extKeys" | "enemies" | "commandPlugins", readonly number[]>>>({ extKeys: [], enemies: [], commandPlugins: [] });
  const [packageDraft, setPackageDraft] = useState("");
  const [added, setAdded] = useState<string | null>(null);
  const [cursorImage, setCursorImage] = useState(false);
  const [keyProblem, setKeyProblem] = useState<string | null>(null);
  const minor = snapshot.minor;
  const current = snapshot.settings;
  // Read when a draft is judged, which can be after this render: a host's save runs outside one.
  const stored = useRef({ settings: current, minor });
  stored.current = { settings: current, minor };
  const fields = useFieldDrafts<MainSettings>({
    pendingEdits,
    readOnly,
    changed: (drafts) => changedSettings(drafts, doc.getSnapshot().settings),
    storable: (changed) => {
      const wrongIn = (values: MainSettingsChanges): ReadonlySet<MainSettingKey> =>
        new Set(settingsErrors(values, stored.current.settings, stored.current.minor).map((issue) => issue.key));
      let ready: MainSettingsChanges = changed;
      // Leaving one value out can make another wrong, so judge what is left again.
      for (let pass = 0; pass < 3; pass += 1) {
        const wrong = wrongIn(ready);
        if (wrong.size === 0) return ready;
        ready = Object.fromEntries(Object.entries(ready).filter(([key]) => !wrong.has(key as MainSettingKey))) as MainSettingsChanges;
      }
      return wrongIn(ready).size === 0 ? ready : {};
    },
    send: async (changes) => {
      const result = await doc.apply({ type: "apply-settings", changes });
      if (!result.ok) return result.rejection.message;
      const edit = doc.getSnapshot().edits.find((entry) => entry.editId === result.editId);
      onEdited({ document: doc.identity.key, editId: result.editId, label: edit?.label ?? "Change game settings" });
      return null;
    },
    refusals: {
      explicit: "a game setting holds a value this file cannot store; correct it or discard it",
      guard: "a game setting holds a value that is not part of the document yet; correct it or discard it",
      "package-preflight": "a game setting has an error. Fix it or discard it before packaging",
    },
    reverted: () => {
      setOpened({ extKeys: [], enemies: [], commandPlugins: [] });
      setAdded(null);
      setPackageDraft("");
      setCursorImage(false);
      setKeyProblem(null);
    },
  });
  const { stage, refusal } = fields;

  // Sections, as in the character editor: one shown at a time; every field stays mounted so staged edits survive.
  const [section, setSection] = useState<SettingsCategory>(DEFAULT_GAME_SETTINGS_SECTION);
  const sectionLabel = GAME_SETTINGS_SECTIONS.find((entry) => entry.id === section)?.label ?? "";
  useLayoutEffect(() => { onSection?.(sectionLabel); }, [sectionLabel, onSection]);
  const focusSelected = useRef(false);
  const tablist = useRef<HTMLDivElement>(null);
  const sectionCommands = useEditorCommands<GameSettingsWorkspaceCommandContext>(GAME_SETTINGS_WORKSPACE_COMMANDS, { section, show: setSection });
  useLayoutEffect(() => {
    if (!focusSelected.current) return;
    focusSelected.current = false;
    tablist.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
  });
  // Arrow keys, Home and End move between sections through the same commands the tabs and palette run.
  const moveSection = (event: KeyboardEvent): void => {
    const focused = (event.target as Element | null)?.closest('[role="tab"]')?.id;
    const from = GAME_SETTINGS_SECTIONS.findIndex((entry) => fieldId(`tab-${entry.id}`) === focused);
    const index = from >= 0 ? from : GAME_SETTINGS_SECTIONS.findIndex((entry) => entry.id === section);
    const last = GAME_SETTINGS_SECTIONS.length - 1;
    const target = event.key === "ArrowRight" || event.key === "ArrowDown" ? (index === last ? 0 : index + 1)
      : event.key === "ArrowLeft" || event.key === "ArrowUp" ? (index === 0 ? last : index - 1)
        : event.key === "Home" ? 0 : event.key === "End" ? last : null;
    if (target === null) return;
    event.preventDefault();
    const entry = GAME_SETTINGS_SECTIONS[target]!;
    focusSelected.current = true;
    if (entry.id !== section) sectionCommands.execute(entry.command);
    else tablist.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus();
  };

  const pending = changedSettings(fields.drafts, current);
  const drafting = Object.keys(pending).length > 0;
  useLayoutEffect(() => { onDrafting?.(drafting); }, [drafting, onDrafting]);
  const merged = { ...current, ...pending } as MainSettings;
  const issues: SettingIssue[] = [...settingsErrors(pending, current, minor), ...settingsWarnings(merged, minor)];

  const fieldId = (key: string): string => `${ids}-${key}`;
  const disabled = (key: MainSettingKey): boolean => readOnly || !settingStored(key, minor);

  /**
   * Put these settings back to the document's values. The button goes with the text, so the keyboard moves to the control
   * the text was in, in its own section.
   */
  const discard = (keys: readonly MainSettingKey[], kept: ReturnType<typeof keepGoodRows> = null): void => {
    const key = keys[0]!;
    setSection(MAIN_SETTINGS[key].category);
    fields.discard(keys, () => {
      const control = kept?.control ?? null;
      ((control === null ? null : document.getElementById(fieldId(control)))
        ?? document.getElementById(fieldId(key))
        ?? document.getElementById(fieldId(`${key}-list`))?.querySelector<HTMLElement>("input:not(:disabled), button:not(:disabled)"))?.focus();
    }, kept?.changes);
  };
  const discardWrong = (key: MainSettingKey): void => discard([key], keepGoodRows(key, fields.drafts[key], current, minor));
  // From the palette it acts on the first setting that needs it, in the open section if there is one.
  const wrongKeys = [...new Set(issues.filter((issue) => issue.severity === "error" && issue.key in pending).map((issue) => issue.key))];
  const firstWrong = wrongKeys.find((key) => MAIN_SETTINGS[key].category === section) ?? wrongKeys[0];
  const discardCommands = useEditorCommands(DISCARD_TEXT_COMMANDS, {
    enabled: readOnly ? "Editing unavailable" : firstWrong !== undefined || refusal !== null || "Every field holds a value the file can store.",
    discard: () => { if (firstWrong !== undefined) discardWrong(firstWrong); else if (refusal !== null) discard(refusal.fields); },
  });

  /**
   * The words under a field: only what the creator needs to act on (UX review 2026-12, F30). Where a setting is
   * stored is not shown; a setting this file's version cannot keep says so, with what the game uses instead, and
   * findings are listed.
   */
  const about = (key: MainSettingKey): { readonly describedBy: string | undefined; readonly invalid: boolean; readonly node: ComponentChildren } => {
    const own = issues.filter((issue) => issue.key === key);
    const ownerId = fieldId(`${key}-owner`);
    const issueId = fieldId(`${key}-issues`);
    const owner = settingStored(key, minor)
      ? null
      : `This file is too old to keep this setting. The game uses ${shown(key, current[key])}.`;
    const describedBy = [owner === null ? null : ownerId, own.length === 0 ? null : issueId].filter((id) => id !== null).join(" ");
    return {
      describedBy: describedBy === "" ? undefined : describedBy,
      invalid: own.some((issue) => issue.severity === "error"),
      node: (
        <>
          {owner === null ? null : <span id={ownerId} class="tkr-settings-owner">{owner}</span>}
          {own.length === 0 ? null : (
            <ul id={issueId} class="tkr-settings-issues">
              {own.map((issue, index) => (
                <li key={index} class={issue.severity === "error" ? "tkr-settings-issue-error" : "tkr-settings-issue-warning"}>
                  {issue.severity === "error" ? "Error: " : "Warning: "}
                  {issue.message}
                </li>
              ))}
            </ul>
          )}
          {key in pending && own.some((issue) => issue.severity === "error") ? <DiscardText disabled={readOnly} describedBy={issueId} discard={() => discardWrong(key)} /> : null}
        </>
      ),
    };
  };

  const textField = (key: MainSettingKey): ComponentChildren => {
    const info = about(key);
    return (
      <div class="tkr-settings-field" key={key}>
        <label for={fieldId(key)}>{MAIN_SETTINGS[key].label}</label>
        <input
          id={fieldId(key)}
          type="text"
          value={key === "defaultSoundFont" ? (merged.defaultSoundFont ?? "") : (merged[key] as string)}
          disabled={disabled(key)}
          aria-describedby={info.describedBy}
          aria-invalid={info.invalid ? true : undefined}
          onInput={(event) => {
            const value = event.currentTarget.value;
            if (key === "defaultSoundFont") stage("defaultSoundFont", value === "" ? null : value);
            else stage(key, value as never);
          }}
        />
        {info.node}
      </div>
    );
  };

  const flagField = (key: MainSettingKey): ComponentChildren => {
    const info = about(key);
    return (
      <div class="tkr-settings-field" key={key}>
        <input
          id={fieldId(key)}
          type="checkbox"
          checked={merged[key] as boolean}
          disabled={disabled(key)}
          aria-describedby={info.describedBy}
          onChange={(event) => stage(key, event.currentTarget.checked as never)}
        />
        <label for={fieldId(key)}>{MAIN_SETTINGS[key].label}</label>
        {info.node}
      </div>
    );
  };

  const numberField = (key: MainSettingKey): ComponentChildren => {
    const info = about(key);
    const value = merged[key] as number;
    return (
      <div class="tkr-settings-field" key={key}>
        <label for={fieldId(key)}>{MAIN_SETTINGS[key].label}</label>
        <input
          id={fieldId(key)}
          type="number"
          step={1}
          value={Number.isNaN(value) ? "" : String(value)}
          disabled={disabled(key)}
          aria-describedby={info.describedBy}
          aria-invalid={info.invalid ? true : undefined}
          onInput={(event) => {
            const text = event.currentTarget.value.trim();
            stage(key, (text === "" ? Number.NaN : Number(text)) as never);
          }}
        />
        {info.node}
      </div>
    );
  };

  const choiceField = (key: MainSettingKey): ComponentChildren => {
    const info = about(key);
    const value = merged[key] as number;
    const choices = MAIN_SETTINGS[key].choices ?? [];
    const legacy = !choices.some((choice) => choice.value === value);
    return (
      <div class="tkr-settings-field" key={key}>
        <label for={fieldId(key)}>{MAIN_SETTINGS[key].label}</label>
        <select
          id={fieldId(key)}
          value={String(value)}
          disabled={disabled(key)}
          aria-describedby={info.describedBy}
          aria-invalid={info.invalid ? true : undefined}
          onChange={(event) => stage(key, Number(event.currentTarget.value) as never)}
        >
          {legacy ? <option value={String(value)}>{`${value} (a legacy value the editor does not offer)`}</option> : null}
          {choices.map((choice) => <option key={choice.value} value={String(choice.value)}>{choice.label}</option>)}
        </select>
        {info.node}
      </div>
    );
  };

  const colourField = (key: "transparent" | "pathColor"): ComponentChildren => {
    const info = about(key);
    return (
      <div class="tkr-settings-field" key={key}>
        <label for={fieldId(key)}>{MAIN_SETTINGS[key].label}</label>
        <input
          id={fieldId(key)}
          type="color"
          value={hex(merged[key])}
          disabled={disabled(key)}
          aria-describedby={info.describedBy}
          onInput={(event) => {
            const text = event.currentTarget.value;
            const channel = (at: number): number => Number.parseInt(text.slice(at, at + 2), 16);
            stage(key, { r: channel(1), g: channel(3), b: channel(5) });
          }}
        />
        {info.node}
      </div>
    );
  };

  const movementKeys = (): ComponentChildren => {
    const info = about("movementScanCodes");
    const codes = merged.movementScanCodes;
    const setSlot = (slot: number, code: number): void => stage("movementScanCodes", codes.map((was, index) => (index === slot ? code : was)));
    return (
      <fieldset class="tkr-settings-keys" key="movementScanCodes" id={fieldId("movementScanCodes-list")} aria-describedby={info.describedBy}>
        <legend>{MAIN_SETTINGS.movementScanCodes.label}</legend>
        <div class="tkr-help-line">
          <p class="tkr-settings-hint">Select box · Press key</p>
          <HelpTip label="Movement keys"><p>Select a direction's box and press the physical key that moves the player that way.</p></HelpTip>
        </div>
        {MOVEMENT_DIRECTION_LABELS.map((direction, slot) => {
          const code = codes[slot] ?? 0;
          return (
            <div class="tkr-settings-field" key={direction}>
              <label for={fieldId(`move-${slot}`)}>{direction}</label>
              <input
                id={fieldId(`move-${slot}`)}
                type="text"
                readOnly
                value={code === 0 ? "Unbound" : keyOfScanCode(code) ?? `Scan code 0x${code.toString(16)}`}
                disabled={disabled("movementScanCodes")}
                onKeyDown={(event) => {
                  if (event.code === "Tab" || event.code === "") return;
                  event.preventDefault();
                  const offset = scanCodeOfKey(event.code);
                  if (offset === null) {
                    setKeyProblem(`${event.code} has no DirectInput key offset, so the file cannot store it.`);
                    return;
                  }
                  setKeyProblem(null);
                  setSlot(slot, offset);
                }}
              />
              <SettingsAction command="gameSettings.unbindDirection" class="tkr-settings-unbind" disabled={disabled("movementScanCodes") || code === 0} run={() => setSlot(slot, 0)} description="Clear the key bound to this movement direction. The direction stops moving the player until a key is bound again, and nothing is saved until Save.">
                Unbind {direction}
              </SettingsAction>
            </div>
          );
        })}
        {keyProblem === null ? null : <p class="tkr-settings-issue-error">{keyProblem}</p>}
        {info.node}
      </fieldset>
    );
  };

  /** The slot list rows of `key` a creator sees: every slot in use, plus the ones they opened with Add. */
  const shownSlots = (key: "extKeys" | "enemies" | "commandPlugins", used: (slot: number) => boolean, length: number): number[] =>
    Array.from({ length }, (_unused, slot) => slot).filter((slot) => used(slot) || opened[key].includes(slot));

  const addSlot = <Key extends "extKeys" | "enemies" | "commandPlugins">(key: Key, rows: MainSettings[Key], limit: number, empty: (slot: number) => boolean, blank: MainSettings[Key][number]): void => {
    const free = Array.from({ length: rows.length }, (_unused, slot) => slot).find((slot) => empty(slot) && !opened[key].includes(slot));
    const slot = free ?? rows.length;
    if (slot >= limit) return;
    if (free === undefined) stage(key, [...rows, blank] as MainSettings[Key]);
    setOpened((previous) => ({ ...previous, [key]: [...previous[key], slot] }));
  };

  const extKeys = (): ComponentChildren => {
    const info = about("extKeys");
    const rows = merged.extKeys;
    const empty = (slot: number): boolean => rows[slot]?.asciiKey === 0 && rows[slot]?.program === "";
    const update = (slot: number, row: MainSettings["extKeys"][number]): void => stage("extKeys", rows.map((was, index) => (index === slot ? row : was)));
    const off = disabled("extKeys");
    return (
      <fieldset class="tkr-settings-list" key="extKeys" id={fieldId("extKeys-list")} aria-describedby={info.describedBy}>
        <legend>{MAIN_SETTINGS.extKeys.label}</legend>
        {shownSlots("extKeys", (slot) => !empty(slot), rows.length).map((slot) => {
          const row = rows[slot]!;
          return (
            <div class="tkr-settings-row" key={slot}>
              <label for={fieldId(`ext-${slot}-key`)}>Key {slot + 1} (ASCII code)</label>
              <input id={fieldId(`ext-${slot}-key`)} type="number" step={1} value={Number.isNaN(row.asciiKey) ? "" : String(row.asciiKey)} disabled={off}
                onInput={(event) => update(slot, { ...row, asciiKey: event.currentTarget.value.trim() === "" ? Number.NaN : Number(event.currentTarget.value) })} />
              <label for={fieldId(`ext-${slot}-program`)}>Program {slot + 1}</label>
              <input id={fieldId(`ext-${slot}-program`)} type="text" value={row.program} disabled={off}
                onInput={(event) => update(slot, { ...row, program: event.currentTarget.value })} />
              <SettingsAction command="gameSettings.removeRunTimeKey" disabled={off} run={() => update(slot, { asciiKey: 0, program: "" })} description="Remove this run-time key from the game settings. Nothing is written until Save.">Remove key {slot + 1}</SettingsAction>
            </div>
          );
        })}
        <SettingsAction command="gameSettings.addRunTimeKey" disabled={off} run={() => addSlot("extKeys", rows, EXT_KEY_SLOTS, empty, { asciiKey: 0, program: "" })} description="Open one more run-time key slot in the game settings. Nothing is written until Save.">Add run-time key</SettingsAction>
        {info.node}
      </fieldset>
    );
  };

  const enemies = (): ComponentChildren => {
    const info = about("enemies");
    const rows = merged.enemies;
    const empty = (slot: number): boolean => rows[slot]?.enemyFile === "";
    const update = (slot: number, row: MainSettings["enemies"][number]): void => stage("enemies", rows.map((was, index) => (index === slot ? row : was)));
    const off = disabled("enemies");
    return (
      <fieldset class="tkr-settings-list" key="enemies" id={fieldId("enemies-list")} aria-describedby={info.describedBy}>
        <legend>{MAIN_SETTINGS.enemies.label}</legend>
        {shownSlots("enemies", (slot) => !empty(slot), rows.length).map((slot) => {
          const row = rows[slot]!;
          return (
            <div class="tkr-settings-row" key={slot}>
              <label for={fieldId(`enemy-${slot}-file`)}>Enemy {slot + 1}</label>
              <input id={fieldId(`enemy-${slot}-file`)} type="text" value={row.enemyFile} disabled={off}
                onInput={(event) => update(slot, { ...row, enemyFile: event.currentTarget.value })} />
              <label for={fieldId(`enemy-${slot}-skill`)}>Skill level {slot + 1}</label>
              <input id={fieldId(`enemy-${slot}-skill`)} type="number" step={1} value={Number.isNaN(row.skillLevel) ? "" : String(row.skillLevel)} disabled={off}
                onInput={(event) => update(slot, { ...row, skillLevel: event.currentTarget.value.trim() === "" ? Number.NaN : Number(event.currentTarget.value) })} />
              <SettingsAction command="gameSettings.removeEnemy" disabled={off} run={() => update(slot, { enemyFile: "", skillLevel: 0 })} description="Remove this enemy slot from the game settings. Nothing is written until Save.">Remove enemy {slot + 1}</SettingsAction>
            </div>
          );
        })}
        <SettingsAction command="gameSettings.addEnemy" disabled={off} run={() => addSlot("enemies", rows, ENEMY_SLOTS, empty, { enemyFile: "", skillLevel: 0 })} description="Open one more enemy slot in the game settings. Nothing is written until Save.">Add enemy</SettingsAction>
        {info.node}
      </fieldset>
    );
  };

  const commandPlugins = (): ComponentChildren => {
    const info = about("commandPlugins");
    const rows = merged.commandPlugins;
    const empty = (slot: number): boolean => rows[slot] === "";
    const update = (slot: number, name: string): void => stage("commandPlugins", rows.map((was, index) => (index === slot ? name : was)));
    const off = disabled("commandPlugins");
    return (
      <fieldset class="tkr-settings-list" key="commandPlugins" id={fieldId("commandPlugins-list")} aria-describedby={info.describedBy}>
        <legend>{MAIN_SETTINGS.commandPlugins.label}</legend>
        {shownSlots("commandPlugins", (slot) => !empty(slot), rows.length).map((slot) => (
          <div class="tkr-settings-row" key={slot}>
            <label for={fieldId(`plugin-${slot}`)}>Command plugin {slot + 1}</label>
            <input id={fieldId(`plugin-${slot}`)} type="text" value={rows[slot]} disabled={off} onInput={(event) => update(slot, event.currentTarget.value)} />
            <SettingsAction command="gameSettings.removeCommandPlugin" disabled={off} run={() => update(slot, "")} description="Remove this command plugin from the game settings. Nothing is written until Save.">Remove command plugin {slot + 1}</SettingsAction>
          </div>
        ))}
        <SettingsAction command="gameSettings.addCommandPlugin" disabled={off} run={() => addSlot("commandPlugins", rows, Number.MAX_SAFE_INTEGER, empty, "")} description="Open one more command plugin slot in the game settings. Nothing is written until Save.">Add command plugin</SettingsAction>
        {info.node}
      </fieldset>
    );
  };

  const packages = (): ComponentChildren => {
    const info = about("packages");
    const names = merged.packages;
    const off = disabled("packages");
    const add = (): void => {
      const name = packageDraft.trim();
      if (name === "") return;
      fields.choose();
      stage("packages", [...names, name]);
      setPackageDraft("");
      const description = KNOWN_PACKAGES[name.replace(/[A-Z]/g, (letter) => letter.toLowerCase())];
      setAdded(description === undefined
        ? `Added "${name}". This editor does not know that package: it is kept as written, nothing is enabled by the editor, and the game loads it only if its host supplies it.`
        : `Added "${name}": ${description}`);
    };
    return (
      <fieldset class="tkr-settings-list" key="packages" id={fieldId("packages-list")} aria-describedby={info.describedBy}>
        <legend>{MAIN_SETTINGS.packages.label}</legend>
        <ol class="tkr-settings-packages">
          {names.map((name, index) => (
            <li key={`${index}-${name}`}>
              <span>{name}</span>
              <SettingsAction command="gameSettings.removePackage" disabled={off} run={() => stage("packages", names.filter((_name, at) => at !== index))} description="Remove this package from the game settings. Nothing is written until Save.">Remove package {name}</SettingsAction>
            </li>
          ))}
        </ol>
        <label for={fieldId("package-new")}>Package to add</label>
        <input id={fieldId("package-new")} type="text" value={packageDraft} disabled={off} onInput={(event) => setPackageDraft(event.currentTarget.value)}
          onKeyDown={(event) => { if (event.key === "Enter") add(); }} />
        <SettingsAction command="gameSettings.addPackage" disabled={off || packageDraft.trim() === ""} run={add} description="Add the typed package name to the game settings. Nothing is written until Save.">Add package</SettingsAction>
        {added === null ? null : <p class="tkr-settings-added" role="status">{added}</p>}
        {info.node}
      </fieldset>
    );
  };

  const cursor = (): ComponentChildren => {
    const info = about("mouseCursor");
    const value = merged.mouseCursor;
    const mode = value === DEFAULT_CURSOR ? "default" : value === "" && !cursorImage ? "none" : "custom";
    const off = disabled("mouseCursor");
    return (
      <div class="tkr-settings-field" key="mouseCursor">
        <label for={fieldId("mouseCursor")}>{MAIN_SETTINGS.mouseCursor.label}</label>
        <select
          id={fieldId("mouseCursor")}
          value={mode}
          disabled={off}
          aria-describedby={info.describedBy}
          aria-invalid={info.invalid ? true : undefined}
          onChange={(event) => {
            const next = event.currentTarget.value;
            setCursorImage(next === "custom");
            stage("mouseCursor", next === "default" ? DEFAULT_CURSOR : next === "none" ? "" : current.mouseCursor === DEFAULT_CURSOR ? "" : current.mouseCursor);
          }}
        >
          <option value="default">The built-in arrow</option>
          <option value="none">No cursor</option>
          <option value="custom" disabled={minor < 6}>An image</option>
        </select>
        {mode === "custom" ? (
          <>
            <label for={fieldId("mouseCursor-image")}>Cursor image</label>
            <input id={fieldId("mouseCursor-image")} type="text" value={value} disabled={off} onInput={(event) => stage("mouseCursor", event.currentTarget.value)} />
          </>
        ) : null}
        {info.node}
      </div>
    );
  };

  const debugDrawing = (): ComponentChildren => {
    const info = about("drawVectorsFlags");
    const flags = merged.drawVectorsFlags;
    return (
      <fieldset class="tkr-settings-list" key="drawVectorsFlags" id={fieldId("drawVectorsFlags-list")} aria-describedby={info.describedBy}>
        <legend>{MAIN_SETTINGS.drawVectorsFlags.label}</legend>
        {DEBUG_DRAWING_BITS.map(({ bit, label }) => (
          <div class="tkr-settings-field" key={bit}>
            <input id={fieldId(`vectors-${bit}`)} type="checkbox" checked={(flags & bit) !== 0} disabled={disabled("drawVectorsFlags")}
              onChange={(event) => stage("drawVectorsFlags", event.currentTarget.checked ? flags | bit : flags & ~bit)} />
            <label for={fieldId(`vectors-${bit}`)}>{label}</label>
          </div>
        ))}
        {info.node}
      </fieldset>
    );
  };

  const fieldOf = (key: MainSettingKey): ComponentChildren => {
    switch (key) {
      case "movementScanCodes": return movementKeys();
      case "extKeys": return extKeys();
      case "enemies": return enemies();
      case "commandPlugins": return commandPlugins();
      case "packages": return packages();
      case "mouseCursor": return cursor();
      case "drawVectorsFlags": return debugDrawing();
      case "transparent":
      case "pathColor": return colourField(key);
    }
    switch (MAIN_SETTINGS[key].shape) {
      case "flag": return flagField(key);
      case "integer": return numberField(key);
      case "choice": return choiceField(key);
      default: return textField(key);
    }
  };

  const keysOf = (category: SettingsCategory): MainSettingKey[] => MAIN_SETTING_KEYS.filter((key) => MAIN_SETTINGS[key].category === category);

  return (
    <CommandScope
      commands={discardCommands}
      class="tkr-settings-form"
      role="group"
      aria-label="All game settings"
      {...fields.events}
    >
      {snapshot.notes.length === 0 ? null : (
        <details class="tkr-settings-notes">
          <summary>About this file</summary>
          <ul>{snapshot.notes.map((note, index) => <li key={index}>{note.message}</li>)}</ul>
        </details>
      )}
      <CommandScope commands={sectionCommands} as="div" class="tkr-definition-body tkr-settings-body">
      <nav class="tkr-definition-sections" aria-label="Game settings sections">
        <div ref={tablist} role="tablist" aria-label="Game settings sections" aria-orientation="vertical" onKeyDown={moveSection}>
          {GAME_SETTINGS_SECTIONS.map((entry) => {
            const own = issues.filter((issue) => MAIN_SETTINGS[issue.key].category === entry.id);
            const problems = own.length;
            const severity = own.some((issue) => issue.severity === "error") ? "error" : "warning";
            return <CommandButton
              key={entry.id}
              command={entry.command}
              role="tab"
              id={fieldId(`tab-${entry.id}`)}
              aria-selected={entry.id === section}
              aria-controls={fieldId(`panel-${entry.id}`)}
              tabIndex={entry.id === section ? 0 : -1}
              class="tkr-definition-tab"
            >{entry.label}{problems === 0 ? null : <span class="tkr-settings-tab-problems" data-severity={severity}> · {problems}<span class="tkr-visually-hidden"> {problems === 1 ? "problem" : "problems"}</span></span>}</CommandButton>;
          })}
        </div>
      </nav>
      <div class="tkr-definition-panels">
      {SETTINGS_CATEGORIES.map((category) => (
        <div class="tkr-definition-panel tkr-settings-panel" key={category.id} role="tabpanel" id={fieldId(`panel-${category.id}`)} aria-labelledby={fieldId(`tab-${category.id}`)} hidden={category.id !== section}>
        <fieldset class="tkr-settings-category">
          <legend class="tkr-visually-hidden">{category.label}</legend>
          {keysOf(category.id).map(fieldOf)}
          {category.id === "plugins" ? (
            <div class="tkr-settings-sources">
              <h4>What the game starts with</h4>
              {snapshot.plugins.some((source) => source.package !== null) ? <p>Start order</p> : null}
              {snapshot.plugins.length === 0 ? <p>None.</p> : (
                <ul>
                  {snapshot.plugins.map((source, index) => (
                    <li key={index} class="tkr-help-line">
                      <strong>{source.package ?? "Not loaded"}</strong>
                      {source.package === null ? <span>{source.owner}</span> : null}
                      <HelpTip label={source.package ?? source.owner}>{`From ${source.owner}. ${source.detail}`}</HelpTip>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}
        </fieldset>
        </div>
      ))}
      </div>
      </CommandScope>
      {refusal === null ? null : (
        <p class="tkr-settings-error">
          {/* Only the words are made anew, to be announced again: a new button would lose a click already begun. */}
          <span key={refusal.key} role="alert">The change was not saved: {refusal.message}</span>{" "}
          <DiscardText disabled={readOnly} discard={() => discard(refusal.fields)} />
        </p>
      )}
    </CommandScope>
  );
}
