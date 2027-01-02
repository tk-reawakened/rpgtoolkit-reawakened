---
type: bug
title: "Mum yoga candidate: no real opening mat-scene proof yet"
tracker_id: "#4658"
status: done
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4658"
---

# Mum yoga candidate: no real opening mat-scene proof yet

## Symptom and evidence

The comparison plate alone did not show the pose in the game. Both the opening and the pose are now on main. See the [exported home board at 640×480](../../../media/basic-demo/workbench/people-creatures/proof/candidate-mum-yoga/home.png).

## Acceptance

The mat item uses `yoga-tree.anm` when still and when turning. The installed Demo must retain all supplied Mum clips and individual frames byte for byte.

## Status and ownership

#4658 closed by #5509. The exported game showed all 769 opaque pixels of the pose at entry and after the idle delay.
