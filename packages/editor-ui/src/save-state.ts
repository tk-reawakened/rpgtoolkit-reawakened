import { createContext } from "preact";
import { useContext } from "preact/hooks";

/**
 * Whether the host's tab already shows if this document has unsaved changes (story 35.10). Such a view repeats nothing:
 * it shows a save in progress, a failure or a conflict, and no saved or unsaved line. A view mounted on its own says both.
 */
export const TabShowsState = createContext(false);

export interface SaveStateWords {
  /**
   * The status line of a view: "" where the tab says it. `held` is text the document has not taken, which the tab does
   * not count, so the view says it even there.
   */
  line(state: { readonly saving: boolean; readonly dirty: boolean; readonly held?: boolean }): string;
  /** A sentence that only says the document is saved, or is not: null where the tab says it. */
  note(text: string): string | null;
}

export function useSaveState(): SaveStateWords {
  const tab = useContext(TabShowsState);
  return {
    line: ({ saving, dirty, held = false }) => saving ? "Saving…"
      : tab ? (held && !dirty ? "Unsaved changes" : "") : dirty || held ? "Unsaved changes" : "All changes saved",
    note: (text) => tab ? null : text,
  };
}
