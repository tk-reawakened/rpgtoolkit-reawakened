/** Deterministic message-window, text and modal state (E-55/E-60). */

import type { DrawCommand, FontRef, Rgb } from "../../ports/draw.ts";
import type { AccessibilityRole } from "../../ports/accessibility.ts";
import type { SurfaceId } from "../../ports/keys.ts";

export const UI_SCHEMA_VERSION = 11;

export type UiFocusScale = "1x" | "1.5x" | "2x";
export type UiContrast = "default" | "high";

export type UiPreferences = {
  readonly reduceMotion: boolean;
  readonly musicVolume: number;
  readonly largeCursor: boolean;
  readonly focusScale: UiFocusScale;
  readonly contrast: UiContrast;
};

export const DEFAULT_UI_PREFERENCES: UiPreferences = Object.freeze({
  reduceMotion: false,
  musicVolume: 100,
  largeCursor: false,
  focusScale: "1x",
  contrast: "default",
});

export function createUiPreferences(): UiPreferences {
  return { ...DEFAULT_UI_PREFERENCES };
}

const UI_PREFERENCE_KEYS = ["reduceMotion", "musicVolume", "largeCursor", "focusScale", "contrast"] as const;

export function validateUiPreferences(value: unknown): string | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return "the snapshot's UI preferences must be an object";
  }
  const record = value as Record<string, unknown>;
  for (const key of UI_PREFERENCE_KEYS) {
    if (!Object.hasOwn(record, key)) return `the snapshot's UI preferences.${key} is missing`;
  }
  for (const key of Object.keys(record)) {
    if (!(UI_PREFERENCE_KEYS as readonly string[]).includes(key)) {
      return `the snapshot's UI preferences.${key} is unexpected`;
    }
  }
  if (typeof record.reduceMotion !== "boolean") return "the snapshot's UI preferences.reduceMotion must be a boolean";
  if (typeof record.musicVolume !== "number" || !Number.isSafeInteger(record.musicVolume) || record.musicVolume < 0 || record.musicVolume > 100) {
    return "the snapshot's UI preferences.musicVolume must be a safe integer from 0 to 100";
  }
  if (typeof record.largeCursor !== "boolean") return "the snapshot's UI preferences.largeCursor must be a boolean";
  if (record.focusScale !== "1x" && record.focusScale !== "1.5x" && record.focusScale !== "2x") {
    return 'the snapshot\'s UI preferences.focusScale must be "1x", "1.5x", or "2x"';
  }
  if (record.contrast !== "default" && record.contrast !== "high") {
    return 'the snapshot\'s UI preferences.contrast must be "default" or "high"';
  }
  return null;
}
export type UiTextDraw = {
  readonly x: number;
  readonly y: number;
  readonly cell: boolean;
  readonly text: string;
  readonly font: FontRef;
  readonly rgb: Rgb;
  readonly underline: boolean;
};

export type UiMessageWindow = {
  readonly visible: boolean;
  readonly text: string;
  readonly color: Rgb;
  readonly background: Rgb;
  readonly graphic: string;
  readonly translucency: number;
};

export type UiModal = {
  readonly modalId: number;
  readonly kind: "prompt" | "msgbox";
  readonly text: string;
  readonly title: string;
  readonly style: number;
  readonly textColor: Rgb;
  readonly background: Rgb;
  readonly graphic: string;
  readonly selected: number;
  readonly result: number | string | null;
};

export type UiCursorPoint = {
  readonly x: number;
  readonly y: number;
};

export type UiCursorMap = {
  readonly id: number;
  readonly points: UiCursorPoint[];
  readonly selected: number;
};

export type UiCursorImage = {
  readonly asset: string;
  readonly x: number;
  readonly y: number;
  readonly hotspotX: number;
  readonly hotspotY: number;
  readonly transparent: Rgb;
  readonly width: number;
  readonly height: number;
};

export type UiCursorHand = {
  readonly asset: string;
  readonly stretch: boolean;
  readonly width: number;
  readonly height: number;
};

export type UiButton = {
  readonly slot: number;
  readonly asset: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
};

export type UiSurfaceRole = "menu" | "list" | "dialog" | "surface";

export type UiSurfaceBounds = {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
};

export type UiActionItem = {
  readonly id: string;
  readonly label: string;
  readonly value: string | null;
  readonly enabled: boolean;
  readonly role: "menuitem" | "button" | "listitem" | "text";
  readonly bounds: UiSurfaceBounds;
  readonly action?: string;
};

export type UiActionSurface = {
  readonly id: string;
  readonly owner: number;
  readonly role: UiSurfaceRole;
  readonly bounds: UiSurfaceBounds;
  readonly items: UiActionItem[];
  readonly selection: number;
  readonly publishedTick: number;
};

export type UiSurfaceBuilder = {
  readonly owner: number;
  readonly id: string;
  readonly role: UiSurfaceRole;
  readonly bounds: UiSurfaceBounds;
  readonly items: UiActionItem[];
  readonly invalid: boolean;
  readonly openedTick: number;
};

export type UiActionClaim = { readonly surfaceId: string; readonly owner: number; readonly itemId: string; readonly index: number; readonly action: string | null; readonly inputSeq: number | null; readonly cancelled: boolean; };

export type UiA11yRoleOverride = {
  readonly role: AccessibilityRole | "hidden";
  readonly label: string | null;
};

export type UiA11yAnnouncement = {
  readonly politeness: "polite" | "assertive";
  readonly text: string;
};

export type UiSection = {
  font: FontRef;
  underline: boolean;
  color: Rgb;
  message: UiMessageWindow;
  draws: UiTextDraw[];
  authorMarginCommands: DrawCommand[];
  authorMarginSurfaces: SurfaceId[];
  cursorX: number;
  cursorY: number;
  modal: UiModal | null;
  nextModalId: number;
  backgroundSurface: SurfaceId | null;
  backgroundRev: number;
  cursorMaps?: UiCursorMap[];
  nextCursorMapId?: number;
  activeCursorMap?: number;
  cursorHand?: UiCursorHand;
  mouseCursor?: UiCursorImage | null;
  buttons?: UiButton[];
  actionSurfaces: UiActionSurface[];
  surfaceBuilders: UiSurfaceBuilder[];
  surfaceSelection: { [surface: string]: number };
  surfaceActivated: UiActionClaim | null;
  surfaceActivationQueue: UiActionClaim[];
  surfaceCancelled: boolean;
  surfaceCancelledSeq: number | null;
  surfaceCancelledOwner: number | null;
  surfaceResultsPending: boolean;
  surfacePointerClaim: UiActionClaim | null;
  customTouchControlsDeclared: boolean;
  preferences: UiPreferences;
  /** Optional accessibility label overrides (`"slot:<n>"`, `"<owner>:canvas"`, `"<owner>:surface"`, `"<owner>:next"`). */
  a11yLabels?: { [key: string]: string };
  /** Optional accessibility role/label overrides keyed by thread owner (`a11yRole`). */
  a11yRoles?: { [owner: string]: UiA11yRoleOverride };
  /** Pending one-shot screen-reader announcements queued in the current frame (`a11yAnnounce`). */
  a11yAnnouncements?: UiA11yAnnouncement[];
};

const FALLBACK_FONT: FontRef = {
  asset: "media/fonts/tkr-8x8.fnt" as FontRef["asset"],
  size: 8,
  bold: false,
  italic: false,
};

// docs/spec/engine/display-input-audio.md#reawakened-initial-font
export const IMPORTED_31_INITIAL_FONT: FontRef = {
  asset: "media/fonts/liberationsans-regular.ttf" as FontRef["asset"],
  size: 20,
  bold: false,
  italic: false,
};
const WHITE: Rgb = { r: 255, g: 255, b: 255 };
const BLACK: Rgb = { r: 0, g: 0, b: 0 };

/** Fresh UI state; the engine installs the matching colour surface after allocation. */
export function createUiSection(): UiSection {
  return {
    font: FALLBACK_FONT,
    underline: false,
    color: WHITE,
    message: {
      visible: false,
      text: "",
      color: WHITE,
      background: BLACK,
      graphic: "",
      translucency: 50,
    },
    draws: [],
    cursorX: 0,
    cursorY: 0,
    modal: null,
    nextModalId: 1,
    backgroundSurface: null,
    backgroundRev: 0,
    actionSurfaces: [],
    authorMarginCommands: [],
    authorMarginSurfaces: [],
    surfaceBuilders: [],
    surfaceSelection: {},
    surfaceActivated: null,
    surfaceActivationQueue: [],
    surfaceCancelled: false,
    surfaceCancelledSeq: null,
    surfaceCancelledOwner: null,
    surfacePointerClaim: null,
    customTouchControlsDeclared: false,
    surfaceResultsPending: false,
    preferences: createUiPreferences(),
  };

}
/**
 * The state change of a new outermost program start
 * (docs/spec/engine/main-loop-and-startup.md#reawakened-script-surface-lifecycle): the message window is
 * hidden and its stored text is reset, and the script text layer starts empty because the program's
 * starting image replaces whatever the previous program drew. Has no effect until the engine has
 * installed the UI section.
 */
export function resetUiForProgramStart(ui: UiSection, releaseSurface: (id: SurfaceId) => void): void {
  if (ui.message === undefined) return;
  ui.message = { ...ui.message, visible: false, text: "" };
  ui.draws = [];
  for (const id of ui.authorMarginSurfaces) releaseSurface(id);
  ui.authorMarginSurfaces = [];
  ui.authorMarginCommands = [];
  ui.actionSurfaces = [];
  ui.surfaceBuilders = [];
  ui.surfaceSelection = {};
  ui.surfaceActivated = null;
  ui.surfaceActivationQueue = [];
  ui.surfaceCancelled = false;
  ui.surfaceCancelledSeq = null;
  ui.surfaceCancelledOwner = null;
  ui.surfaceResultsPending = false;
  delete ui.a11yLabels;
  delete ui.a11yRoles;
  delete ui.a11yAnnouncements;
  if (ui.surfacePointerClaim !== null) ui.surfacePointerClaim = { ...ui.surfacePointerClaim, cancelled: true };
}
