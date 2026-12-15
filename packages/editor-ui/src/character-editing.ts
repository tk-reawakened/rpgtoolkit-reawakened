import type { AssetKind, SpriteCommand } from "@tk-reawakened/editor-model";

/**
 * The editing surface a character section uses (story 29.4, #2965). The parent view owns the drafts, field errors and
 * acknowledged submits; a section only decides which keys to read and which command to submit, so two sections can
 * never keep separate copies of the same edit state.
 */

/** Typed-but-not-committed text, keyed by a section-qualified key such as `move:12:minExp`. */
export type CharacterDrafts = Readonly<Record<string, string>>;
/** Draft keys and the exact text submitted with them, so only that text is cleared when the edit is acknowledged. */
export type CharacterCleanup = readonly (readonly [string, string])[];
export interface CharacterAssetRequest {
  readonly kind: AssetKind;
  readonly extensions: readonly string[];
  readonly field: string;
}

export interface CharacterEditing {
  readonly drafts: CharacterDrafts;
  readonly disabled: boolean;
  /** The draft when one exists, otherwise the stored value. */
  readonly text: (key: string, value: string) => string;
  readonly editText: (key: string, value: string) => void;
  readonly clearDrafts: (keys: readonly string[]) => void;
  readonly error: (key: string) => string | undefined;
  readonly setError: (key: string, message: string | null) => void;
  readonly isPending: (prefix: string) => boolean;
  /** Register a section's explicit-save draft flusher; the parent owns the shared draft map. */
  readonly registerDraftFlusher: (key: string, flush: (drafts: CharacterDrafts) => void) => () => void;
  readonly submit: (command: SpriteCommand, clear?: CharacterCleanup) => void;
  readonly commitDiscrete: (key: string, value: number, command: SpriteCommand) => void;
  /** Open the host's picker; resolves with the chosen reference, or `null` when cancelled or superseded. */
  readonly requestAsset: (key: string, request: CharacterAssetRequest) => Promise<string | null>;
  readonly feedback: (message: string) => void;
}
