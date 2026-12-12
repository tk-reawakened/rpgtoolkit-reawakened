import * as nodePath from "node:path";

/** Project root and project-relative main path for a loose main directly below a `Main` folder. */
export interface ProjectMainLocation {
  readonly folder: string;
  readonly mainPath: string;
}

/** Resolve a `.gam` to the project folder containing its `Main` directory; never guess a broader root. */
export function projectMainLocation(hostPath: string, paths: typeof nodePath = nodePath): ProjectMainLocation | null {
  const absolute = paths.resolve(hostPath);
  const mainFolder = paths.dirname(absolute);
  if (paths.extname(absolute).toLowerCase() !== ".gam" || paths.basename(mainFolder).toLowerCase() !== "main") return null;
  const folder = paths.dirname(mainFolder);
  const mainPath = paths.relative(folder, absolute).split(paths.sep).join("/");
  return mainPath === "" || mainPath.startsWith("../") ? null : { folder, mainPath };
}

/** Game files supplied as process arguments by the OS; flags and unrelated paths are not project entry. */
export function gameFilesFromArguments(args: readonly string[], paths: typeof nodePath = nodePath): readonly string[] {
  return args.filter((argument) => !argument.startsWith("-") && paths.extname(argument).toLowerCase() === ".gam");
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
  appImage: boolean,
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
    if (!appImage) {
      return { available: false, message: "File-manager associations are supported only by an integrated AppImage. Use Open Project to choose a folder or drop one on the Open Project button." };
    }
    return { available: true, message: "After integrating this AppImage with your desktop, use your file manager's Open With chooser on a .gam file. The file manager controls whether the choice becomes the default; this editor does not change it." };
  }
  return { available: false, message: "This platform does not support desktop .gam associations. Use Open Project to choose a folder or drop one on the Open Project button." };
}
