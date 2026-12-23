const FOCUSABLE = "a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]";

/** Keep Tab and Shift+Tab inside a dialog: past its last control comes its first, and the other way round. */
export function trapTab(event: KeyboardEvent, dialog: Element): void {
  if (event.key !== "Tab") return;
  const controls = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((control) => control.tabIndex >= 0 && control.closest("[hidden]") === null);
  const [first] = controls;
  const last = controls.at(-1);
  if (first === undefined || last === undefined) { event.preventDefault(); return; }
  const focused = document.activeElement;
  // A container that holds focus without being a Tab stop counts as an edge too.
  if (controls.some((control) => control === focused) && focused !== (event.shiftKey ? first : last)) return;
  event.preventDefault();
  (event.shiftKey ? last : first).focus();
}
