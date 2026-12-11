import type { BoardProperties } from "@tk-reawakened/core";
import { extensionOf } from "./kinds.ts";

/**
 * Board settings, images and atmosphere (story 30.6, `docs/spec/editor/board-settings.md`). The board shelf edits the
 * stored board-level fields with the canvas in view. This module is the one place that decides which background image
 * kinds a settings edit may store, which values it may store, and which board versions may be edited at all. It reads
 * plain properties only: no host, I/O or DOM, so every host reaches the same verdict.
 */

/** The stored appearance fields a settings draft previews on the board canvas. */
export type BoardSettingsAppearance = Pick<BoardProperties, "backgroundImage" | "backgroundDrawType" | "backgroundColour" | "backgroundMusic" | "ambient">;

/** The previewable part of a board's properties, for both the draft and the stored values it is compared with. */
export function boardSettingsAppearance(properties: BoardProperties): BoardSettingsAppearance {
  const { backgroundImage, backgroundDrawType, backgroundColour, backgroundMusic, ambient } = properties;
  return { backgroundImage, backgroundDrawType, backgroundColour, backgroundMusic, ambient };
}

/** The picture kinds a background image may name. A `.tbm` is a tile bitmap, not a picture (`docs/spec/formats/images.md`). */
export const BOARD_PICTURE_EXTENSIONS = [".png", ".bmp", ".gif", ".jpg", ".jpeg"] as const;

/** The oldest board minor whose settings this editor edits in place: the vector layout. */
export const BOARD_SETTINGS_MIN_MINOR = 4;

export type BoardPictureKind = "empty" | "picture" | "tile-bitmap" | "wrong-kind";

/** What kind of file a background image reference names, by its extension. Empty means no background. */
export function boardPictureKind(reference: string): BoardPictureKind {
  const path = reference.trim();
  if (path === "") return "empty";
  const extension = extensionOf(path);
  if (extension === ".tbm") return "tile-bitmap";
  return (BOARD_PICTURE_EXTENSIONS as readonly string[]).includes(extension) ? "picture" : "wrong-kind";
}

/** Whether this board's settings may be edited, or the sentence saying why they may not. */
export function boardSettingsEditable(minor: number): true | string {
  if (Number.isInteger(minor) && minor >= BOARD_SETTINGS_MIN_MINOR) return true;
  return `This board is the older minor ${minor} layout. Upgrade it to the vector layout before editing its settings.`;
}

export type BoardSettingsField = "minor" | "backgroundImage" | "backgroundDrawType" | "backgroundColour" | "ambient" | "battleSkill";
export type BoardSettingsProblemCode =
  | "unsupported-version"
  | "wrong-image-kind"
  | "missing-image"
  | "unsupported-image-type"
  | "out-of-range"
  | "not-a-whole-number";

/** One reason a settings edit is refused. `field` names the control to mark; `message` is safe to show. */
export interface BoardSettingsProblem {
  readonly field: BoardSettingsField;
  readonly code: BoardSettingsProblemCode;
  readonly message: string;
}

export interface BoardSettingsCheck {
  /** The minor version the board was opened at and is saved at. */
  readonly minor: number;
  /**
   * Whether the project holds this background image. Omit it when the host cannot list `Bitmap/`; the reference is then
   * reported as unverified by the view rather than refused here.
   */
  readonly imageExists?: (reference: string) => boolean;
}

/** Every reason `properties` cannot be stored as a settings edit, in control order. Empty means it can. */
export function validateBoardSettings(properties: BoardProperties, check: BoardSettingsCheck): readonly BoardSettingsProblem[] {
  const problems: BoardSettingsProblem[] = [];
  const editable = boardSettingsEditable(check.minor);
  if (editable !== true) problems.push({ field: "minor", code: "unsupported-version", message: editable });

  const reference = properties.backgroundImage.trim();
  const kind = boardPictureKind(reference);
  if (kind === "tile-bitmap") {
    problems.push({
      field: "backgroundImage",
      code: "wrong-image-kind",
      message: "A tile bitmap (.tbm) is not a picture: choose a .png, .bmp, .gif, .jpg or .jpeg, or clear the background image.",
    });
  } else if (kind === "wrong-kind") {
    problems.push({
      field: "backgroundImage",
      code: "wrong-image-kind",
      message: "A background image must be a picture (.png, .bmp, .gif, .jpg or .jpeg).",
    });
  } else if (kind === "picture" && check.imageExists !== undefined && !check.imageExists(reference)) {
    problems.push({
      field: "backgroundImage",
      code: "missing-image",
      message: `${reference} is not in this project's Bitmap folder. Choose the file, or clear the background image.`,
    });
  }

  if (!Number.isInteger(properties.backgroundDrawType) || properties.backgroundDrawType < 0 || properties.backgroundDrawType > 2) {
    problems.push({
      field: "backgroundDrawType",
      code: kind === "empty" ? "out-of-range" : "unsupported-image-type",
      message: "The background image type is 0 normal, 1 parallax or 2 stretch.",
    });
  }

  const colour = properties.backgroundColour;
  for (const [field, channel] of [["Red", colour.r], ["Green", colour.g], ["Blue", colour.b]] as const) {
    if (!Number.isInteger(channel) || channel < 0 || channel > 255) {
      problems.push({
        field: "backgroundColour",
        code: Number.isInteger(channel) ? "out-of-range" : "not-a-whole-number",
        message: `Background colour ${field.toLowerCase()} is a whole number from 0 to 255.`,
      });
    }
  }

  const ambient = properties.ambient;
  for (const [field, channel] of [["Red", ambient.r], ["Green", ambient.g], ["Blue", ambient.b]] as const) {
    if (!Number.isInteger(channel) || channel < -255 || channel > 255) {
      problems.push({
        field: "ambient",
        code: Number.isInteger(channel) ? "out-of-range" : "not-a-whole-number",
        message: `Ambient ${field.toLowerCase()} is a whole number from −255 to 255.`,
      });
    }
  }

  if (!Number.isInteger(properties.battleSkill) || properties.battleSkill < -32768 || properties.battleSkill > 32767) {
    problems.push({
      field: "battleSkill",
      code: Number.isInteger(properties.battleSkill) ? "out-of-range" : "not-a-whole-number",
      message: "Battle skill is a whole number the board file can store (−32768 to 32767).",
    });
  }

  return problems;
}
