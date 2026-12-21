import { describeLinkedStatusEffect, type SpecialMoveCommand, type SpecialMoveDocumentSnapshot } from "@tk-reawakened/editor-model";
import type { JSX } from "preact";
import { FlagRow, LinesRow, LinkRow, NumberRow, SaveBar, TextRow, useBattleDataForm, useLinkedFile, type BattleDataFormProps } from "./battle-data-form.tsx";
import { DocumentHeader, documentFileName } from "./document-header.tsx";
import type { ViewDocument } from "./mount.ts";

export type SpecialMoveViewDocument = ViewDocument<SpecialMoveDocumentSnapshot, SpecialMoveCommand>;
export type SpecialMoveViewProps = BattleDataFormProps<SpecialMoveDocumentSnapshot, SpecialMoveCommand>;

// The rows are generic in the command type; binding it here keeps each command's literal fields exact.
const Text = TextRow<SpecialMoveCommand>;
const Lines = LinesRow<SpecialMoveCommand>;
const Amount = NumberRow<SpecialMoveCommand>;
const Flag = FlagRow<SpecialMoveCommand>;
const Link = LinkRow<SpecialMoveCommand>;
const Bar = SaveBar<SpecialMoveCommand>;


/**
 * The special move editor (story 13.10, T-57; `docs/editor-features.md#special-move-status-effect-editors`). One form of
 * every stored field. The usable boxes are ticked exactly when the stored byte is 0; the encoding stays in a disclosure.
 * The status effect, animation and program are references to files in the project, each
 * with Choose and Open, and the status effect's own numbers are shown from its saved file.
 */
export function SpecialMoveView(props: SpecialMoveViewProps): JSX.Element {
  const form = useBattleDataForm(props, "special move", (latest, edit) => edit.type === "hold-field-text" ? false : edit.type === "set-special-move-usable"
    ? (edit.context === "battle" ? latest.usableInBattle : latest.usableFromMenu) === edit.usable
    : latest[edit.field] === edit.value);
  const { snapshot } = form;
  const { fs, pickAsset, open, canOpen, capabilities } = props;
  const navigation = { ...(pickAsset === undefined ? {} : { pickAsset }), ...(open === undefined ? {} : { open }), ...(canOpen === undefined ? {} : { canOpen }) };
  const { projectId, path } = snapshot.identity;
  const statusFile = useLinkedFile(fs, projectId, path, "statusEffects", snapshot.statusEffect, [".ste"], "status-effect");
  const animationFile = useLinkedFile(fs, projectId, path, "animations", snapshot.animation, [".anm"], "exact");
  const programFile = useLinkedFile(fs, projectId, path, "programs", snapshot.program, [".prg"], "exact");
  const linkedStatus = statusFile.state === "found" ? describeLinkedStatusEffect(statusFile.bytes, statusFile.path) : null;
  // The character editor's document shape (owner, 2026-12-16): the shared header, then unboxed sections.
  return <main class="tkr-battle-data-editor" aria-label="Special move">
    <DocumentHeader class="tkr-battle-data-header" icon="move" trail={["Special moves", documentFileName(path)]} title={snapshot.name.trim() === "" ? "Untitled special move" : snapshot.name} />
    <div class="tkr-battle-data-body">
    <Bar form={form} capabilities={capabilities} />
    <fieldset class="tkr-battle-data-identity">
      <legend>Move</legend>
      <Text form={form} id="name" label="Name" value={snapshot.name} command={(value) => ({ type: "set-special-move-text", field: "name", value })} />
      <Lines form={form} id="description" label="Description" value={snapshot.description} hint="Line breaks are kept as the file stores them." command={(value) => ({ type: "set-special-move-text", field: "description", value })} />
    </fieldset>
    <fieldset class="tkr-battle-data-grid">
      <legend>Combat effects</legend>
      <Amount form={form} id="damage" label="Damage (FP)" value={snapshot.damage} hint={snapshot.damage < 0 ? `Heals ${-snapshot.damage} HP` : `Deals ${snapshot.damage} damage`} command={(value) => ({ type: "set-special-move-amount", field: "damage", value })} />
      <Amount form={form} id="smpCost" label="User SMP cost" value={snapshot.smpCost} hint={snapshot.smpCost < 0 ? `Restores ${-snapshot.smpCost} SMP` : `Uses ${snapshot.smpCost} SMP`} command={(value) => ({ type: "set-special-move-amount", field: "smpCost", value })} />
      <Amount form={form} id="targetSmpDrain" label="Target SMP drain" value={snapshot.targetSmpDrain} hint={snapshot.targetSmpDrain < 0 ? `Restores ${-snapshot.targetSmpDrain} SMP` : `Drains ${snapshot.targetSmpDrain} SMP`} command={(value) => ({ type: "set-special-move-amount", field: "targetSmpDrain", value })} />
      <p>Negatives restore points</p>
    </fieldset>
    <fieldset class="tkr-battle-data-grid">
      <legend>Use contexts</legend>
      <Flag form={form} label="Usable in battle" checked={snapshot.usableInBattle} command={(usable) => ({ type: "set-special-move-usable", context: "battle", usable })} />
      <Flag form={form} label="Usable from menu" checked={snapshot.usableFromMenu} command={(usable) => ({ type: "set-special-move-usable", context: "menu", usable })} />
      <details>
        <summary>Stored flags</summary>
        <p>Zero enables use.</p>
        <p>Battle: {snapshot.battleByte} · Menu: {snapshot.menuByte}</p>
      </details>
    </fieldset>
    <Link form={form} id="statusEffect" label="Status effect" value={snapshot.statusEffect} hint="A .ste file in the project, applied to the target." kind="statusEffects" extensions={[".ste"]} navigation={navigation} linked={statusFile} command={(value) => ({ type: "set-special-move-text", field: "statusEffect", value })}>
      {linkedStatus === null ? null : linkedStatus.ok
        ? <p role="status">{linkedStatus.text} Open it to change these numbers; it keeps its own undo history.</p>
        : <p role="status">{linkedStatus.message}</p>}
    </Link>
    <Link form={form} id="animation" label="Animation" value={snapshot.animation} hint="An .anm file in the project, played when the move is used." kind="animations" extensions={[".anm"]} navigation={navigation} linked={animationFile} command={(value) => ({ type: "set-special-move-text", field: "animation", value })} />
    <Link form={form} id="program" label="Program" value={snapshot.program} hint="A .prg file in the project, run when the move is used." kind="programs" extensions={[".prg"]} navigation={navigation} linked={programFile} command={(value) => ({ type: "set-special-move-text", field: "program", value })} />
    {snapshot.residueBytes > 0 && <p role="status">{snapshot.residueBytes} byte(s) after the last field are kept exactly as they are.</p>}
    </div>
  </main>;
}
