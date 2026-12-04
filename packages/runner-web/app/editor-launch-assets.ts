import { BinaryReader, foldPath, PACKAGE_ROOT, readMainFile, type AssetRoot } from "@tk-reawakened/core";

function isRelativePath(path: string): boolean {
  return path !== "" && !/^[A-Za-z]:/.test(path) && !/[\\\u0000-\u001f\u007f]/.test(path)
    && path.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

/** Adapt an editor-owned loose game to the existing package resolver without exposing sibling workspace files. */
export function editorLaunchAssets(
  files: ReadonlyMap<string, Uint8Array>,
  projectFolder: string,
  main: string,
  sceneBoard?: string,
): { readonly files: ReadonlyMap<string, Uint8Array>; readonly mainFile: string; readonly assetRoot: AssetRoot } {
  if (projectFolder === "") return { files, mainFile: main, assetRoot: PACKAGE_ROOT };
  const legacyFolder = projectFolder.replace(/\/+$/, "");
  if (foldPath(legacyFolder).startsWith("game/") && isRelativePath(legacyFolder)) {
    return { files, mainFile: main, assetRoot: { kind: "game", projectPath: legacyFolder.slice(5) } };
  }
  if (!isRelativePath(projectFolder)) throw new Error("Invalid editor launch: projectFolder must be a workspace-relative folder.");
  const prefix = `${projectFolder}/`;
  const inside = (path: string): boolean => foldPath(path.slice(0, prefix.length)) === foldPath(prefix);
  const mainFile = main.slice(prefix.length);
  if (inside(main) && /^main\/[^/]+\.gam$/i.test(mainFile)) {
    if (!isRelativePath(main)) throw new Error("Invalid editor launch: main must use a workspace-relative path.");
    if (sceneBoard !== undefined && (!isRelativePath(sceneBoard) || !/^boards\/.+\.brd$/i.test(sceneBoard))) {
      throw new Error("Invalid editor launch: scene.board must name a game-relative .brd in Boards/.");
    }

    const scoped = new Map<string, Uint8Array>();
    for (const [path, bytes] of files) {
      if (!isRelativePath(path)) throw new Error(`Invalid editor launch file path: ${path}.`);
      if (!inside(path)) continue;
      const relative = path.slice(prefix.length);
      const key = foldPath(relative);
      if (scoped.has(key)) throw new Error(`Colliding editor launch file path: ${path}.`);
      scoped.set(key, bytes);
    }
    const mainBytes = scoped.get(foldPath(mainFile));
    if (mainBytes === undefined) throw new Error(`Invalid editor launch: main file ${main} is absent.`);
    const parsed = readMainFile(new BinaryReader(mainBytes, main));
    if (!parsed.ok || parsed.value.projectPath !== "") {
      throw new Error(`Invalid editor launch: ${main} does not declare the loose game folder ${projectFolder}.`);
    }
    if (sceneBoard !== undefined && !scoped.has(foldPath(sceneBoard))) {
      throw new Error(`Invalid editor launch: scene board ${sceneBoard} is absent from ${projectFolder}.`);
    }
    return { files: scoped, mainFile, assetRoot: PACKAGE_ROOT };
  }
  if (inside(main)) throw new Error(`Invalid editor launch: main must name a .gam directly in ${projectFolder}/Main/.`);
  throw new Error(`Invalid editor launch: ${projectFolder} is neither a declared loose game nor a Game/ folder.`);
}

