const SPEC_PREFIX = "https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/main/docs/spec/";
const SPEC_TARGET = /^(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.md#[a-z0-9_-]+$/i;

/** Match the literal destination: no credentials, queries, dot segments or URL normalization. */
export function isAllowedSpecLink(value: unknown): value is string {
  return typeof value === "string" && value.startsWith(SPEC_PREFIX) && SPEC_TARGET.test(value.slice(SPEC_PREFIX.length));
}

/** Route a native primary click (including keyboard activation) without exposing an IPC call to the page. */
export function openHelpDocumentLink(event: MouseEvent, open: (url: string) => void): void {
  if (!event.isTrusted || event.defaultPrevented || event.button !== 0
    || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !(event.target instanceof Element)) return;
  const anchor = event.target.closest(".tkr-help-document-body a[href]");
  if (!(anchor instanceof HTMLAnchorElement)) return;
  const href = anchor.getAttribute("href");
  if (!isAllowedSpecLink(href)) return;
  event.preventDefault();
  open(href);
}
