import { readFileSync, readdirSync, realpathSync } from "node:fs";
import * as nodePath from "node:path";
import { fileURLToPath } from "node:url";

/** Project root and project-relative main path for a loose main directly below a `Main` folder. */
export interface ProjectMainLocation {
  readonly folder: string;
  readonly mainPath: string;
}

/** Convert a local file URL from an OS file association into the native path the main process validates. */
export function nativePathFromLaunchTarget(target: string): string | null {
  if (!/^file:/i.test(target)) return target;
  try { return fileURLToPath(new URL(target)); }
  catch { return null; }
}

/** Resolve a `.gam` to the project folder containing its `Main` directory; never guess a broader root. */
export function projectMainLocation(hostPath: string, paths: typeof nodePath = nodePath): ProjectMainLocation | null {
  const nativePath = nativePathFromLaunchTarget(hostPath);
  if (nativePath === null) return null;
  const absolute = paths.resolve(nativePath);
  const mainFolder = paths.dirname(absolute);
  if (paths.extname(absolute).toLowerCase() !== ".gam" || paths.basename(mainFolder).toLowerCase() !== "main") return null;
  const folder = paths.dirname(mainFolder);
  const mainPath = paths.relative(folder, absolute).split(paths.sep).join("/");
  return mainPath === "" || mainPath.startsWith("../") ? null : { folder, mainPath };
}

/** Game files supplied as process arguments by the OS; flags and unrelated paths are not project entry. */
export function gameFilesFromArguments(args: readonly string[], paths: typeof nodePath = nodePath): readonly string[] {
  return args.flatMap((argument) => {
    if (argument.startsWith("-")) return [];
    const nativePath = nativePathFromLaunchTarget(argument);
    return nativePath !== null && paths.extname(nativePath).toLowerCase() === ".gam" ? [nativePath] : [];
  });
}

const GAME_MAIN_MIME_TYPE = "application/x-tk-reawakened-game";

function desktopExecutable(value: string): string | null {
  let executable = "";
  let quoted = false;
  let escaped = false;
  for (const character of value) {
    if (escaped) {
      executable += character;
      escaped = false;
    } else if (character === "\\") {
      escaped = true;
    } else if (character === '"') {
      quoted = !quoted;
    } else if (/\s/.test(character) && !quoted) {
      break;
    } else {
      executable += character;
    }
  }
  return quoted || executable === "" ? null : executable;
}

function desktopEntryHasAssociation(content: string, appImagePath: string): boolean {
  let inEntry = false;
  let executable: string | null = null;
  let mimeTypes: string | null = null;
  let hidden = false;
  for (const line of content.split(/\r?\n/)) {
    if (line === "[Desktop Entry]") {
      inEntry = true;
      continue;
    }
    if (inEntry && line.startsWith("[") && line.endsWith("]")) break;
    if (!inEntry) continue;
    if (line.startsWith("Exec=")) executable = desktopExecutable(line.slice("Exec=".length));
    else if (line.startsWith("MimeType=")) mimeTypes = line.slice("MimeType=".length);
    else if (line.startsWith("Hidden=")) hidden = line.slice("Hidden=".length).trim().toLowerCase() === "true";
  }
  if (hidden || executable === null || mimeTypes === null || !mimeTypes.split(";").includes(GAME_MAIN_MIME_TYPE)) return false;
  try { return realpathSync(executable) === realpathSync(appImagePath); }
  catch { return false; }
}

/** True only when an installed XDG Desktop Entry points to this AppImage and advertises the game MIME type. */
export function appImageHasAssociationEntry(appImagePath: string | undefined, applicationsDirectories: readonly string[]): boolean {
  if (appImagePath === undefined || appImagePath === "") return false;
  try { realpathSync(appImagePath); }
  catch { return false; }

  const pending = [...applicationsDirectories];
  while (pending.length > 0) {
    const directory = pending.pop()!;
    let entries: { readonly name: string; isDirectory(): boolean; isFile(): boolean }[];
    try { entries = readdirSync(directory, { withFileTypes: true }); }
    catch { continue; }
    for (const entry of entries) {
      const entryPath = nodePath.join(directory, entry.name);
      if (entry.isDirectory()) pending.push(entryPath);
      else if (entry.isFile() && nodePath.extname(entry.name).toLowerCase() === ".desktop") {
        let content: string;
        try { content = readFileSync(entryPath, "utf8"); }
        catch { continue; }
        if (desktopEntryHasAssociation(content, appImagePath)) return true;
      }
    }
  }
  return false;
}

export interface ProjectAssociationGuidance {
  readonly available: boolean;
  readonly message: string;
}

/** Explain the user-controlled association path without claiming or changing the current OS default. */
export function projectAssociationGuidance(
  platform: NodeJS.Platform,
  packaged: boolean,
  portable: boolean,
  appImageIntegrated: boolean,
): ProjectAssociationGuidance {
  if (!packaged) {
    return { available: false, message: "File-manager associations are available only for supported packaged builds. Use Open Project to choose a folder or drop one on the Open Project button." };
  }
  if (platform === "darwin") {
    return { available: true, message: "To choose an app for .gam files, select a file in Finder, choose File > Get Info, then choose this editor under Open with. macOS controls whether that choice becomes the default; this editor does not change it." };
  }
  if (platform === "win32") {
    if (portable) {
      return { available: false, message: "The Windows portable build does not register as a .gam association. Use Open Project to choose a folder or drop one on the Open Project button." };
    }
    return { available: true, message: "In Explorer, right-click a .gam file, choose Open with > Choose another app > Look for another app on this PC, then select the installed TK Reawakened Editor. Windows controls whether to use it once or always; this editor does not change that choice." };
  }
  if (platform === "linux") {
    if (!appImageIntegrated) {
      return { available: false, message: "File-manager associations are supported only by an integrated AppImage. Use Open Project to choose a folder or drop one on the Open Project button." };
    }
    return { available: true, message: "After integrating this AppImage with your desktop, use your file manager's Open With chooser on a .gam file. The file manager controls whether the choice becomes the default; this editor does not change it." };
  }
  return { available: false, message: "This platform does not support desktop .gam associations. Use Open Project to choose a folder or drop one on the Open Project button." };
}
