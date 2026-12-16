import type { ComponentChildren } from "preact";

/** The glyph shown before the trail; it says what kind of document this is at a glance. */
export type DocumentHeaderIcon = "person" | "item" | "enemy" | "settings" | "image" | "audio" | "move" | "effect";

export interface DocumentHeaderProps {
  readonly icon: DocumentHeaderIcon;
  /** Where the document sits, outermost first; the last step is where the author is now (owner, 2026-12-16). */
  readonly trail: readonly string[];
  readonly title: string;
  /** Kept so existing views and tests can still find their own heading. */
  readonly titleClass?: string;
  readonly class?: string;
  /** Actions at the end of the header, such as a viewer's Close. */
  readonly children?: ComponentChildren;
}

/** A file's folders, without the file itself; `\` and `/` both separate them. */
export function documentFolders(path: string): string[] {
  return path.split(/[\\/]/).filter((part) => part !== "").slice(0, -1);
}

/** A file's own name, without its folders. */
export function documentFileName(path: string): string {
  return path.split(/[\\/]/).filter((part) => part !== "").at(-1) ?? path;
}

/**
 * The connected-editor document header: a small breadcrumb line with the document's kind glyph above a large title
 * (owner, 2026-12-16; docs/design/editor-design-language.md). Form editors and media viewers share it so every
 * document opens the same way.
 */
export function DocumentHeader({ icon, trail, title, titleClass, class: extra, children }: DocumentHeaderProps) {
  return <header class={`tkr-document-header${extra === undefined ? "" : ` ${extra}`}`}>
    <div class="tkr-document-header-identity">
      <nav class="tkr-document-header-trail" aria-label="Location">
        <span class="tkr-document-header-icon" data-icon={icon} aria-hidden="true" />
        <ol>
          {trail.map((step, index) => <li key={`${index}:${step}`} aria-current={index === trail.length - 1 ? "location" : undefined}>{step}</li>)}
        </ol>
      </nav>
      <h2 class={titleClass}>{title}</h2>
    </div>
    {children === undefined ? null : <div class="tkr-document-header-actions">{children}</div>}
  </header>;
}
