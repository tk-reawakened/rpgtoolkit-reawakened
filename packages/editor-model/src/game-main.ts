import { BinaryReader, readMainFile } from "@tk-reawakened/core";

/** Read the RPG game main at a project-relative path. The editor host uses this for entry validation. */
export function readGameMain(bytes: Uint8Array, path: string) {
  return readMainFile(new BinaryReader(bytes, path));
}
