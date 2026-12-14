import type { NativeMenuCommand, NativeMenuSnapshot } from "@tk-reawakened/platform-services";

export const NATIVE_MENU_CHANNELS = {
  publish: "tkr-native-menu:publish",
  command: "tkr-native-menu:command",
  generation: "tkr-native-menu:generation",
} as const;

export interface NativeMenuInvocation {
  readonly id: string;
  readonly revision: number;
}
export interface NativeMenuPublication {
  readonly generation: number;
  readonly snapshot: NativeMenuSnapshot;
}
export interface NativeMenuFrame {
  readonly url: string;
  readonly parent: NativeMenuFrame | null;
}

export interface NativeMenuAuthorizationEvent {
  readonly senderFrame: NativeMenuFrame | null;
  readonly sender: { readonly mainFrame: NativeMenuFrame };
}

export function isTrustedNativeMenuSender(
  event: NativeMenuAuthorizationEvent,
  isEditorUrl: (url: string) => boolean,
): boolean {
  const frame = event.senderFrame;
  return frame !== null && frame === event.sender.mainFrame && frame.parent === null && isEditorUrl(frame.url);
}

declare global {
  interface Window {
    readonly tkrNativeMenu: NativeMenuBridge;
  }
}

export interface NativeMenuBridge {
  publish(snapshot: NativeMenuSnapshot): void;
  onCommand(listener: (invocation: NativeMenuInvocation) => void): () => void;
}

export const NATIVE_MENU_CATEGORIES = ["File", "Edit", "Selection", "View", "Go", "Run", "Help"] as const;

const categories: Readonly<Record<string, true>> = Object.fromEntries(NATIVE_MENU_CATEGORIES.map((category) => [category, true]));

export function isNativeMenuSnapshot(value: unknown): value is NativeMenuSnapshot {
  if (typeof value !== "object" || value === null) return false;
  const snapshot = value as Partial<NativeMenuSnapshot>;
  if (!Number.isSafeInteger(snapshot.revision) || snapshot.revision! < 1 || !Array.isArray(snapshot.commands)
    || snapshot.commands.length > 2_000) return false;
  const ids = new Set<string>();
  return snapshot.commands.every((entry: unknown) => {
    if (typeof entry !== "object" || entry === null) return false;
    const command = entry as Partial<NativeMenuCommand>;
    if (typeof command.id !== "string" || command.id.length === 0 || command.id.length > 160 || ids.has(command.id)
      || typeof command.category !== "string" || !Object.hasOwn(categories, command.category)
      || typeof command.label !== "string" || command.label.length === 0 || command.label.length > 256
      || /[\u0000-\u001f\u007f]/u.test(command.label)
      || typeof command.enabled !== "boolean"
      || (typeof command.shortcut !== "string" && command.shortcut !== null)
      || (typeof command.keys !== "string" && command.keys !== null)) return false;
    if (typeof command.shortcut === "string" && (command.shortcut.length > 80 || /[\u0000-\u001f\u007f]/u.test(command.shortcut))) return false;
    if (typeof command.keys === "string" && (command.keys.length > 80 || /[\u0000-\u001f\u007f]/u.test(command.keys))) return false;
    ids.add(command.id);
    return true;
  });
}
export function isNativeMenuPublication(value: unknown, generation: number): value is NativeMenuPublication {
  if (typeof value !== "object" || value === null) return false;
  const publication = value as Partial<NativeMenuPublication>;
  return Number.isSafeInteger(publication.generation)
    && publication.generation === generation
    && isNativeMenuSnapshot(publication.snapshot);
}

