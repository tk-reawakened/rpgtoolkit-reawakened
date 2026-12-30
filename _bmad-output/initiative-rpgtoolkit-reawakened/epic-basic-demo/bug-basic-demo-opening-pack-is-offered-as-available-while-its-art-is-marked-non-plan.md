---
title: 'Gate unapproved BASIC DEMO starter'
type: 'bugfix'
ticket: 'bug-basic-demo-opening-pack-is-offered-as-available-while-its-art-is-marked-non'
created: '2026-12-30'
status: 'draft'
baseline_revision: '094a27a19785f432ae6345515e3b35662e508ccb'
route: 'oneshot'
route_source: 'auto'
risk: 'medium'
review: ''
review_source: ''
lenses_ran: []
review_loop_iteration: 0
context: []
---
<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">
## Intent
**Problem:** The BASIC DEMO starter is selectable despite unverified Hero and Mum provenance and pending review.
**Approach:** Make the starter unavailable with a truthful reason and refuse attempts to create it without writes. Do not change rights claims or infer approval.
</frozen-after-approval>
## Implementation Notes
The proposed gate disables the main BASIC DEMO creator path, including its title, in both editors. The pack remains bundled; that is not approval. The manifest still says Hero and Mum tool terms are not verified. Owner direction dedicates project-held rights only, and #4562 still awaits visual approval. An owner decision is needed before this proposal can merge.

Installer/game proofs use an explicitly test-only fixture; those proofs do not approve the art and do not exercise the production Demo-title join while the gate is closed. The VS Code New Project command tests still assume the Demo can be selected: the focused missing-title test fails and the other affected cases were not reworked. The owner has deprioritized VS Code work, so this remains a draft, not a ready change.

PR #4561 closed without merging; replacement #4750 merged as 72c6ea367f30cb36ed6b0ecf02e91fc2d13d0586.
## Plan Change Log
## Review Triage Log
## Verification
**Commands:**
- Run the focused editor-model tests and relevant browser creator flow; an unavailable selection must write nothing.
