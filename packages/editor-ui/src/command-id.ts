/**
 * Encode one identity (a path, a row id, a key) as an id part a command identifier can carry.
 *
 * Command ids must look like `<area>.<action>` (ADR 0038), so a per-row command names its row through hex digits rather
 * than the raw text: `tabs.close.id004d0061…`. The same identity always produces the same part.
 */
export function commandPart(id: string): string {
  let part = "id";
  for (let index = 0; index < id.length; index += 1) part += id.charCodeAt(index).toString(16).padStart(4, "0");
  return part;
}
