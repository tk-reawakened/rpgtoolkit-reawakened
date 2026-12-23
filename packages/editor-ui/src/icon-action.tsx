import type { JSX } from "preact";
import { useState } from "preact/hooks";

// Original, currentColor line icons; no font, image asset or third-party dependency.
const PATHS = {
  chevron: "m9 4 8 8-8 8",
  draw: "m4 16-1 5 5-1L20 8l-4-4Z M14 6l4 4",
  select: "M4 9V4h5 M15 4h5v5 M20 15v5h-5 M9 20H4v-5",
  flood: "m4 11 7-7 8 8-7 7Z M8 3l8 8 M4 21h12 M20 15s-2 3-2 4a2 2 0 0 0 4 0c0-1-2-4-2-4",
  erase: "m3 15 10-11 8 7-9 10H8Z M8 10l8 7 M12 21h9",
  rectangle: "M4 5h16v14H4Z",
  line: "M4 20 20 4",
  rectangleFilled: "M4 5h16v14H4Z M4 8h16 M4 11h16 M4 14h16 M4 17h16",
  ellipse: "M21 12a9 7 0 1 1-18 0 9 7 0 1 1 18 0Z",
  ellipseFilled: "M21 12a9 7 0 1 1-18 0 9 7 0 1 1 18 0Z M5 8h14 M3 12h18 M5 16h14",
  replace: "m4 7 3-3 3 3 M7 4v13 M14 17l3 3 3-3 M17 20V7",
  move: "M12 3v18 M3 12h18 M9 6l3-3 3 3 M9 18l3 3 3-3 M6 9l-3 3 3 3 M18 9l3 3-3 3",
  copy: "M8 8h13v13H8Z M4 16H3V3h13v1",
  dropper: "m14 3 7 7 M17 6l-3 3 M13 8 4 17l-1 4 4-1 9-9Z",
  scroll: "M8 12V6a2 2 0 0 1 4 0v6-8a2 2 0 0 1 4 0v8-6a2 2 0 0 1 4 0v9c0 4-3 6-6 6h-2c-2 0-3-1-4-3l-4-6a2 2 0 0 1 3-2l1 2",
  zoom: "M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14 M15 15l6 6 M7 10h6 M10 7v6",
  undo: "m8 4-5 5 5 5 M3 9h11a6 6 0 0 1 0 12h-3",
  redo: "m16 4 5 5-5 5 M21 9H10a6 6 0 0 0 0 12h3",
  rotateClockwise: "M19 13a7 7 0 1 1-2-6 M19 3v5h-5",
  rotateCounterclockwise: "M5 13a7 7 0 1 0 2-6 M5 3v5h5",
  rotateHalf: "M4 15a8 8 0 0 1 16 0 M16 12l4 4 3-5 M4 19h16",
  mirror: "M12 3v18 M9 7 3 17h6Z M15 7l6 10h-6Z",
  flip: "M3 12h18 M7 9l10-6v6Z M7 15l10 6v-6Z",
  minus: "M5 12h14",
  plus: "M5 12h14 M12 5v14",
  previous: "m14 5-7 7 7 7",
  next: "m10 5 7 7-7 7",
  first: "m10 5-7 7 7 7 M20 5l-7 7 7 7",
  last: "m4 5 7 7-7 7 m10-14 7 7-7 7",
  play: "m8 4 12 8-12 8Z",
  stop: "M6 6h12v12H6Z",
  repeat: "M20 7H7a3 3 0 0 0-3 3v1 M16 3l4 4-4 4 M4 17h13a3 3 0 0 0 3-3v-1 M8 13l-4 4 4 4",
  playPause: "m4 5 9 7-9 7Z M16 5v14 M20 5v14",
  actualSize: "m3 8 3-2v12 M3 18h6 M11 9h1 M11 15h1 m3-7 3-2v12 M15 18h6",
  fit: "M9 3H3v6 M15 3h6v6 M21 15v6h-6 M9 21H3v-6",
  clearColourKey: "m11 6 7 7 M14 3l7 7 M8 15l-4 4h5l2-2 M3 3l18 18",
  append: "M3 7h9v10H3Z M15 12h6 M18 9v6",
  insertBefore: "M12 7h9v10h-9Z M3 12h6 M6 9v6",
  moveEarlier: "M20 12H4m5-5-5 5 5 5",
  moveLater: "M4 12h16m-5-5 5 5-5 5",
  trash: "M3 6h18 M9 6V3h6v3 M5 6l1 15h12l1-15 M10 10v7 M14 10v7",
  grid: "M3 3h18v18H3Z M9 3v18 M15 3v18 M3 9h18 M3 15h18",
  save: "M4 3h13l4 4v14H3V3Z M7 3v7h10V3 M7 21v-7h10v7",
  refresh: "M20 12a8 8 0 1 1-2.3-5.6 M20 4v5h-5",
  collapse: "M7 4l5 5 5-5 M7 20l5-5 5 5",
  menu: "M4 6h16 M4 12h16 M4 18h16",
  settings: "M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z M12 2v3 M12 19v3 M2 12h3 M19 12h3 M4.9 4.9 7 7 M17 17l2.1 2.1 M4.9 19.1 7 17 M17 7l2.1-2.1",
  more: "M5 11h2v2H5Z M11 11h2v2h-2Z M17 11h2v2h-2Z",
  lock: "M6 11h12v10H6Z M8 11V7a4 4 0 0 1 8 0v4",
  eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z",
  eyeOff: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z M4 4l16 16",
  overlays: "m12 3 9 5-9 5-9-5Z M3 13l9 5 9-5",
  panelClose: "M3 4h18v16H3Z M15 4v16 M7 9l3 3-3 3",
  cut: "M6 4l12 12 M18 4 6 16 M6 16a3 3 0 1 0 0 4 3 3 0 0 0 0-4Z M18 16a3 3 0 1 0 0 4 3 3 0 0 0 0-4Z",
  paste: "M9 4h6v3H9Z M8 5H5v16h14V5h-3 M9 12h6 M9 16h4",
  selectAll: "M4 4h3 M10 4h4 M17 4h3v3 M20 10v4 M20 17v3h-3 M14 20h-4 M7 20H4v-3 M4 14v-4 M4 7V4 M8 8h8v8H8Z",
  inspector: "M3 4h18v16H3Z M15 4v16 M17 8h2 M17 11h2 M17 14h2",
  split: "M3 4h18v16H3Z M12 4v16 M5.5 7h4 M14.5 7h4",
  person: "M12 10a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z M5 21v-2a7 7 0 0 1 14 0v2Z",
  image: "M3 4h18v16H3Z M3 17l6-7 5 4 3-3 4 5 M15 8h.01",
  script: "m8 6-5 6 5 6 M16 6l5 6-5 6 M13 4l-2 16",
  gamepad: "M7 7h10a5 5 0 0 1 4 8l-1 3-4-3H8l-4 3-1-3a5 5 0 0 1 4-8Z M8 9v4 M6 11h4 M15 10h.01 M17 12h.01",
  checklist: "m3 6 2 2 3-4 M12 6h9 m-18 8 2 2 3-4 M12 14h9 M12 20h9",
  folder: "M3 6h6l2 2h10v12H3Z M3 6v14",
  file: "M6 3h8l4 4v14H6Z M14 3v5h5",
  music: "M9 18V5l10-2v13 M9 18a3 2 0 1 1-6 0 3 2 0 0 1 6 0Z M19 16a3 2 0 1 1-6 0 3 2 0 0 1 6 0Z",
  video: "M3 5h13v14H3Z M16 10l5-3v10l-5-3Z",
  bell: "M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9 M10 21h4",
} as const;

/** The icon names this set can draw. */
export type IconName = keyof typeof PATHS;

/** Whether a command's icon name is one this set can draw. */
export function isIconName(name: string): name is IconName {
  return Object.hasOwn(PATHS, name);
}

type IconActionProps = JSX.IntrinsicElements["button"] & {
  readonly icon: keyof typeof PATHS;
  readonly label: string;
  readonly shortcut?: string;
}

/** Just the drawing of an icon, for a control that is not an `IconAction`. */
export function IconGlyph({ icon }: { readonly icon: IconName }) {
  return <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d={PATHS[icon]} /></svg>;
}

export function IconAction({ icon, label, shortcut, ...props }: IconActionProps) {
  const [dismissed, setDismissed] = useState(false);
  const tooltip = shortcut === undefined ? label : `${label} (${shortcut})`;
  return <span class="tkr-icon-action" onPointerEnter={() => setDismissed(false)} onFocusIn={() => setDismissed(false)}
    onKeyDown={(event) => { if (event.key === "Escape") setDismissed(true); }}>
    <button {...props} type="button" aria-label={label} aria-keyshortcuts={shortcut} title={tooltip}>
      <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d={PATHS[icon]} /></svg>
    </button>
    <span class="tkr-action-tooltip" role="tooltip" hidden={dismissed}>{tooltip}</span>
  </span>;
}
