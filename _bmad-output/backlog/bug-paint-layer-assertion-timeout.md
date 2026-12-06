---
id: 85
type: bug
title: "New Paint Layer is refused while its pixel preview is still loading"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#4783"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4783"
refined: true
hitl: false
risk: low
severity: P3
---

# New Paint Layer is refused while its pixel preview is still loading

## Description

`browser (editor-web)` intermittently fails `browser native pixel New Paint Layer selects a transparent cel and saves manifest-only` at `tools/browser/tests/editor-artwork.spec.ts:4614`. Retrying the assertion with a 10 s bound still saw zero layer options; the page status said `Pixel authoring is busy or disposed.` The same head passes on a less loaded runner.

## Evidence

- #4775 run 47614160687, job 145970573902: failed, then passed on the rerun.
- #4776 run 47618439566, job 145983975904: failed; final run 47620546494, job 145990537046 passed.
- #4788 run 47661255407, job 146119862772: failed again after the assertion bound was raised to 10 s. The error context's page status was `Pixel authoring is busy or disposed.`
- The test selects the `ink` layer and immediately clicks **New Paint Layer**. Selecting the layer starts an asynchronous preview that holds the authoring preparation lease; `addLayer` uses `tryAcquire` and is refused while the preview still owns it.
- The New Paint Layer command had no `previewing` guard, so the button stayed enabled during that interval and the click was accepted only to be rejected by the authoring port.
- Failures clustered while several full CI runs were executing concurrently; the same head passed once load dropped.

## Cause

The pixel editor loads its preview asynchronously but only tracks the `busy` flag used by accepted edits. A click on **New Paint Layer** during the preview reaches `authoring.addLayer`, whose `tryAcquire()` returns `null` and rejects with the busy message. Raising the assertion timeout cannot help because the click was already lost. The editor must not offer the action while the preview owns the lease, and a click that races the repaint must wait for the in-flight preview rather than submit immediately.

## Acceptance Criteria

1. **The action is unavailable while previewing**
   **Given** a layer selection starts a preview
   **When** the preview is in flight
   **Then** **New Paint Layer** is disabled and its command says to wait for the preview.
2. **A raced click still adds the layer**
   **Given** a click arrives before the previewing state repaints the disabled button
   **When** the in-flight preview settles
   **Then** `addLayer` runs after it and the layer is added instead of being refused as busy.
3. **The browser proof is stable under load**
   **Given** several copies of the proof run concurrently
   **When** the browser lane runs
   **Then** the layer option appears without a busy refusal or timeout failure.
4. **A missing layer still fails**
   **Given** the editor never adds the paint layer
   **When** the bounded assertion runs
   **Then** it fails rather than passing.

## References

- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4783
- implementation — `packages/editor-ui/src/artwork-pixel-editor.tsx`
- regression — `tools/browser/tests/editor-artwork.spec.ts`, `packages/editor-ui/test/artwork-pixel-editor.test.ts`
- authoring lease — `packages/editor-model/src/artwork-source-pixel-authoring.ts` (`tryAcquire`)
- related — #4301 (the New Paint Layer proof), #2322 (permanent fast-test exception)
- failed jobs — run 47614160687 job 145970573902; run 47618439566 job 145983975904; run 47661255407 job 146119862772

## Notes

- Decision (2026-12-06): disable the command while `previewing`, await the latest preview before `addLayer`, and keep the explicit 10 s assertion bound and 30 s test bound. The first two changes remove the lost click; the bound still fails for a genuinely missing layer.
- The unit test fails before the guard (the command reports enabled during a held preview) and passes after it. The browser proof passed five concurrent repeats (5/5) locally.
