import { defineCommands, type WorkbenchCommand } from "@tk-reawakened/editor-model";
import { useEffect, useRef } from "preact/hooks";
import { ABOUT_COMMAND_ID, ABOUT_LINKS } from "./about-links.ts";
import { CommandButton, CommandScope, useEditorCommands } from "./command-scope.tsx";

export { ABOUT_COMMAND_ID } from "./about-links.ts";

/** What the host knows about the build it is serving. */
export interface AboutBuild {
  /** `canary` for a mainline preview, `release` for a versioned desktop build, or `development` for an unstamped build. */
  readonly channel: "canary" | "release" | "development";
  /** The full commit the build was made from, when the host was told it. */
  readonly commit?: string;
  /** The application version, when the host knows it. */
  readonly version?: string;
}

export interface AboutDialogProps {
  readonly build: AboutBuild;
  /** Where the host serves the project's licence text. */
  readonly licenseUrl: string;
  /** Where the host serves the third-party notices that ship with this build. */
  readonly noticesUrl: string;
  /** Open a fixed external destination through the host instead of the page's navigation APIs. */
  readonly onOpenLink?: (url: string) => void;
  readonly onClose: () => void;
}



/** The `Help > About` command; the host decides where the dialog is drawn. */
export function aboutCommands(open: () => void): readonly WorkbenchCommand[] {
  return [{
    id: ABOUT_COMMAND_ID,
    category: "Help",
    label: "About TK Reawakened",
    description: "Show which build of the editor this is, its licence and the third-party notices. It changes no project file.",
    run: open,
  }];
}

interface AboutCommandContext {
  close(): void;
}

const ABOUT_DIALOG_COMMANDS = defineCommands<AboutCommandContext>([
  { id: "about.close", label: "Close About", description: "Close the About dialog and return to the editor.", category: "Help", run: (context) => context.close() },
]);

function buildText(build: AboutBuild): string {
  const short = build.commit?.slice(0, 7);
  if (build.channel === "canary") return short === undefined ? "Canary build" : `Canary build ${short}`;
  if (build.channel === "release") return short === undefined ? "Release build" : `Release build ${short}`;
  return short === undefined ? "Development build" : `Development build ${short}`;
}

/** The modal About dialog: product, build, licence and third-party attribution. */
export function AboutDialog({ build, licenseUrl, noticesUrl, onOpenLink, onClose }: AboutDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null || dialog.open) return;
    if (typeof dialog.showModal === "function") dialog.showModal();
    else {
      dialog.setAttribute("open", "");
      dialog.querySelector<HTMLElement>("[autofocus]")?.focus();
    }
  }, []);

  const close = (): void => {
    const dialog = dialogRef.current;
    if (dialog?.open && typeof dialog.close === "function") dialog.close();
    else {
      dialog?.removeAttribute("open");
      onClose();
    }
  };
  const commands = useEditorCommands(ABOUT_DIALOG_COMMANDS, { close });
  const openLink = (event: { readonly currentTarget: HTMLAnchorElement; preventDefault(): void }): void => {
    if (onOpenLink === undefined) return;
    event.preventDefault();
    onOpenLink(event.currentTarget.href);
  };

  return (
    <dialog
      ref={dialogRef}
      class="tkr-help-document tkr-about"
      aria-labelledby="tkr-about-title"
      onCancel={(event) => { event.preventDefault(); close(); }}
      onClose={onClose}
    >
      <CommandScope commands={commands} as="header" class="tkr-help-document-header">
        <h2 id="tkr-about-title">About TK Reawakened</h2>
        <CommandButton command="about.close" class="tkr-help-document-close" autofocus>Close</CommandButton>
      </CommandScope>
      <article class="tkr-help-document-body">
        <p><strong>TK Reawakened editor</strong></p>
        <dl class="tkr-about-facts">
          <dt>Build</dt>
          <dd class="tkr-about-build">{buildText(build)}</dd>
          {build.version === undefined ? null : <>
            <dt>Version</dt>
            <dd class="tkr-about-version">{build.version}</dd>
          </>}
          {build.commit === undefined ? null : <>
            <dt>Commit</dt>
            <dd><code class="tkr-about-commit">{build.commit}</code></dd>
          </>}
        </dl>
        {build.channel === "canary"
          ? <p>This canary is built from the latest code. Projects kept in this browser may stop opening after a format change, so keep a copy of anything you care about.</p>
          : null}
        <p>TK Reawakened is its own product. It opens and plays RPG Toolkit 3 games, but it is not a version of RPG Toolkit.</p>
        <h3>Licence</h3>
        <p>Released under the MIT License. <a href={licenseUrl} target="_blank" rel="noopener noreferrer" onClick={openLink}>Read the project license</a>.</p>
        <h3>Third-party software</h3>
        <p>
          Includes the <a href={ABOUT_LINKS.codicons} target="_blank" rel="noopener noreferrer" onClick={openLink}>Codicons icon font</a> by
          Microsoft, licensed under <a href={ABOUT_LINKS.creativeCommons} target="_blank" rel="noopener noreferrer" onClick={openLink}>CC BY 4.0</a>.
          {" "}<a href={noticesUrl} target="_blank" rel="noopener noreferrer" onClick={openLink}>Read all third-party notices</a>.
        </p>
      </article>
    </dialog>
  );
}
