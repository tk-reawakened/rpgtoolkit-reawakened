---
id: 80
type: bug
title: "Native clip parser can throw for an unresolved YAML alias"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#3175"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3175"
refined: true
hitl: false
risk: low
severity: P2
---

# Native clip parser can throw for an unresolved YAML alias

## Description

Opening a native animation clip whose frame image is an unresolved alias such as `*missing` throws a `ReferenceError` from the YAML library's `toJS()` instead of returning the clip reader's located format-error result. An external-change inspection takes the same path, so the host sees a crash rather than a refusal it can report without overwriting the document.

## Reproduction

```yaml
contract: animation-clip
version: 1.0.0-pre.1
canvas: {width: 32, height: 32}
delay: 0.5
frames:
  - image: *missing
```

Before the fix, `readClip` threw `ReferenceError: Unresolved alias (the anchor must be set before the alias): missing` from `Alias.toJSON` during `document.toJS()`.

## Cause Hypothesis

The clip reader converts the parsed document with `document.toJS()` outside a guard. The YAML parser accepts the unresolved alias as an `Alias` node, and only conversion expands it and throws.

## Acceptance Criteria

1. **Useful refusal, not a crash**
   **Given** a clip with an unresolved alias
   **When** the clip reader inspects it
   **Then** it returns `ok: false` with a `shape` problem, a located line, and the alias reason.
2. **Edits refuse without writing**
   **Given** the same document
   **When** an in-place property edit is attempted
   **Then** it returns the reader refusal and no edited text.
3. **Other clip errors are unchanged**
   **Given** the existing clip reader, writer and edit cases
   **When** the suite runs
   **Then** their results are unchanged.

## References

- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3175
- implementation — `packages/native-data/src/clip.ts` (`readClip`)
- regression — `packages/native-data/test/clip.test.ts`
- contract — `docs/spec/formats/native-animation-clip.md`
- same guard in another native reader — `packages/native-data/src/scene.ts` (`readScene`)

## Notes

- Decision (2026-12-06): adopt the scene reader's located `toJS()` guard and report the first alias node's line; do not repair or resolve the alias.
- This is malformed-file handling; valid clips and ordinary edits are unchanged.
