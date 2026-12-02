---
id: 69
type: bug
title: "Held walking resets the character animation"
tracker_id: "#3914"
remote: https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3914
parent: none
covers: []
after: []
refined: true
hitl: false
risk: medium
severity: P3
---

# Held walking resets the character animation

## Description

A character slides instead of animating while the player holds a direction in pixel movement. Walking should advance the selected animation across consecutive movement steps.

## Reproduction

Use an unobstructed board, pixel movement mode 1 or 2, and a multi-frame walk animation whose delay exceeds one movement interval. Hold a direction through several steps. Position advances, but the walk frame repeatedly resets instead of completing its cycle.

## Cause Hypothesis

Completing each short step marks the character as waiting before the animation phase. That phase treats the step boundary as a stop and resets its playback clock.

## Acceptance Criteria

1. Given a multi-frame walk, when a direction remains held across steps in movement modes 0, 1 and 2, then the displayed frames advance at their authored delay without restarting at step boundaries.
2. Given a moving character, when input is released or movement is blocked, then movement finishes or stops under the existing rules and the character returns to standing and subsequently idle animation. Turning selects the correct directional walk.
3. Given focused regression checks, when they run, then they cover continuous walking, release, blocking, turning and idle timing, fail for the original defect and finish under the ordinary test time limit.
4. Alternatively, if current main already behaves correctly, record reproducible proof that no fix is needed.
5. Verify the animation on the actual browser player surface, using normal held-direction input. The owner's exact running game and mode were not inspected; report the tested fixture and do not claim that it was the owner's session.

## Boundaries

Keep movement distances, collision rules, script wait completion, phase order and save format unchanged. Do not consult legacy source.

## References

- report — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/3914
- specification — docs/spec/engine/movement-and-collision.md#e-21
- focused checks — [implementation plan](bug-held-walk-animation-plan.md#verification)

## Notes

- Decision: Owner requested the fix on 2026-12-02 and authorized repairing the ticket store to continue.
- Risk: medium because animation shares actor state with movement and script waits.
