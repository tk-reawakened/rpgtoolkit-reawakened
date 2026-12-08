---
id: 95
type: bug
title: "CI jobs stay queued for hours without a runner"
parent: none
covers: []
after: []
tracker_id: "#4731"
remote: "https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4731"
assignee: ""
refined: false
hitl: true
risk: medium
severity: P1
---

# CI jobs stay queued for hours without a runner

## Description

Pull-request runs of the `CI` workflow queue their hosted-runner jobs for hours and nothing starts. Every protected `gate` check waits on them, so no pull request can pass its checks. The cause is not known. A person with access to the organisation's Actions settings and to GitHub Support may be needed to find it, so this ticket is `hitl`.

## Reproduction

Observed read-only on 2026-12-05 between 22:36Z and 22:45Z, nothing changed or cancelled:

1. Open the `changes` job of run 47567557439 (draft PR #4659, head `84ea295bc6`), job 145822669222, label `ubuntu-24.04`. It is `queued` with an empty `runner_name` and no steps, created 20:48:33Z, so queued for about 1h48m. A runner should be assigned within minutes.
2. Compare earlier runs. Runs created 14:27Z to 14:34Z had their `changes` job start in 6 to 8 minutes. The `changes` job of run 47557136240, created 19:01:26Z, started 21:00:49Z, about 2 hours later, and passed. Its 20 or more dependent jobs, created 21:01:08Z, had not started. Walking runs newest first, no run created after 19:23Z had any job with a runner.
3. Count the queue. This repository had 200 or more queued `CI` runs, oldest created 14:35Z and newest 22:35Z, and no run in progress. The other four repositories in the organisation had no queued or running runs.
4. Check what is configured. Repository and organisation both report zero self-hosted runners. Actions is enabled with all actions allowed. The repository is public and the organisation plan is `free`.
5. Check the platform. githubstatus.com showed all systems operational and no open incident at that time. The last Actions incident was resolved 2026-12-04.

## Cause Hypothesis

Unknown. The observations above do not establish a cause, and no cause is assumed here. Two things were seen and are recorded only as observations, not as causes:

- `ci.yml` has no `concurrency` group, so each push to a pull-request branch queues a full run even when a newer push supersedes it. One branch alone had dozens of queued runs.
- Organisation budgets for actions, packages, git_lfs and codespaces exist with amount 0 and `prevent_further_usage: true`, while December Actions usage shows net amount 0. A blocked job would normally fail rather than queue, so this is not shown to matter.

## Acceptance Criteria

1. **A pull-request run gets runners and reports.**
   **Given** a pull-request run is created while no other `CI` run is queued or running
   **When** its jobs are queued
   **Then** each job starts on a hosted runner within minutes and the run reports through the `gate` check; the observed cause is recorded in Notes with its evidence
2. **The cause and the fix are shown by evidence, not assumed.**
   **Given** the stall in the reproduction
   **When** the cause is found and the change that addresses it is made
   **Then** the ticket records the run or job ids that showed the stall before the change, those that completed after it, and what separated the two; a change that only cancels or hides queued runs does not satisfy this
3. **Or: no change is needed, with proof.**
   **Given** the reproduction
   **When** it is repeated on the current repository and organisation settings
   **Then** runners are assigned normally, or the platform confirms and resolves the delay, with the evidence recorded in Notes; this supersedes 1 and 2

## References

- issue — https://github.com/tk-reawakened/rpgtoolkit-reawakened/issues/4731
- run — https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/47567557439, job 145822669222
- run — https://github.com/tk-reawakened/rpgtoolkit-reawakened/actions/runs/47557136240
- pull request — https://github.com/tk-reawakened/rpgtoolkit-reawakened/pull/4659

## Notes

- Open question: what stops hosted runners being assigned to queued `CI` jobs after about 19:00Z on 2026-12-05? Answering it is part of this ticket's work.
- Boundary: queued runs of other pull requests are not cancelled and no billing, budget or repository setting is changed as part of recording this ticket.
- Assumption: severity P1, because no pull request can pass its protected checks while this holds and there is no workaround inside the repository. The owner confirms or corrects it.
