import {
  decodeImageView,
  defineCommands,
  formatFileSize,
  isViewableImagePath,
  thumbnailPixels,
  type AssetPicker,
  type ImageView,
  type PickOutcome,
} from "@tk-reawakened/editor-model";
import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";
import { trapTab } from "./focus-trap.ts";
import { useDocumentSnapshot } from "./use-document.ts";

/** What an inline sound preview returns: how to stop it, or why the host cannot play the selected file. */
export type AudioPreviewOutcome =
  | { readonly ok: true; readonly stop: () => Promise<void> }
  | { readonly ok: false; readonly message: string };

interface AssetPickerCommandContext {
  readonly canUse: boolean;
  readonly canPickOutside: boolean;
  readonly busy: boolean;
  /** A sound can be previewed now; otherwise why not. */
  readonly canPreview: true | string;
  /** This picker started the sound now playing. */
  readonly previewing: boolean;
  use(): void;
  pickOutside(): void;
  cancel(): void;
  playPreview(): void;
  stopPreview(): void;
}

const ASSET_PICKER_COMMANDS = defineCommands<AssetPickerCommandContext>([
  { id: "assetPicker.use", label: "Use this file", description: "Store the selected file's reference in the field and close the picker.", category: "File",
    enabled: (context) => context.canUse ? true : context.busy ? "The picker is busy." : "Select a file first.", run: (context) => context.use() },
  { id: "assetPicker.pickOutside", label: "Choose a file from outside the project…", description: "Copy a file from elsewhere on this computer into the project and store its reference. A cancelled dialog changes nothing.", category: "File",
    enabled: (context) => context.canPickOutside ? true : context.busy ? "The picker is busy." : "This host cannot read a file from outside the project.", run: (context) => context.pickOutside() },
  { id: "assetPicker.cancel", label: "Cancel", description: "Close the picker without changing the field.", category: "File",
    enabled: (context) => !context.busy || "The picker is busy.", run: (context) => context.cancel() },
  { id: "assetPicker.playPreview", label: "Play this sound", description: "Plays the selected file through the host's audio output, judged by its own bytes as a WAV or MIDI file, so the author can hear it before choosing. The game's default SoundFont is used for a MIDI file; nothing is written and the field is unchanged.", category: "View",
    enabled: (context) => context.canPreview, run: (context) => context.playPreview() },
  { id: "assetPicker.stopPreview", label: "Stop the sound preview", description: "Stops the sound this picker started. The selected file and the field are unchanged.", category: "View",
    enabled: (context) => context.previewing ? true : "No sound from this picker is playing.", run: (context) => context.stopPreview() },
]);

let viewsMade = 0;

export interface AssetPickerViewProps {
  readonly picker: AssetPicker;
  /** What the field is called, as the title: "Picture". */
  readonly title: string;
  /** Called when the picker closes: chosen with the reference to store, or not chosen (the field is left as it was). */
  readonly onDone: (outcome: PickOutcome) => void;
  /**
   * Read a selected image's bytes for the thumbnail (T-83). Absent where the host cannot show one: the list then stands
   * as it is. This only reads; the picker still changes nothing until the selection is confirmed.
   */
  readonly readImage?: (path: string) => Promise<Uint8Array | null>;
  /**
   * Play a selected audio file inline (T-80). Absent where the field is not an audio field or the host cannot play sound:
   * the picker then offers no preview. This only reads and plays; the selection still changes nothing until confirmed.
   */
  readonly previewAudio?: (path: string) => Promise<AudioPreviewOutcome>;
}

/**
 * The folder-aware asset picker (T-05): the folder's files and sub-folders' files as one list, a confirm that names what
 * it will store, and a way in from outside the project. Cancel, Escape and a dismissed confirmation all leave the field
 * exactly as it was. The list is one tab stop and moves with the arrow keys.
 */
export function AssetPickerView({ picker, title, onDone, readImage, previewAudio }: AssetPickerViewProps) {
  const snapshot = useDocumentSnapshot(picker);
  const [ids] = useState(() => {
    viewsMade += 1;
    return `tkr-picker-${viewsMade}`;
  });
  const [subfolder, setSubfolder] = useState("");
  const [preview, setPreview] = useState<PreviewState>(null);
  const [audioPreview, setAudioPreview] = useState<string | null>(null);
  const [audioMessage, setAudioMessage] = useState<string | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const previewCanvas = useRef<HTMLCanvasElement>(null);
  const focus = useRef(false);
  const previewMade = useRef(0);
  const audioMade = useRef(0);
  const audioStop = useRef<(() => Promise<void>) | null>(null);
  const busy = snapshot.phase === "busy";

  const stopAudio = (): void => {
    audioMade.current += 1;
    const stop = audioStop.current;
    audioStop.current = null;
    setAudioPreview(null);
    if (stop !== null) void stop();
  };

  // Leaving the picker, selecting another file or confirming one stops this picker's own preview and nothing else.
  useEffect(() => () => {
    audioMade.current += 1;
    const stop = audioStop.current;
    audioStop.current = null;
    if (stop !== null) void stop();
  }, []);

  // The keyboard starts in the dialog: the list while the folder is read, then its current file, or Cancel when there is
  // none. It also comes back here after a question or the system's file dialog, whose busy state disables the buttons.
  const [listed, setListed] = useState(false);
  useLayoutEffect(() => { list.current?.focus(); }, []);
  useEffect(() => {
    let current = true;
    const done = (): void => { if (current) setListed(true); };
    void picker.refresh().then(done, done);
    return () => { current = false; };
  }, [picker]);
  useLayoutEffect(() => {
    const options = list.current;
    const dialog = options?.parentElement;
    if (!listed || busy || options === null || dialog === null || dialog === undefined) return;
    const focused = options.ownerDocument.activeElement;
    if (focused !== options && dialog.contains(focused)) return;
    (options.querySelector<HTMLElement>('[tabindex="0"]') ?? dialog.querySelector<HTMLElement>(".tkr-picker-cancel"))?.focus();
  }, [listed, busy]);
  useEffect(() => {
    if (!focus.current) return;
    focus.current = false;
    list.current?.querySelector<HTMLElement>('[tabindex="0"]')?.focus();
  });

  const finish = (outcome: Promise<PickOutcome>): void => {
    void outcome.then((result) => {
      if (picker.getSnapshot().phase === "closed") onDone(result);
    });
  };
  const candidates = snapshot.candidates;
  const active = candidates.find((candidate) => candidate.reference === snapshot.selected) ?? candidates[0] ?? null;

  // A preview belongs to one selection: choosing another file stops this picker's sound and clears its message.
  useEffect(() => {
    stopAudio();
    setAudioMessage(null);
  }, [snapshot.selected]);

  const playPreview = (): void => {
    const candidate = active;
    if (candidate === null || previewAudio === undefined) return;
    stopAudio();
    const mine = audioMade.current;
    setAudioMessage(null);
    setAudioPreview(candidate.path);
    void previewAudio(candidate.path).then((outcome) => {
      if (mine !== audioMade.current) {
        // The selection changed or the picker closed while the sound was starting; it must not outlive this view.
        if (outcome.ok) void outcome.stop();
        return;
      }
      if (!outcome.ok) {
        setAudioPreview(null);
        setAudioMessage(outcome.message);
        return;
      }
      audioStop.current = outcome.stop;
    }).catch(() => {
      if (mine !== audioMade.current) return;
      setAudioPreview(null);
      setAudioMessage("The sound could not be played in this host.");
    });
  };

  // A selected image shows a thumbnail drawn from the engine's own decode (T-83). A quick move to another file cannot
  // leave the earlier picture under the new name: each read has a generation and a stale answer is dropped.
  useEffect(() => {
    const mine = ++previewMade.current;
    const candidate = candidates.find((entry) => entry.reference === snapshot.selected) ?? null;
    if (candidate === null || !isViewableImagePath(candidate.path) || readImage === undefined) {
      setPreview(null);
      return;
    }
    setPreview({ phase: "loading", path: candidate.path });
    void readImage(candidate.path).then((bytes) => {
      if (mine !== previewMade.current) return;
      if (bytes === null) {
        setPreview({ phase: "failed", path: candidate.path, message: "This file could not be read for a thumbnail." });
        return;
      }
      setPreview({ phase: "ready", path: candidate.path, bytes: bytes.length, view: decodeImageView(bytes, candidate.path) });
    });
  }, [candidates, snapshot.selected, readImage]);

  useLayoutEffect(() => {
    if (preview === null || preview.phase !== "ready" || preview.view.kind === "unreadable") return;
    const target = previewCanvas.current;
    const first = preview.view.frames[0];
    if (target === null || first === undefined) return;
    const thumbnail = thumbnailPixels(first.rgba, preview.view.width, preview.view.height);
    if (thumbnail.width === 0) return;
    target.width = thumbnail.width;
    target.height = thumbnail.height;
    const context = target.getContext("2d");
    if (context === null || typeof ImageData === "undefined") return;
    try {
      context.putImageData(new ImageData(new Uint8ClampedArray(thumbnail.rgba), thumbnail.width, thumbnail.height), 0, 0);
    } catch {
      // A host without canvas simply has no thumbnail; the selected file is still shown by name.
    }
  }, [preview]);
  const move = (to: number): void => {
    const target = candidates[Math.max(0, Math.min(candidates.length - 1, to))];
    if (target === undefined) return;
    focus.current = true;
    picker.select(target.reference);
  };

  const canPreview: true | string = previewAudio === undefined
    ? "This field has no sound preview."
    : busy
      ? "The picker is busy."
      : active === null
        ? "Select a file first."
        : true;
  const commands = useEditorCommands(ASSET_PICKER_COMMANDS, {
    canUse: !busy && snapshot.selected !== null,
    canPickOutside: !busy && snapshot.outsideUnavailable === null,
    busy,
    canPreview,
    previewing: audioPreview !== null,
    use: () => finish(picker.confirm()),
    pickOutside: () => finish(picker.pickOutside(subfolder)),
    cancel: () => onDone(picker.cancel()),
    playPreview,
    stopPreview: stopAudio,
  });
  return (
    <CommandScope commands={commands} as="section"
      class="tkr-picker"
      aria-label={title}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !busy) {
          event.preventDefault();
          onDone(picker.cancel());
        } else if (event.currentTarget instanceof Element) trapTab(event, event.currentTarget);
      }}
    >
      <h2 class="tkr-picker-heading">{title}</h2>
      <p class="tkr-picker-folder">Files in {snapshot.folder}, including its folders</p>
      <div ref={list} class="tkr-picker-list" role="listbox" tabIndex={-1} aria-label={`Files in ${snapshot.folder}`}>
        {candidates.map((candidate, index) => (
          <div
            key={candidate.reference}
            role="option"
            class={candidate.reference === snapshot.selected ? "tkr-picker-option tkr-picker-option-selected" : "tkr-picker-option"}
            tabIndex={candidate.reference === active?.reference ? 0 : -1}
            aria-selected={candidate.reference === snapshot.selected}
            data-editor-commands="exclude"
            onClick={() => picker.select(candidate.reference)}
            onDblClick={() => { picker.select(candidate.reference); finish(picker.confirm()); }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") { event.preventDefault(); move(index + 1); }
              else if (event.key === "ArrowUp") { event.preventDefault(); move(index - 1); }
              else if (event.key === "Home") { event.preventDefault(); move(0); }
              else if (event.key === "End") { event.preventDefault(); move(candidates.length - 1); }
              else if (event.key === " ") { event.preventDefault(); picker.select(candidate.reference); }
              else if (event.key === "Enter") { event.preventDefault(); picker.select(candidate.reference); finish(picker.confirm()); }
            }}
          >
            {candidate.reference}
          </div>
        ))}
      </div>
      {candidates.length === 0 && snapshot.failures.length === 0 ? <p class="tkr-picker-empty" role="status">There are no matching files in this folder yet.</p> : null}
      {preview === null ? null : (
        <div class="tkr-picker-preview" aria-live="polite">
          {preview.phase === "loading" ? <p class="tkr-picker-preview-state" role="status">Reading a preview of {preview.path}…</p> : null}
          {preview.phase === "failed" ? <p class="tkr-picker-preview-state" role="status">{preview.message}</p> : null}
          {preview.phase === "ready" && preview.view.kind === "unreadable" ? (
            <p class="tkr-picker-preview-state" role="status">{preview.path} ({formatFileSize(preview.bytes)}) cannot be shown: {preview.view.reason}</p>
          ) : null}
          {preview.phase === "ready" && preview.view.kind !== "unreadable" ? (
            <>
              <canvas ref={previewCanvas} class="tkr-picker-preview-canvas" role="img" aria-label={`Preview of ${preview.path}`} />
              <p class="tkr-picker-preview-state">{preview.view.width} × {preview.view.height} pixels · {formatFileSize(preview.bytes)}</p>
            </>
          ) : null}
        </div>
      )}
      {previewAudio === undefined || active === null ? null : (
        <div class="tkr-picker-audio-preview" aria-live="polite">
          <CommandButton command="assetPicker.playPreview" class="tkr-picker-play">Play {active.name}</CommandButton>
          <CommandButton command="assetPicker.stopPreview" class="tkr-picker-stop-preview">Stop</CommandButton>
          {audioMessage !== null
            ? <p class="tkr-picker-preview-state" role="status">{audioMessage}</p>
            : audioPreview !== null ? <p class="tkr-picker-preview-state" role="status">Playing {audioPreview}…</p> : null}
        </div>
      )}
      <div class="tkr-picker-actions">
        <CommandButton command="assetPicker.use" class="tkr-picker-use">
          Use{snapshot.selected === null ? "" : ` ${snapshot.selected}`}…
        </CommandButton>
        <label for={`${ids}-sub`}>Folder inside {snapshot.folder} for a copied file (optional)</label>
        <input id={`${ids}-sub`} type="text" value={subfolder} disabled={busy || snapshot.outsideUnavailable !== null} onInput={(event) => setSubfolder(event.currentTarget.value)} />
        <CommandButton
          command="assetPicker.pickOutside"
          class="tkr-picker-outside"
          aria-describedby={snapshot.outsideUnavailable === null ? undefined : `${ids}-why`}
        >
          Choose a file from outside the project…
        </CommandButton>
        <CommandButton command="assetPicker.cancel" class="tkr-picker-cancel">Cancel</CommandButton>
      </div>
      {snapshot.outsideUnavailable === null ? null : <p id={`${ids}-why`} class="tkr-picker-host-note" role="note">{snapshot.outsideUnavailable}</p>}
      {snapshot.message === null ? null : <p class="tkr-picker-message" role="alert">{snapshot.message}</p>}
    </CommandScope>
  );
}

type PreviewState =
  | null
  | { readonly phase: "loading"; readonly path: string }
  | { readonly phase: "failed"; readonly path: string; readonly message: string }
  | { readonly phase: "ready"; readonly path: string; readonly bytes: number; readonly view: ImageView };
