import { PACKAGE_COMMANDS, prepareGameSetup, type PackageArtifact, type PackageCommandContext, type PreparedGamePackage, type PreparedGameSetup } from "@tk-reawakened/editor-model";
import type { FileSystemService } from "@tk-reawakened/platform-services";
import { useEffect, useRef, useState } from "preact/hooks";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";

let viewsMade = 0;

export type PackageActionOutcome =
  | { readonly ok: true; readonly prepared: PreparedGamePackage }
  | { readonly ok: false; readonly message: string };

export interface PackageGameViewProps {
  readonly fs: Pick<FileSystemService, "list">;
  readonly onPackage: (mainPath: string, version: string) => Promise<PackageActionOutcome>;
  readonly onDownload: (artifact: PackageArtifact) => Promise<{ readonly ok: true } | { readonly ok: false; readonly message: string }>;
  readonly onClose: () => void;
  /** Changes each time the flow is opened: the earlier review is cleared and the main files are listed again. */
  readonly opened?: number;
}

/**
 * Package Game (T-58): choose a main file and release version, prepare and review the inventory, then download the
 * package, its descriptor and an optional setup ZIP. Opened from File › Package Game… (story 11.30); each step is one of
 * `PACKAGE_COMMANDS`, so the palette and the buttons agree on what is possible and why not.
 */
export function PackageGameView({ fs, onPackage, onDownload, onClose, opened = 0 }: PackageGameViewProps) {
  const [ids] = useState(() => `tkr-package-${++viewsMade}`);
  const [mainFiles, setMainFiles] = useState<readonly string[]>([]);
  const [mainPath, setMainPath] = useState("");
  const [packageVersion, setPackageVersion] = useState("");
  const [packageBusy, setPackageBusy] = useState(false);
  const [prepared, setPrepared] = useState<PreparedGamePackage | null>(null);
  const [inventoryReviewed, setInventoryReviewed] = useState(false);
  const [packageMessage, setPackageMessage] = useState("Loading main files…");
  const [preparedSetup, setPreparedSetup] = useState<PreparedGameSetup | null>(null);
  const [setupReviewed, setSetupReviewed] = useState(false);
  const prepareRequest = useRef(0);

  useEffect(() => {
    let live = true;
    resetReview();
    setPackageBusy(false);
    setPackageMessage("Loading main files…");
    void fs.list("Main").then((listing) => {
      if (!live) return;
      if (!listing.ok) {
        setMainFiles([]);
        setMainPath("");
        setPackageMessage(`Could not list Main/: ${listing.error.message}`);
        return;
      }
      const paths = listing.value
        .filter((entry) => entry.kind === "file" && entry.name.toLowerCase().endsWith(".gam"))
        .map((entry) => `Main/${entry.name}`);
      setMainFiles(paths);
      setMainPath(paths[0] ?? "");
      setPackageMessage(paths.length === 0 ? "No .gam main files were found in Main/." : "");
    }).catch(() => { if (live) setPackageMessage("Could not list the project's Main folder."); });
    return () => { live = false; prepareRequest.current += 1; };
  }, [fs, opened]);

  const resetReview = (): void => {
    setPrepared(null);
    setPreparedSetup(null);
    setInventoryReviewed(false);
    setSetupReviewed(false);
  };
  const packageGame = (): void => {
    const request = ++prepareRequest.current;
    setPackageBusy(true);
    resetReview();
    setPackageMessage("Checking for unsaved work and preparing the package…");
    void onPackage(mainPath, packageVersion).then((outcome) => {
      if (request !== prepareRequest.current) return;
      if (!outcome.ok) {
        setPackageMessage(outcome.message);
        return;
      }
      setPrepared(outcome.prepared);
      setPackageMessage("Preflight passed. Review the game inventory before downloading package files or building a setup ZIP.");
    }).catch(() => {
      if (request === prepareRequest.current) setPackageMessage("Package export failed before completion. No successful export was reported.");
    }).finally(() => {
      if (request === prepareRequest.current) setPackageBusy(false);
    });
  };
  const buildSetup = (): void => {
    if (prepared === null) return;
    const setup = prepareGameSetup(prepared);
    if (!setup.ok) {
      setPackageMessage(`The setup ZIP could not be built: ${setup.message}`);
      return;
    }
    setPreparedSetup(setup.value);
    setSetupReviewed(false);
    setPackageMessage("Review the setup ZIP contents and dependencies before downloading.");
  };
  const download = (artifact: PackageArtifact): void => {
    setPackageBusy(true);
    setPackageMessage(`Starting download for ${artifact.fileName}…`);
    void onDownload(artifact).then((result) => {
      setPackageMessage(result.ok
        ? `Download started for ${artifact.fileName}. If your browser saved it under a different name (for example with " (1)" added because a file of that name already existed), rename it back to exactly ${artifact.fileName} before using it.`
        : result.message);
    }).catch(() => setPackageMessage(`Could not start the download for ${artifact.fileName}.`))
      .finally(() => setPackageBusy(false));
  };

  const commands = useEditorCommands<PackageCommandContext>(PACKAGE_COMMANDS, {
    busy: packageBusy,
    canPrepare: mainFiles.length === 0 ? "No .gam main file was found in Main/" : packageVersion.trim().length === 0 ? "Enter the release version first" : true,
    prepared: prepared !== null,
    inventoryReviewed,
    setupBuilt: preparedSetup !== null,
    setupReviewed,
    prepare: packageGame,
    close: onClose,
    downloadPackage: () => { if (prepared !== null) download(prepared.package); },
    downloadDescriptor: () => { if (prepared !== null) download(prepared.descriptor); },
    buildSetup,
    downloadSetup: () => { if (preparedSetup !== null) download(preparedSetup.artifact); },
  });

  return (
    <CommandScope commands={commands} class="tkr-files-package-panel" role="group" aria-label="Package game">
      <h3>Package game</h3>
      <label for={`${ids}-main`}>Main game file</label>
      <select
        id={`${ids}-main`}
        value={mainPath}
        onChange={(event) => {
          setMainPath(event.currentTarget.value);
          const changed = prepared !== null;
          resetReview();
          if (changed) setPackageMessage("Main file changed. Prepare and review the package again.");
        }}
        disabled={packageBusy || mainFiles.length === 0}
      >
        {mainFiles.map((path) => <option key={path} value={path}>{path}</option>)}
      </select>
      <label for={`${ids}-version`}>Release version</label>
      <input
        id={`${ids}-version`}
        type="text"
        required
        maxLength={128}
        value={packageVersion}
        onInput={(event) => {
          setPackageVersion(event.currentTarget.value);
          const changed = prepared !== null;
          resetReview();
          if (changed) setPackageMessage("Release version changed. Prepare and review the package again.");
        }}
        disabled={packageBusy}
      />
      <details>
        <summary>Package exclusions</summary>
        <p>Saved/, other Main files, editor-only assets, test-only programs, and .tkr-history/ are excluded. Prepare to review the playable TPK and install descriptor.</p>
      </details>
      <div class="tkr-files-package-actions">
        <CommandButton command="package.prepare">{packageBusy ? "Working…" : "Prepare package"}</CommandButton>
        <CommandButton command="package.close">Close</CommandButton>
      </div>
      {packageMessage.length === 0 ? null : <p class="tkr-files-package-status" role="status">{packageMessage}</p>}
      {prepared === null ? null : (
        <div class="tkr-files-package-result">
          <p>{prepared.includedFiles.length} files included; {prepared.excludedFiles.length} excluded.</p>
          <p>Package output: <code>{prepared.package.fileName}</code>; install descriptor: <code>{prepared.descriptor.fileName}</code>.</p>
          <p>This preflight uses the saved project files from the time it completed. The setup is an unsigned ZIP, not an installer; it contains no executable or scripts. A browser editor can create and download it, but cannot install or sign it.</p>
          <p>This page cannot tell whether a folder entry is a link to somewhere else on your computer. Every file that will be packaged is listed in the inventory below; do not use the setup if it lists files that do not belong to your game.</p>
          <details>
            <summary>Included and excluded file inventory</summary>
            <h4>Included</h4>
            <ul>{prepared.includedFiles.map((path) => <li key={`in-${path}`}>{path}</li>)}</ul>
            <h4>Excluded</h4>
            {prepared.excludedFiles.length === 0
              ? <p>No excluded files were found.</p>
              : <ul>{prepared.excludedFiles.map((path) => <li key={`out-${path}`}>{path}</li>)}</ul>}
          </details>
          <label for={`${ids}-reviewed`}>
            <input
              id={`${ids}-reviewed`}
              type="checkbox"
              checked={inventoryReviewed}
              disabled={packageBusy}
              onChange={(event) => setInventoryReviewed(event.currentTarget.checked)}
            />
            I reviewed the included and excluded files.
          </label>
          <div class="tkr-files-package-downloads">
            <CommandButton command="package.downloadPackage">Download {prepared.package.fileName}</CommandButton>
            <CommandButton command="package.downloadDescriptor">Download {prepared.descriptor.fileName}</CommandButton>
          </div>
          {preparedSetup === null ? (
            <CommandButton command="package.buildSetup">Build setup ZIP for review</CommandButton>
          ) : (
            <>
              <p>Setup file: <code>{preparedSetup.artifact.fileName}</code>. The ZIP contains:</p>
              <ul>
                <li>{preparedSetup.package.fileName} — the reviewed game package</li>
                <li>{preparedSetup.descriptor.fileName} — its SHA-256 and install descriptor</li>
                <li>{preparedSetup.instructions.fileName} — install, play and remove instructions</li>
              </ul>
              <p>Dependencies: none outside these files. The browser uses its normal download destination; cancelling any download leaves the project and existing artifacts unchanged.</p>
              <label for={`${ids}-setup-reviewed`}>
                <input
                  id={`${ids}-setup-reviewed`}
                  type="checkbox"
                  checked={setupReviewed}
                  disabled={packageBusy}
                  onChange={(event) => setSetupReviewed(event.currentTarget.checked)}
                />
                I reviewed the setup ZIP contents and dependencies.
              </label>
              <CommandButton command="package.downloadSetup">Download {preparedSetup.artifact.fileName}</CommandButton>
            </>
          )}
        </div>
      )}
    </CommandScope>
  );
}
