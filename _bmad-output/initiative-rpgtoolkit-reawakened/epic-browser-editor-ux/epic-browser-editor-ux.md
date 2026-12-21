---
type: epic
title: "Simplify the browser editor around the active task"
parent: initiative-rpgtoolkit-reawakened
covers: ["CAP-15","CAP-16","CAP-18"]
assignee: ""
risk: medium
tracker_id: "#5234"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5234"
---

# Simplify the browser editor around the active task

## Outcome

Creators can find the next action without reading standing instructions, keep the document in view and follow familiar controls between editors. The [audit](../../../docs/design/browser-editor-audit-2026-12-20.md) records the baseline for each requirement.

## Requirements

| ID | Upstream | Outcome |
| --- | --- | --- |
| UX-1 | CAP-15 | Lead with New project and available open or import actions, keep optional tips and the tutorial compact with their existing preferences and progress, and give the wizard a consistent storage label. |
| UX-2 | CAP-15 | Reuse the first-run storage label, show short choices and a selection summary, disclose file lists and attribution on request, and keep the destination and Create action within easy reach. |
| UX-3 | CAP-18 | Restrict automatic drawer content to the active task and reclaim space when there is no inspector, preserving explicit drawer choices, keyboard access and brush state. |
| UX-4 | CAP-15 | Keep the active tool, brush, layer and zoom easy to read, consolidate layer editing, and put secondary actions, guide visibility and key instructions within reach without covering the art. Keep one active selection shared by the outline, canvas and inspector. |
| UX-5 | CAP-15 | Use the shared board selection to lead with identity and relevant geometry or activation fields, moving storage operations into a named disclosure with clear renumbering consequences before confirmation. |
| UX-6 | CAP-15 | Use a shared reference row for portrait and move choices, keep Choose and Open distinct, summarize unlock conditions, and expose binding and slot details on demand. |
| UX-7 | CAP-16 | Reuse existing field, unit and error patterns to express effects, chances and costs with short labels and values, keeping raw encoding out of ordinary editing. |
| UX-8 | CAP-15 | Keep Find a command and results prominent, reveal the selected signature and Insert action in context, and route full explanations to Help. |
| UX-9 | CAP-16 | Keep selection, zoom, shared scope and impact visible, move optional gesture and compatibility details behind named controls, and avoid repeating source metadata. |
| UX-10 | CAP-18 | Use the command registry for consistent short labels, accessible names and hints, retaining descriptive Help, existing command IDs and useful search terms. |
| UX-11 | CAP-18 | Put meaningful versions and restore actions first, disclose storage accounting on request and keep real capacity warnings and restore consequences visible. |
| UX-12 | CAP-15 | Distinguish running once from saving a named setup, surface the chosen target and release version, and disclose file details while keeping exclusions, blockers and output choices clear before release. |
| UX-13 | CAP-18 | Consolidate repeated controls or copy patterns left across the changed views, preserving specialist layout and behaviour and keeping the shared sectioned form work in #5112. |

## Done when

Ship these changes in the browser editor. Compare the same BASIC DEMO tasks at 1440 × 900 and 1024 × 768, including keyboard navigation, before and after each change. Use short phrases of at most three words per product label or message, including tooltips and disclosures. Keep creator content, code, filenames and values intact. Keep consequences and recovery visible. Reuse existing controls and registered commands. Check keyboard access, focus return and errors inside collapsed sections. Context changes must preserve drafts, active selection and save state. Check the result against [the proposed guidelines](https://github.com/tk-reawakened/rpgtoolkit-reawakened/blob/dbfd9985150a6b2c2afa686b827a5a7cb3431799/docs/design/editor-design-language.md#consistency-across-editors).

## Boundaries

Use the existing shared editor, commands and host services. Keep current file formats and project contents, including notices, intact. Keep long explanations in Help. No extension or runtime work. Existing issues #4999, #5232, #3748 and #5112 retain their scope and parentage.

## Notes

The first story exercises the welcome screen through browser storage and backup. The wizard reuses the destination language. Object editing follows the board's shared selection. Other areas can use the existing workbench independently. The closing sweep checks for duplicated controls after all views have changed. The design reference is on PR #5233. Confirm its final wording at implementation time.

## References

- [Epic #5234](https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/5234)
- [Shared editor design language](../../../docs/design/editor-design-language.md)
- [Browser host scope](../../../docs/adr/0049-browser-editor-is-the-go-live-host.md)
- [Command registry](../../../docs/adr/0038-every-editor-action-is-a-registered-command.md)
