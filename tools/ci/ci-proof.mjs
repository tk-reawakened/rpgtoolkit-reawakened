// Proven trees for the merge queue (ADR 0016, amendment "Merge queue: reuse a proven tree").
//
// A successful CI run records the tree it tested as an artifact named `ci-proof-<tree sha>` (the last step of
// `gate`). A later run of the same files may then defer its heavy steps instead of repeating them:
//
// * a `merge_group` run reuses only its own pull request's successful `pull_request` run of the identical tree;
// * a `push` to `main` reuses only the successful `merge_group` run of the identical commit.
//
// Everything else, including any error talking to the API, is a stated `full:` verdict: running everything is
// always safe, so a lookup problem must never block a merge.

import { appendFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const PROOF_PREFIX = "ci-proof-";
export const CI_WORKFLOW_PATH = ".github/workflows/ci.yml";

const SHA = /^[0-9a-f]{40}$/u;
const REPO = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u;

/** The artifact name a successful run uploads for the tree it tested. */
export function proofArtifactName(tree) {
  if (typeof tree !== "string" || !SHA.test(tree)) throw new Error("a proof names a 40-character lowercase tree SHA");
  return `${PROOF_PREFIX}${tree}`;
}

/** The pull request a merge-queue branch is testing, from `gh-readonly-queue/<base>/pr-<number>-<sha>`; else null. */
export function queuePullRequest(headRef) {
  if (typeof headRef !== "string") return null;
  const match = /(?:^|\/)gh-readonly-queue\/.+\/pr-([1-9][0-9]{0,9})-[0-9a-f]{40}$/u.exec(headRef);
  return match === null ? null : Number(match[1]);
}

/**
 * Look for a run that proves `tree`.
 *
 * @param {{
 *   api: (path: string) => Promise<any>,
 *   repo: string,
 *   event: string,
 *   tree: string,
 *   headSha: string,
 *   headRef?: string,
 *   currentRunId?: number,
 * }} options
 * @returns {Promise<{ proven: true, runId: number, label: string } | { proven: false, why: string }>}
 */
export async function findProof({ api, repo, event, tree, headSha, headRef, currentRunId }) {
  if (typeof repo !== "string" || !REPO.test(repo)) return { proven: false, why: "the repository name is not valid" };
  if (typeof tree !== "string" || !SHA.test(tree)) return { proven: false, why: "the tree SHA is not valid" };
  if (typeof headSha !== "string" || !SHA.test(headSha)) return { proven: false, why: "the head commit SHA is not valid" };

  let accepts;
  if (event === "merge_group") {
    const number = queuePullRequest(headRef);
    if (number === null) return { proven: false, why: "the merge-queue branch names no pull request" };
    accepts = (run) => run.event === "pull_request"
      && Array.isArray(run.pull_requests) && run.pull_requests.some((pull) => pull?.number === number)
      && `pull_request #${number}`;
  } else if (event === "push") {
    accepts = (run) => run.event === "merge_group" && run.head_sha === headSha && `merge_group ${headSha.slice(0, 7)}`;
  } else {
    return { proven: false, why: `event ${JSON.stringify(String(event))} never reuses a proof` };
  }

  const name = proofArtifactName(tree);
  const listing = await api(`/repos/${repo}/actions/artifacts?name=${encodeURIComponent(name)}&per_page=100`);
  const artifacts = Array.isArray(listing?.artifacts) ? listing.artifacts : [];
  const candidates = artifacts
    .filter((artifact) => artifact?.name === name && artifact.expired !== true && Number.isSafeInteger(artifact.workflow_run?.id))
    .filter((artifact) => artifact.workflow_run.id !== currentRunId)
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  for (const artifact of candidates) {
    const run = await api(`/repos/${repo}/actions/runs/${artifact.workflow_run.id}`);
    if (run?.path !== CI_WORKFLOW_PATH) continue;
    if (run.status !== "completed" || run.conclusion !== "success") continue;
    if (run.repository?.full_name !== repo || run.head_repository?.full_name !== repo) continue;
    const label = accepts(run);
    if (typeof label === "string") return { proven: true, runId: run.id, label };
  }
  return { proven: false, why: `no successful CI run of ${event === "push" ? "this commit in the merge queue" : "this pull request"} proved tree ${tree.slice(0, 12)}` };
}

/** The two verdict lines the `changes` job publishes, in the classifier's format. */
export function verdictLines(result, tree) {
  if (result.proven) return `full=false\nreason=proven: tree ${tree} passed in CI run ${result.runId} (${result.label})\n`;
  return `full=true\nreason=full: ${result.why}\n`;
}

/** A GitHub REST reader over `fetch`; any non-2xx answer throws. */
export function githubApi({ token, base = "https://api.github.com", fetchImpl = fetch }) {
  return async (path) => {
    const response = await fetchImpl(`${base}${path}`, {
      headers: {
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
    });
    if (!response.ok) throw new Error(`GitHub API ${response.status} for ${path.split("?")[0]}`);
    return response.json();
  };
}

/**
 * CLI. Reads EVENT_NAME, TREE, HEAD_SHA, HEAD_REF, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_TOKEN and GITHUB_API_URL.
 * Default mode writes `full=` and `reason=` to `$GITHUB_OUTPUT` (or stdout) and always exits 0.
 * `--verify` exits 1 unless a proof is found, for `gate`'s cross-check.
 */
async function runCli() {
  const verify = process.argv.includes("--verify");
  const env = process.env;
  const tree = env.TREE ?? "";
  let result;
  try {
    const runId = Number(env.GITHUB_RUN_ID);
    result = await findProof({
      api: githubApi({ token: env.GITHUB_TOKEN, base: env.GITHUB_API_URL || "https://api.github.com" }),
      repo: env.GITHUB_REPOSITORY ?? "",
      event: env.EVENT_NAME ?? "",
      tree,
      headSha: env.HEAD_SHA ?? "",
      headRef: env.HEAD_REF ?? "",
      ...(Number.isSafeInteger(runId) ? { currentRunId: runId } : {}),
    });
  } catch (error) {
    result = { proven: false, why: `proof lookup failed: ${(error instanceof Error ? error.message : String(error)).replace(/[\r\n]+/gu, " ")}` };
  }
  console.log(result.proven ? `proof: tree ${tree} passed in CI run ${result.runId} (${result.label})` : `proof: none - ${result.why}`);
  if (verify) {
    process.exitCode = result.proven ? 0 : 1;
    return;
  }
  const lines = verdictLines(result, tree);
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, lines);
  else process.stdout.write(lines);
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  await runCli();
}
