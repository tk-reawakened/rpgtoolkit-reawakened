import { PACKAGE_COMMANDS, prepareGameSetup, type PackageArtifact, type PackageCommandContext, type PreparedGamePackage, type PreparedGameSetup } from "@tk-reawakened/editor-model";
import type { FileSystemService } from "@tk-reawakened/platform-services";
import { useEffect, useRef, useState } from "preact/hooks";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";

let viewsMade = 0;

export type PackageActionOutcome =
  | { readonly ok: true; readonly prepared: PreparedGamePackage }
  | { readonly ok: false; readonly message: string };

export interface PackageGameViewProps {
  readonly fs: Pick<FileSystemService, "list" | "readLink">;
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
        setPackageMessage(`Main folder unavailable: ${listing.error.message}`);
        return;
      }
      const paths = listing.value
        .filter((entry) => entry.kind === "file" && entry.name.toLowerCase().endsWith(".gam"))
        .map((entry) => `Main/${entry.name}`);
      setMainFiles(paths);
      setMainPath(paths[0] ?? "");
      setPackageMessage(paths.length === 0 ? "No main files" : "");
    }).catch(() => { if (live) setPackageMessage("Main folder unavailable"); });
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
    setPackageMessage("Checking saved files…");
    void onPackage(mainPath, packageVersion).then((outcome) => {
      if (request !== prepareRequest.current) return;
      if (!outcome.ok) {
        setPackageMessage(outcome.message);
        return;
      }
      setPrepared(outcome.prepared);
      setPackageMessage("Ready to review");
    }).catch(() => {
      if (request === prepareRequest.current) setPackageMessage("Packaging failed");
    }).finally(() => {
      if (request === prepareRequest.current) setPackageBusy(false);
    });
  };
  const buildSetup = (): void => {
    if (prepared === null) return;
    const setup = prepareGameSetup(prepared);
    if (!setup.ok) {
      setPackageMessage(`Setup not built: ${setup.message}`);
      return;
    }
    setPreparedSetup(setup.value);
    setSetupReviewed(false);
    setPackageMessage("Review setup contents");
  };
  const download = (artifact: PackageArtifact): void => {
    setPackageBusy(true);
    setPackageMessage(`Starting download: ${artifact.fileName}`);
    void onDownload(artifact).then((result) => {
      setPackageMessage(result.ok
        ? `Download started: ${artifact.fileName}`
        : result.message);
    }).catch(() => setPackageMessage(`Download failed: ${artifact.fileName}`))
      .finally(() => setPackageBusy(false));
  };

  const commands = useEditorCommands<PackageCommandContext>(PACKAGE_COMMANDS, {
    busy: packageBusy,
    canPrepare: mainFiles.length === 0 ? "No main files" : packageVersion.trim().length === 0 ? "Enter release version" : true,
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
          if (changed) setPackageMessage("Prepare again");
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
          if (changed) setPackageMessage("Prepare again");
        }}
        disabled={packageBusy}
      />
      <details>
        <summary>Package exclusions</summary>
        <ul><li>Saved games</li><li>Other main files</li><li>Scene sources</li><li>Tile sources</li><li>Scene packs</li><li>Creator tests</li><li>Editor history</li><li>Editor settings</li><li>Run setups</li><li>Export folder</li></ul>
      </details>
      <ul class="tkr-files-package-facts">
        <li>Saved files only</li>
        <li>Exported as downloads</li>
      </ul>
      <div class="tkr-files-package-actions">
        <CommandButton command="package.prepare">{packageBusy ? "Working…" : "Prepare package"}</CommandButton>
        <CommandButton command="package.close">Close</CommandButton>
      </div>
      {packageMessage.length === 0 ? null : <p class="tkr-files-package-status" role="status">{packageMessage}</p>}
      {prepared === null ? null : (
        <div class="tkr-files-package-result">
          <p>{prepared.includedFiles.length} included, {prepared.excludedFiles.length} excluded</p>
          <p>Game package: <code>{prepared.package.fileName}</code></p>
          <p>Install descriptor: <code>{prepared.descriptor.fileName}</code></p>
          <p>Check every file</p>
          {/* A host that can read links reports them, and preparing refuses them. */}
          {fs.readLink === undefined ? <p>May include links</p> : null}
          <details>
            <summary>File inventory</summary>
            <h4>Included</h4>
            <ul>{prepared.includedFiles.map((path) => <li key={`in-${path}`}>{path}</li>)}</ul>
            <h4>Excluded</h4>
            {prepared.excludedFiles.length === 0
              ? <p>None</p>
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
            Files reviewed
          </label>
          <p>Keep file names</p>
          <div class="tkr-files-package-downloads">
            <CommandButton command="package.downloadPackage">Download {prepared.package.fileName}</CommandButton>
            <CommandButton command="package.downloadDescriptor">Download {prepared.descriptor.fileName}</CommandButton>
          </div>
          {preparedSetup === null ? (
            <CommandButton command="package.buildSetup">Build setup ZIP</CommandButton>
          ) : (
            <>
              <p>Setup ZIP: <code>{preparedSetup.artifact.fileName}</code></p>
              <p>Unsigned, no installer</p>
              <ul>
                <li>{preparedSetup.package.fileName} — game package</li>
                <li>{preparedSetup.descriptor.fileName} — install descriptor</li>
                <li>{preparedSetup.instructions.fileName} — player instructions</li>
              </ul>
              <label for={`${ids}-setup-reviewed`}>
                <input
                  id={`${ids}-setup-reviewed`}
                  type="checkbox"
                  checked={setupReviewed}
                  disabled={packageBusy}
                  onChange={(event) => setSetupReviewed(event.currentTarget.checked)}
                />
                Setup reviewed
              </label>
              <CommandButton command="package.downloadSetup">Download {preparedSetup.artifact.fileName}</CommandButton>
            </>
          )}
        </div>
      )}
    </CommandScope>
  );
}
