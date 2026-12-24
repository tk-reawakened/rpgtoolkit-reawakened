const REPOSITORY = "https://github.com/tk-reawakened/rpgtoolkit-reawakened";
const SPEC_PREFIX = `${REPOSITORY}/blob/main/docs/spec/`;
const SAVE_LIMITATION = `${REPOSITORY}/issues/2207`;
const SPEC_TARGET = /^(?:[a-z0-9_-]+\/)*[a-z0-9_-]+\.md#[a-z0-9_-]+$/i;

/** Match the literal destination: no credentials, queries, dot segments or URL normalization. */
export function isAllowedHelpLink(value: unknown): value is string {
  return value === SAVE_LIMITATION
    || (typeof value === "string" && value.startsWith(SPEC_PREFIX) && SPEC_TARGET.test(value.slice(SPEC_PREFIX.length)));
}

/** Route a native primary click (including keyboard activation) without exposing an IPC call to the page. */
export function openHelpDocumentLink(event: MouseEvent, open: (url: string) => void): void {
  if (!event.isTrusted || event.defaultPrevented || event.button !== 0
    || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || !(event.target instanceof Element)) return;
  const anchor = event.target.closest(".tkr-help-document-body a[href]");
  if (!(anchor instanceof HTMLAnchorElement)) return;
  const href = anchor.getAttribute("href");
  if (!isAllowedHelpLink(href)) return;
  event.preventDefault();
  open(href);
}
