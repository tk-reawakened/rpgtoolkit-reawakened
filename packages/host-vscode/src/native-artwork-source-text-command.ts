import { artworkSourceCodec, isArtworkSourceManifestCommand } from "@tk-reawakened/editor-model";

export type NativeArtworkSourceTextApplyResult =
  | { readonly ok: true; readonly editId: string }
  | { readonly ok: false; readonly rejection: { readonly reason: "invalid" | "read-only"; readonly message: string } };

export type NativeArtworkSourceTextEdit = (before: string, after: string) => Promise<"unchanged" | "applied" | "refused">;

/** The production receiver for native artwork text edits; only manifest commands may reach the codec or workspace edit. */
export async function applyNativeArtworkSourceTextCommand(
  command: unknown,
  context: {
    readonly sourcePath: string;
    readonly artworkSource: boolean;
    readonly currentText: string;
    readonly version: () => number;
    readonly applyTextEdit: NativeArtworkSourceTextEdit;
  },
): Promise<NativeArtworkSourceTextApplyResult> {
  const invalid = (message: string): NativeArtworkSourceTextApplyResult => ({ ok: false, rejection: { reason: "invalid", message } });
  if (!context.artworkSource || !isArtworkSourceManifestCommand(command)) {
    return invalid("That is not an edit this native artwork source understands.");
  }
  if (command.type === "set-artwork-source-recipe" || command.type === "set-artwork-source-overrides"
    || command.type === "set-artwork-source-recipe-and-overrides") {
    return {
      ok: false,
      rejection: {
        reason: "read-only",
        message: "Recipe and local override editing is only available in the browser editor.",
      },
    };
  }
  const parsed = artworkSourceCodec.read(new TextEncoder().encode(context.currentText), context.sourcePath);
  if (!parsed.ok) return invalid("The source is invalid. Correct the YAML before making a visual edit.");
  const next = artworkSourceCodec.apply(parsed.value, command);
  const rejection = artworkSourceCodec.refuse(next, command, parsed.value);
  if (rejection !== null) return { ok: false, rejection };
  if (await context.applyTextEdit(context.currentText, next.text) !== "applied") return invalid("VS Code could not apply the edit.");
  return { ok: true, editId: `native-text-${context.version()}` };
}
