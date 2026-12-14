import { defineCommands, type CommandRegistry, type WorkbenchCommand } from "@tk-reawakened/editor-model";
import type { ComponentChildren } from "preact";
import { useEffect, useRef } from "preact/hooks";
import { ABOUT_COMMAND_ID, ABOUT_LINK_COMMAND_IDS, ABOUT_LINKS } from "./about-links.ts";
import { CommandButton, CommandProvider, CommandScope, useEditorCommands } from "./command-scope.tsx";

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
  /** The desktop host's Help command registry; absent in the browser, where links use native navigation. */
  readonly commandRegistry?: CommandRegistry;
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

interface AboutLinkProps {
  readonly commandRegistry: CommandRegistry | undefined;
  readonly command: string;
  readonly href: string;
  readonly children: ComponentChildren;
}

function AboutLink({ commandRegistry, command, href, children }: AboutLinkProps) {
  return commandRegistry === undefined
    ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>
    : <CommandButton command={command} class="tkr-about-link">{children}</CommandButton>;
}

/** The modal About dialog: product, build, licence and third-party attribution. */
export function AboutDialog({ build, licenseUrl, noticesUrl, commandRegistry, onClose }: AboutDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeNotified = useRef(false);
  const finishClose = (): void => {
    if (closeNotified.current) return;
    closeNotified.current = true;
    onClose();
  };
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
    else dialog?.removeAttribute("open");
    finishClose();
  };
  const commands = useEditorCommands(ABOUT_DIALOG_COMMANDS, { close });

  const dialog = (
    <dialog
      ref={dialogRef}
      class="tkr-help-document tkr-about"
      aria-labelledby="tkr-about-title"
      onCancel={(event) => { event.preventDefault(); close(); }}
      onClose={finishClose}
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
        <p>Released under the MIT License. <AboutLink commandRegistry={commandRegistry} command={ABOUT_LINK_COMMAND_IDS.license} href={licenseUrl}>Read the project license</AboutLink>.</p>
        <h3>Third-party software</h3>
        <p>
          Includes the <AboutLink commandRegistry={commandRegistry} command={ABOUT_LINK_COMMAND_IDS.codicons} href={ABOUT_LINKS.codicons}>Codicons icon font</AboutLink> by
          Microsoft, licensed under <AboutLink commandRegistry={commandRegistry} command={ABOUT_LINK_COMMAND_IDS.creativeCommons} href={ABOUT_LINKS.creativeCommons}>CC BY 4.0</AboutLink>.
          {" "}<AboutLink commandRegistry={commandRegistry} command={ABOUT_LINK_COMMAND_IDS.notices} href={noticesUrl}>Read all third-party notices</AboutLink>.
        </p>
      </article>
    </dialog>
  );
  return commandRegistry === undefined
    ? dialog
    : <CommandProvider commands={commandRegistry}>{dialog}</CommandProvider>;
}
