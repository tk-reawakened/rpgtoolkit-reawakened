import { useSaveState } from "./save-state.ts";
import { createEditTracker, type NativeClipCommand, type NativeClipSnapshot, type PendingEdits } from "@tk-reawakened/editor-model";
import type { Capability, DocumentEdited } from "@tk-reawakened/platform-services";
import type { JSX } from "preact";
import { useEffect, useRef, useState } from "preact/hooks";
import type { ViewDocument } from "./mount.ts";
import { useDocumentSnapshot } from "./use-document.ts";
import { CommandAction } from "./command-action.tsx";
import { whileFieldsWait, useNotSavedLine } from "./field-drafts.tsx";
import { usePropertyFields } from "./property-fields.tsx";

export type NativeClipViewDocument = ViewDocument<NativeClipSnapshot, NativeClipCommand>;

export interface NativeClipViewProps {
  readonly doc: NativeClipViewDocument;
  readonly capabilities: ReadonlySet<Capability>;
  readonly pendingEdits: PendingEdits;
  readonly onEdited: (event: DocumentEdited) => void;
}

type Path = readonly (string | number)[];
/** Typed new, a colour key starts as magenta, which artwork seldom uses, so adding one hides nothing yet. */
const NEW_COLOUR_KEY = { r: 255, g: 0, b: 255 };
const problem = (error: unknown): string => error instanceof Error ? error.message : String(error);

/** What the clip holds at a path. An absent sound is an empty box; anything else missing has no box. */
function storedAt(clip: NativeClipSnapshot["clip"], path: Path): string | number | null {
  let at: unknown = clip;
  for (const [depth, part] of path.entries()) {
    if (typeof at !== "object" || at === null) return null;
    at = (at as Record<string | number, unknown>)[part];
    if (at === undefined) return depth === path.length - 1 && part === "sound" ? "" : null;
  }
  return typeof at === "string" || typeof at === "number" ? at : null;
}

/** Why a clip cannot hold this value (docs/spec/formats/native-animation-clip.md#what-a-clip-says). */
function clipProblem(path: Path, value: string | number): string | null {
  const name = path.at(-1);
  if (typeof value === "string") {
    if (value.trim() !== "") return null;
    return name === "sound" ? "Enter a sound, or use Remove sound reference." : "Enter an image reference.";
  }
  if (name === "delay") return value >= 0 ? null : "Enter zero or more seconds.";
  if (name === "width" || name === "height") return Number.isInteger(value) && value >= 1 ? null : "Enter a whole number of at least 1.";
  return Number.isInteger(value) && value >= 0 && value <= 255 ? null : "Enter a whole number from 0 to 255.";
}

/** Story 27.6: edit only supported native clip properties; the model owns authored-text preservation and validation. */
export function NativeClipView({ doc, pendingEdits, capabilities, onEdited }: NativeClipViewProps) {
  const saveState = useSaveState();
  const snapshot = useDocumentSnapshot(doc);
  const submitted = useRef(createEditTracker());
  const queue = useRef(Promise.resolve());
  const [message, setMessage] = useState<string | null>(null);
  useNotSavedLine(pendingEdits, setMessage);
  const [resolving, setResolving] = useState(false);
  useEffect(() => pendingEdits.register(submitted.current), [pendingEdits]);

  const run = (command: NativeClipCommand, report: (message: string | null) => void = setMessage): Promise<boolean> => {
    const finish = submitted.current.begin();
    const operation = queue.current.then(async () => {
      try {
        const result = await doc.apply(command);
        if (!result.ok) { report(result.rejection.message); return false; }
        const edit = doc.getSnapshot().edits.find((entry) => entry.editId === result.editId);
        onEdited({ document: doc.identity.key, editId: result.editId, label: edit?.label ?? "Edit native clip" });
        report(null);
        return true;
      } catch (error) {
        report(problem(error));
        return false;
      } finally { finish(); }
    });
    queue.current = operation.then(() => undefined);
    return operation;
  };
  const fields = usePropertyFields({
    pendingEdits,
    readOnly: snapshot.readOnly !== null || snapshot.conflict !== null || snapshot.saving,
    stored: (key) => storedAt(doc.getSnapshot().clip, JSON.parse(key) as Path),
    problem: (key, value) => clipProblem(JSON.parse(key) as Path, value),
    send: async (key, value) => {
      let reason: string | null = null;
      const accepted = await run({ type: "set-native-clip-property", path: JSON.parse(key) as Path, value }, (message) => { reason = message; });
      return accepted ? null : reason ?? "The change was not made.";
    },
    noun: "a clip field",
  });
  const save = async (): Promise<void> => {
    try {
      const settled = await pendingEdits.settle("explicit");
      if (!settled.ok) { setMessage(`Not saved: ${settled.message}`); return; }
      const result = await doc.save();
      setMessage(result.ok ? saveState.note("Native clip saved.") : result.failure.message);
    } catch (error) { setMessage(problem(error)); }
  };
  const resolve = async (choice: "keep-local" | "reload"): Promise<void> => {
    setResolving(true);
    try {
      const result = await whileFieldsWait(pendingEdits, async () => {
        const answered = await doc.resolveConflict(choice);
        // Text typed against the version being replaced goes with it.
        if (answered.ok && choice === "reload") fields.drop();
        return answered;
      });
      if (!result.ok) setMessage(result.message);
      else if (choice === "keep-local" && capabilities.has("conflictAutoSave")) await save();
      else setMessage(null);
    } catch (error) { setMessage(problem(error)); }
    finally { setResolving(false); }
  };
  const disabled = snapshot.readOnly !== null || snapshot.conflict !== null || snapshot.saving;
  const field = (path: Path, label: string, stored: string | number) => fields.field(JSON.stringify(path), label, stored, disabled);
  const colour = (path: Path, actual: { readonly r: number; readonly g: number; readonly b: number } | undefined, label: string, remove: JSX.Element) => <fieldset>
    <legend>{label}</legend>
    {actual === undefined ? <>
      <p>This optional colour key is absent.</p>
      <CommandAction command="nativeClip.addColourKey" description="Add this colour key as magenta (255, 0, 255) in one undoable edit, then change its red, green and blue. Nothing is saved until Save." disabled={disabled}
        run={() => { void run({ type: "set-native-clip-property", path, value: NEW_COLOUR_KEY }); }}>Add colour key</CommandAction>
    </> : <>
      {(["r", "g", "b"] as const).map((channel) => <span key={channel}>{field([...path, channel], channel === "r" ? "Red" : channel === "g" ? "Green" : "Blue", actual[channel])}</span>)}
      {remove}
    </>}
  </fieldset>;
  const removeOptional = (path: readonly (string | number)[]): void => {
    setMessage(null);
    void run({ type: "remove-native-clip-property", path });
  };
  const clip = snapshot.clip;
  return <main class="tkr-native-clip-editor" aria-label="Native animation clip" {...fields.events}>
    <header>
      <h1>Native animation clip</h1>
      <CommandAction command="nativeClip.save" description="Write this native clip as it is now, with text still being typed." disabled={snapshot.saving || snapshot.readOnly !== null} run={() => { void save(); }} attributes={{ "data-editor-save": "true" }}>Save</CommandAction>
      <p>Contract: {clip.contract} · version: {clip.version}</p>
    </header>
    {snapshot.readOnly !== null && <p role="status">Read only: {snapshot.readOnly.message}</p>}
    {snapshot.conflict !== null && <section role="alert">
      <p>{snapshot.conflict.message} Nothing was saved.</p>
      <CommandAction command="nativeClip.keepMine" description="Answer the disk conflict with the clip in this editor. The version on disk is not read." disabled={resolving || snapshot.readOnly !== null} run={() => { void resolve("keep-local"); }}>{capabilities.has("conflictAutoSave") ? "Save my version" : "Keep my version"}</CommandAction>
      {capabilities.has("conflictReload") && snapshot.conflict.externalTitle !== null && <CommandAction command="nativeClip.useDisk" description="Replace the clip in this editor with the file's version on disk." disabled={resolving} run={() => { void resolve("reload"); }}>Use the version on disk</CommandAction>}
    </section>}
    <section aria-label="Clip canvas and timing">
      <h2>Canvas</h2>
      <p>Canvas: {clip.canvas.width} × {clip.canvas.height} pixels. Artwork preview is not available for native clips yet.</p>
      <p>{field(["canvas", "width"], "Canvas width (pixels)", clip.canvas.width)}</p>
      <p>{field(["canvas", "height"], "Canvas height (pixels)", clip.canvas.height)}</p>
      <p>{field(["delay"], "Delay (seconds)", clip.delay)}</p>
    </section>
    {colour(["colourKey"], clip.colourKey, "Clip colour key",
      <CommandAction command="nativeClip.removeClipColourKey" description="Remove the clip-level colour key as one undoable edit. Nothing is saved until Save." disabled={disabled} run={() => removeOptional(["colourKey"])}>Remove clip colour key</CommandAction>)}
    <section aria-label="Native clip frames">
      <h2>Frames ({clip.frames.length})</h2>
      <ol>{clip.frames.map((frame, index) => <li key={index}>
        <fieldset><legend>Frame {index + 1}</legend>
          {field(["frames", index, "image"], "Image reference", frame.image)}
          {frame.sound === undefined && <p>Sound reference is absent.</p>}
          {field(["frames", index, "sound"], frame.sound === undefined ? "Sound reference to add" : "Sound reference", frame.sound ?? "")}
          {frame.sound !== undefined && <CommandAction command="nativeClip.removeSoundReference" description="Remove this frame's sound reference as one undoable edit. Nothing is saved until Save." disabled={disabled} run={() => removeOptional(["frames", index, "sound"])}>Remove sound reference</CommandAction>}
          {colour(["frames", index, "colourKey"], frame.colourKey, `Frame ${index + 1} colour key`,
            <CommandAction command="nativeClip.removeFrameColourKey" description="Remove this frame's colour key as one undoable edit. Nothing is saved until Save." disabled={disabled} run={() => removeOptional(["frames", index, "colourKey"])}>Remove frame colour key</CommandAction>)}
        </fieldset>
      </li>)}</ol>
    </section>
    {message !== null && (snapshot.conflict === null || !message.startsWith(snapshot.conflict.message)) && <p role="alert">{message}</p>}
  </main>;
}
