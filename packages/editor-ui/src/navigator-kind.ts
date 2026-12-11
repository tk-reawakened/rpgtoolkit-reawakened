import { extensionOf, kindForPath, type AssetKind } from "@tk-reawakened/editor-model";
import type { IconName } from "./icon-action.tsx";

/** A small, presentation-only description of one navigator row: what it is and which icon stands for it. */
export interface NavigatorKind {
  readonly label: string;
  readonly icon: IconName;
}

const DOCUMENT_KINDS: Readonly<Record<string, NavigatorKind>> = {
  main: { label: "Game settings", icon: "settings" },
  board: { label: "Board", icon: "grid" },
  tileset: { label: "Tileset", icon: "image" },
  "tile-bitmap": { label: "Tile bitmap", icon: "image" },
  "tile-animation": { label: "Animated tile", icon: "image" },
  font: { label: "Font", icon: "script" },
  animation: { label: "Animation", icon: "image" },
  "battle-background": { label: "Background", icon: "image" },
  "special-move": { label: "Move", icon: "overlays" },
  "status-effect": { label: "Effect", icon: "settings" },
  program: { label: "Program", icon: "script" },
  "native-clip": { label: "Clip", icon: "image" },
  "artwork-source": { label: "Artwork", icon: "image" },
  skin: { label: "Skin", icon: "image" },
  "terrain-scene": { label: "Scene", icon: "grid" },
  "native-tile": { label: "Native tile", icon: "grid" },
  "native-asset-pack": { label: "Pack", icon: "grid" },
  character: { label: "Character", icon: "person" },
  item: { label: "Item", icon: "person" },
  enemy: { label: "Enemy", icon: "person" },
};

const ASSET_KINDS: Readonly<Record<AssetKind, NavigatorKind>> = {
  boards: { label: "Board", icon: "grid" },
  characters: { label: "Character", icon: "person" },
  items: { label: "Item", icon: "person" },
  enemies: { label: "Enemy", icon: "person" },
  specialMoves: { label: "Move", icon: "overlays" },
  statusEffects: { label: "Effect", icon: "settings" },
  backgrounds: { label: "Background", icon: "image" },
  animations: { label: "Animation", icon: "image" },
  tiles: { label: "Tile", icon: "image" },
  bitmaps: { label: "Picture", icon: "image" },
  media: { label: "Media", icon: "music" },
  programs: { label: "Program", icon: "script" },
  fonts: { label: "Font", icon: "script" },
  plugins: { label: "Plugin", icon: "settings" },
};

const EXTENSION_KINDS: Readonly<Record<string, NavigatorKind>> = {
  ".iso": { label: "Tileset", icon: "image" },
  ".gph": { label: "Tile", icon: "grid" },
  ".ene": { label: "Enemy", icon: "person" },
  ".wav": { label: "Audio", icon: "music" },
  ".mid": { label: "Audio", icon: "music" },
  ".midi": { label: "Audio", icon: "music" },
  ".mp3": { label: "Audio", icon: "music" },
  ".ogg": { label: "Audio", icon: "music" },
  ".opus": { label: "Audio", icon: "music" },
  ".flac": { label: "Audio", icon: "music" },
  ".avi": { label: "Video", icon: "video" },
  ".mp4": { label: "Video", icon: "video" },
  ".webm": { label: "Video", icon: "video" },
  ".png": { label: "Image", icon: "image" },
  ".jpg": { label: "Image", icon: "image" },
  ".jpeg": { label: "Image", icon: "image" },
  ".gif": { label: "Image", icon: "image" },
  ".bmp": { label: "Image", icon: "image" },
};

export const FOLDER_KIND: NavigatorKind = { label: "Folder", icon: "folder" };
export const FILE_KIND: NavigatorKind = { label: "File", icon: "file" };

/** The short kind for a registered document kind id, or `null` when it is unknown or absent. */
export function navigatorKindForDocument(id: string | null | undefined): NavigatorKind | null {
  return id === null || id === undefined ? null : DOCUMENT_KINDS[id] ?? null;
}

/** The short kind for a project path: its document kind, a known media/image extension, or a plain file. */
export function navigatorKindForPath(path: string): NavigatorKind {
  const kind = kindForPath(path);
  if (kind !== null) return DOCUMENT_KINDS[kind.id] ?? { label: kind.label, icon: "file" };
  return EXTENSION_KINDS[extensionOf(path)] ?? FILE_KIND;
}

/** The short kind for a Game-group asset family; used when a row's own path has no more specific kind. */
export function navigatorKindForAsset(kind: AssetKind): NavigatorKind {
  return ASSET_KINDS[kind];
}
