import { createCommandRegistry, type BattleBackgroundCommand, type BattleBackgroundDocumentSnapshot, type CommandRegistry } from "@tk-reawakened/editor-model";
import { useLayoutEffect, useMemo } from "preact/hooks";
import type { JSX } from "preact";
import { LinkRow, SaveBar, useBattleDataForm, useLinkedFile, type BattleDataFormProps, type LinkedFile } from "./battle-data-form.tsx";
import type { AuditionPanel } from "./board-audition.ts";
import type { ViewDocument } from "./mount.ts";
import { CommandButton, CommandProvider } from "./command-scope.tsx";
import { useDocumentSnapshot } from "./use-document.ts";

export type BattleBackgroundViewDocument = ViewDocument<BattleBackgroundDocumentSnapshot, BattleBackgroundCommand>;
export type BattleBackgroundViewProps = BattleDataFormProps<BattleBackgroundDocumentSnapshot, BattleBackgroundCommand> & { readonly audition?: AuditionPanel };
const Link = LinkRow<BattleBackgroundCommand>;
const Bar = SaveBar<BattleBackgroundCommand>;
const IMAGE_EXTENSIONS = [".tbm", ".bmp", ".png", ".jpg", ".jpeg", ".gif"];
/**
 * The fight-background fields offer the two sounds the battle path has always named. A compressed file under another
 * name still appears when its own bytes are a WAV or MIDI header (the `audio` content rule); it never appears merely
 * because its extension is an admitted compressed format. The audition and player surfaces opt in to those formats,
 * this picker does not (story 14.16).
 */
const BATTLE_AUDIO_EXTENSIONS = [".wav", ".mid", ".midi"];

const BATTLE_BACKGROUND_AUDITION_IDS = [
  ["battle-background.audition.play.music", "Play battle music"],
  ["battle-background.audition.play.selectSound", "Play menu cursor sound"],
  ["battle-background.audition.play.chooseSound", "Play menu choice sound"],
  ["battle-background.audition.play.readySound", "Play fighter ready sound"],
  ["battle-background.audition.play.cantDoSound", "Play action unavailable sound"],
] as const;

/**
 * The audition commands, under the ids the host registers. A button is drawn from these; running one asks the host's
 * audition port, so one action keeps one command id in the pane, the palette and the host menu.
 */
function auditionCommands(panel: AuditionPanel, enabled = true): CommandRegistry {
  const definitions = [["battle-background.audition.stop", "Stop fight-background audition"], ...BATTLE_BACKGROUND_AUDITION_IDS] as const;
  return createCommandRegistry(definitions.map(([id, label]) => ({
    id, label, category: "Run" as const,
    ...(enabled ? {} : { disabled: true, disabledReason: "The stored file is not in this project, or more than one file matches it." }),
    run: () => { void panel.commands.execute(id); },
  })));
}

export function BattleBackgroundView(props: BattleBackgroundViewProps): JSX.Element {
  useLayoutEffect(() => {
    const audition = props.audition;
    return () => {
      audition?.controls.dispose();
      audition?.onDispose?.();
    };
  }, [props.audition]);
  const form = useBattleDataForm(props, "fight background", (latest, edit) => edit.type !== "hold-field-text" && latest[edit.field] === edit.value);
  const { snapshot } = form;
  const { fs, pickAsset, open, canOpen, layout } = props;
  const navigation = { ...(pickAsset === undefined ? {} : { pickAsset }), ...(open === undefined ? {} : { open }), ...(canOpen === undefined ? {} : { canOpen }), ...(layout === undefined ? {} : { layout }) };
  const identity = snapshot.identity;
  const image = useLinkedFile(fs, identity.projectId, identity.path, "bitmaps", snapshot.image, IMAGE_EXTENSIONS, "exact", layout);
  const music = useLinkedFile(fs, identity.projectId, identity.path, "media", snapshot.music, BATTLE_AUDIO_EXTENSIONS, "exact", layout);
  const select = useLinkedFile(fs, identity.projectId, identity.path, "media", snapshot.selectSound, BATTLE_AUDIO_EXTENSIONS, "exact", layout);
  const choose = useLinkedFile(fs, identity.projectId, identity.path, "media", snapshot.chooseSound, BATTLE_AUDIO_EXTENSIONS, "exact", layout);
  const ready = useLinkedFile(fs, identity.projectId, identity.path, "media", snapshot.readySound, BATTLE_AUDIO_EXTENSIONS, "exact", layout);
  const cantDo = useLinkedFile(fs, identity.projectId, identity.path, "media", snapshot.cantDoSound, BATTLE_AUDIO_EXTENSIONS, "exact", layout);
  const field = (id: "image" | "music" | "selectSound" | "chooseSound" | "readySound" | "cantDoSound", label: string, value: string, kind: "bitmaps" | "media", extensions: readonly string[], linked: typeof image): JSX.Element => <Link
    form={form} id={id} label={label} value={value} kind={kind} extensions={extensions} navigation={navigation} linked={linked}
    {...(kind === "media" ? { content: "audio" as const } : {})}
    command={(next) => ({ type: "set-battle-background-text", field: id, value: next })}
  />;
  const body = <main class="tkr-battle-data-editor" aria-label="Fight background" onFocusCapture={() => props.audition?.onFocus?.()} onPointerDownCapture={() => props.audition?.onFocus?.()}>
    <header><h1>Fight background</h1></header>
    <Bar form={form} capabilities={props.capabilities} />
    {props.audition !== undefined && <CommandButton command="battle-background.audition.stop">Stop battle-background audition</CommandButton>}
    {field("image", "Background picture", snapshot.image, "bitmaps", IMAGE_EXTENSIONS, image)}
    {field("music", "Battle music", snapshot.music, "media", BATTLE_AUDIO_EXTENSIONS, music)}
    {snapshot.music !== "" && props.audition !== undefined && <AudioAudition panel={props.audition} field="music" linked={music} label="Battle music" />}
    {field("selectSound", "Menu cursor sound", snapshot.selectSound, "media", BATTLE_AUDIO_EXTENSIONS, select)}
    {snapshot.selectSound !== "" && props.audition !== undefined && <AudioAudition panel={props.audition} field="selectSound" linked={select} label="Menu cursor sound" />}
    {field("chooseSound", "Menu choice sound", snapshot.chooseSound, "media", BATTLE_AUDIO_EXTENSIONS, choose)}
    {snapshot.chooseSound !== "" && props.audition !== undefined && <AudioAudition panel={props.audition} field="chooseSound" linked={choose} label="Menu choice sound" />}
    {field("readySound", "Fighter ready sound", snapshot.readySound, "media", BATTLE_AUDIO_EXTENSIONS, ready)}
    {snapshot.readySound !== "" && props.audition !== undefined && <AudioAudition panel={props.audition} field="readySound" linked={ready} label="Fighter ready sound" />}
    {field("cantDoSound", "Action unavailable sound", snapshot.cantDoSound, "media", BATTLE_AUDIO_EXTENSIONS, cantDo)}
    {snapshot.cantDoSound !== "" && props.audition !== undefined && <AudioAudition panel={props.audition} field="cantDoSound" linked={cantDo} label="Action unavailable sound" />}
    {props.audition === undefined && <p role="status">Audio audition is unavailable in this host. The stored references are unchanged.</p>}
    {snapshot.residueBytes > 0 && <p role="status">{snapshot.residueBytes} byte(s) after the last sound are kept exactly as they are.</p>}
  </main>;
  return props.audition === undefined ? body : <CommandProvider commands={auditionCommands(props.audition)}>{body}</CommandProvider>;
}

function AudioAudition({ panel, field: cue, linked, label }: { readonly panel: AuditionPanel; readonly field: "music" | "selectSound" | "chooseSound" | "readySound" | "cantDoSound"; readonly linked: LinkedFile; readonly label: string }): JSX.Element {
  const state = useDocumentSnapshot(panel.controls);
  return <CommandProvider commands={auditionCommands(panel, linked.state === "found")}>
    <div class="tkr-board-audition" role="group" aria-label={`${label} audition`}>
      <CommandButton command={`battle-background.audition.play.${cue}`}>Play {label.toLowerCase()}</CommandButton>
      <CommandButton command="battle-background.audition.stop">Stop</CommandButton>
      <label><input type="checkbox" checked={state.loop} onChange={() => panel.commands.execute("battle-background.audition.loop")} />Loop playback</label>
      {state.note === null ? null : <p role="alert">{state.note}</p>}
    </div>
  </CommandProvider>;
}
