---
id: 79
type: bug
title: "Flow-map field removal may mistake a comment comma for its separator"
parent: none
covers: []
after: []
assignee: ""
tracker_id: "#3181"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3181"
refined: true
hitl: false
risk: low
severity: P2
---

# Flow-map field removal may mistake a comment comma for its separator

## Description

`removeClipProperty` edits a flow mapping in place. When the previous entry ends with a comment before the separator, and that comment contains a comma, `planRemove` used `text.indexOf(",", previousEnd)` and removed the comma inside the comment instead of the flow-mapping separator. The comment changed and the real separator survived.

## Reproduction

Remove `frames[0].sound` from this valid clip:

```yaml
contract: animation-clip
version: 1.0.0-pre.1
canvas: {width: 32, height: 32}
delay: 0.5
frames:
  - {image: bitmap/walk.png # front, then back
    , sound: media/step.wav}
```

Before the fix the result was `# front then back` with the comma removed and a trailing `, }`. The expected result keeps the comment text and removes the separator and the pair, leaving `- {image: bitmap/walk.png # front, then back\n    }`, which the clip reader accepts.

## Cause Hypothesis

The separator is not a YAML node, so the code searched for the first comma in the source slice. That can be a comma inside a comment when the comment precedes the separator on its own line.

## Acceptance Criteria

1. **Comment text is preserved**
   **Given** a flow mapping whose previous entry has a comment containing a comma before the separator
   **When** the next field is removed
   **Then** the comment is unchanged, the separator is removed, and the result parses.
2. **Ordinary layouts are unchanged**
   **Given** the existing flow-mapping remove cases, including a comma before the comment
   **When** a field is removed
   **Then** their exact text expectations still pass.
3. **The separator is found outside comments**
   **Given** the same layout with a hash or comma in the comment
   **When** the edit runs
   **Then** the removed comma is the flow separator, not a character in the comment.

## References

- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3181
- implementation — `packages/native-data/src/clip.ts` (`planRemove`)
- regression — `packages/native-data/test/clip.test.ts`
- contract — `docs/spec/formats/native-animation-clip.md`

## Notes

- Decision (2026-12-06): scan the separator outside comment spans; fail closed if no separator is found rather than removing comment text.
- This is malformed-edit safety for an uncommon authored layout; it does not change ordinary block-style clips.
