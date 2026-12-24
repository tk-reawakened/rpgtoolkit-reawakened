/** Where a host says whether a document is saved: its own marker, or the editor's status line (story 35.10). */
import type { expect as playwrightExpect, Locator } from "@playwright/test";

type DocumentState = "All changes saved" | "Unsaved changes";
export type ExpectDocument = (state: DocumentState) => Promise<void>;

export async function expectDocument(host: { readonly expectDocument?: ExpectDocument }, board: Locator, state: DocumentState, expect: typeof playwrightExpect): Promise<void> {
  if (host.expectDocument !== undefined) await host.expectDocument(state);
  else await expect(board.locator(".tkr-board-state")).toHaveText(state);
}
