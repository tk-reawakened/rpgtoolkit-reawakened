import { foldPath, stripTypeFolder } from "@tk-reawakened/core";
import { audioBankProblemOf, audioPlayerName } from "./audio-player.ts";
import { linkFor, type ProjectLayout } from "./reserved-folders.ts";
import type { MainDocument } from "./main-document.ts";

/**
 * Making an opened SoundFont the game's default (`defaultSoundFont` in the main file's TKR audio-settings block;
 * `docs/spec/engine/audio-media.md#soundfont-layers`, the author layer; editor-features T-80). The bank is referenced
 * from the owning game's Media folder, exactly as every other asset reference is, and the change is one ordinary
 * `apply-settings` edit of the game-settings document: it is undoable, and it reaches disk only when that document is
 * saved. The bank file itself is never written.
 *
 * This is the whole decision, free of I/O, so a host only opens the document and reports the outcome. `already-default`
 * and `not-applied` both mean nothing was written.
 */
export type GameSoundFontOutcome =
  | {
    readonly status: "applied";
    /** What the game file now stores: the bank's path inside its Media folder, with `\` separators. */
    readonly reference: string;
    readonly editId: string;
    readonly message: string;
  }
  | { readonly status: "already-default"; readonly message: string }
  | { readonly status: "not-applied"; readonly message: string };

/**
 * Make `path` the default SoundFont of the game that owns it, as one undoable settings edit. `bytes` are the bank file's
 * own bytes, so validity is judged by the RIFF `sfbk` container and not by the name. A file outside the game's Media
 * folder, an invalid bank, an unchanged setting and a read-only document each change nothing and say why.
 */
export function applyGameSoundFont(document: MainDocument, layout: ProjectLayout, path: string, bytes: Uint8Array): GameSoundFontOutcome {
  const name = audioPlayerName(path);
  const problem = audioBankProblemOf(path, bytes, null);
  if (problem !== null) return { status: "not-applied", message: problem };
  const link = linkFor(layout, "media", path);
  if (!link.inside) {
    return {
      status: "not-applied",
      message: `"${name}" is not in this game's Media folder, so the game file cannot reference it. Copy it into Media first.`,
    };
  }
  const current = document.getSnapshot().settings.defaultSoundFont;
  // The stored reference may carry the folder prefix or different case; the player tolerates both, so an equal bank is
  // already the default and must not be written again.
  if (current !== null && current !== ""
    && foldPath(stripTypeFolder("media", current)) === foldPath(stripTypeFolder("media", link.reference))) {
    return { status: "already-default", message: `"${name}" is already the game's default SoundFont.` };
  }
  const result = document.apply({ type: "apply-settings", changes: { defaultSoundFont: link.reference } });
  if (!result.ok) return { status: "not-applied", message: result.rejection.message };
  return {
    status: "applied",
    reference: link.reference,
    editId: result.editId,
    message: `"${name}" is now the game's default SoundFont in the main game file. It is an unsaved edit: Undo returns the previous default, and saving that file keeps it.`,
  };
}
