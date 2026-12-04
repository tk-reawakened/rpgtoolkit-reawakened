---
id: 76
type: bug
title: "Monaco editor bundles its vulnerable vendored DOMPurify copy"
parent: none
covers: []
after: []
assignee: ""
refined: true
hitl: false
risk: medium
severity: P2
tracker_id: "#4165"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4165"
---

# Monaco editor bundles its vulnerable vendored DOMPurify copy

## Description

The browser editor's production bundle includes the older DOMPurify file copied inside Monaco, even though the workspace resolves Monaco's declared DOMPurify dependency to patched version 3.5.0. The browser editor must use the patched dependency at runtime. Production VS Code editor bundles must not ship Monaco's older vendored sanitizer; if they do not bundle Monaco, record that evidence rather than adding Monaco to them. No application exploit is claimed by this report.

## Reproduction

1. Use Monaco 0.57.0 with the workspace override resolving its declared `dompurify` dependency to 3.5.0.
2. Inspect Monaco's `esm/vs/base/browser/domSanitize.js`: its sanitizer import points to `./dompurify/dompurify.js` (vendored DOMPurify 3.4.15), not the declared dependency.
3. Build the production browser editor and VS Code editor webview bundles and inspect their esbuild metafile inputs. The reported defect is reproduced if the browser bundle includes the vendored sanitizer instead of resolving DOMPurify 3.5.0.

Expected: the browser editor bundle uses resolved DOMPurify 3.5.0 and does not include Monaco's vendored implementation. VS Code production editor bundles do not ship that vendored implementation; if they include no Monaco sanitizer, record that evidence.

## Cause Hypothesis

Monaco imports its copied DOMPurify file by a relative path. Package-manager resolution of Monaco's declared dependency cannot affect that import, so the dependency override fixes the audit tree but not the sanitizer code bundled by editor entry points.

## Acceptance Criteria

1. **Production editor artifacts do not ship Monaco's vendored sanitizer.** Given the production browser and VS Code editor build entries, when each bundle is built with its production options, then the browser metafile identifies the resolved DOMPurify 3.5.0 module and excludes Monaco's vendored DOMPurify source; the VS Code editor bundle either resolves DOMPurify 3.5.0 or has no Monaco/DOMPurify sanitizer input and does not ship Monaco's vendored source.
2. **The artifact check detects the original browser defect.** Given the browser artifact check, when Monaco's import is temporarily restored to its original relative path in a disposable verification, then the check fails for the vendored sanitizer input; restoring the package patch makes the same check pass. The VS Code bundle check passes only if it uses the patched sanitizer or does not bundle Monaco's vendored sanitizer.
3. **Existing sanitizer behavior remains covered.** Given the existing Monaco interaction and sanitization tests, when the relevant focused tests run, then they pass without weakening CSP, adding a host fallback, or replacing Monaco's sanitizer behavior. Do not claim an exploit unless the test demonstrates one.
4. **The dependency and its terms remain reproducible.** Given a frozen install and the shipped notices, when dependency, license and provenance checks run, then the patched Monaco package and lockfile resolve reproducibly and notices identify the changed Monaco import and applicable DOMPurify releases and terms.
5. **Or no change is needed, with proof.** Given the current production browser and VS Code editor entries, when both artifact checks and the focused existing sanitization tests run, then the browser already uses DOMPurify 3.5.0 and VS Code already excludes Monaco's vendored source; evidence is recorded in the plan. This supersedes criteria 1–4.

## References
- parent — none

- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4165
- related work — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/2322
- security advisory — https://github.com/advisories/GHSA-hrxw-jjj6-2g2j
- dependency and bundle policy — docs/guardrails.md, G6
- dependency audit — _bmad-output/backlog/bug-dompurify-350-production-audit.md, issue #4110

## Notes

- Decision: The owner authorized autonomous prerequisite fixes for #2322. The implementation reserved backlog id 76 on 2026-12-04. This ticket tracks the existing issue #4165; do not create another issue or alter #2322's runtime/UI scope.
- Decision: Use a narrow package patch to redirect Monaco's existing sanitizer import to its declared dependency. Do not copy sanitizer code, add a host fallback, weaken CSP, or ignore the audit.
- Risk: medium; shipping an older sanitizer could increase exposure to malicious editor Markdown, but this ticket does not establish that the application is exploitable.
