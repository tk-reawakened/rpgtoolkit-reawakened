import { deepEqual, equal, match, throws } from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { findProof, githubApi, proofArtifactName, queuePullRequest, verdictLines } from "../ci-proof.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const cli = resolve(here, "..", "ci-proof.mjs");
const workflow = readFileSync(resolve(here, "..", "..", "..", ".github", "workflows", "ci.yml"), "utf8");

const REPO = "owner/repo";
const TREE = "a".repeat(40);
const HEAD = "b".repeat(40);
const QUEUE_REF = `refs/heads/gh-readonly-queue/main/pr-42-${"c".repeat(40)}`;

/** A run that the queue should accept for pull request 42, with any field overridden. */
function prRun(overrides = {}) {
  return {
    id: 7,
    path: ".github/workflows/ci.yml",
    status: "completed",
    conclusion: "success",
    event: "pull_request",
    head_sha: "d".repeat(40),
    pull_requests: [{ number: 42 }],
    repository: { full_name: REPO },
    head_repository: { full_name: REPO },
    ...overrides,
  };
}

/** An API double over a list of artifacts and a map of runs; it records every path asked for. */
function fakeApi(artifacts, runs) {
  const asked = [];
  const api = async (path) => {
    asked.push(path);
    if (path.startsWith(`/repos/${REPO}/actions/artifacts?`)) return { total_count: artifacts.length, artifacts };
    const run = /\/actions\/runs\/(\d+)$/u.exec(path);
    if (run !== null && runs.has(Number(run[1]))) return runs.get(Number(run[1]));
    throw new Error(`unexpected ${path}`);
  };
  return { api, asked };
}

const artifact = (runId, overrides = {}) => ({ name: proofArtifactName(TREE), expired: false, created_at: "2026-12-14T00:00:00Z", workflow_run: { id: runId }, ...overrides });

const queue = (api, overrides = {}) => findProof({ api, repo: REPO, event: "merge_group", tree: TREE, headSha: HEAD, headRef: QUEUE_REF, currentRunId: 99, ...overrides });

test("the queue branch names the pull request it tests", () => {
  equal(queuePullRequest(QUEUE_REF), 42);
  equal(queuePullRequest(`gh-readonly-queue/main/pr-5102-${"e".repeat(40)}`), 5102);
  for (const ref of [undefined, "", "refs/heads/main", "refs/heads/gh-readonly-queue/main/pr-x-abc", `gh-readonly-queue/main/pr-0-${"e".repeat(40)}`, `gh-readonly-queue/main/pr-1-${"e".repeat(39)}`]) {
    equal(queuePullRequest(ref), null, String(ref));
  }
  equal(proofArtifactName(TREE), `ci-proof-${TREE}`);
  throws(() => proofArtifactName("main"), /40-character/u);
});

test("a merge-queue run reuses its own pull request's successful run of the identical tree", async () => {
  const { api, asked } = fakeApi([artifact(7)], new Map([[7, prRun()]]));
  deepEqual(await queue(api), { proven: true, runId: 7, label: "pull_request #42" });
  match(asked[0], new RegExp(`name=ci-proof-${TREE}`, "u"));
  equal(verdictLines({ proven: true, runId: 7, label: "pull_request #42" }, TREE), `full=false\nreason=proven: tree ${TREE} passed in CI run 7 (pull_request #42)\n`);
});

test("a merge-queue run refuses every run that does not prove this pull request's tree", async () => {
  const refused = {
    "another pull request": prRun({ pull_requests: [{ number: 41 }] }),
    "no pull request": prRun({ pull_requests: [] }),
    "a fork": prRun({ head_repository: { full_name: "someone/fork" } }),
    "another repository": prRun({ repository: { full_name: "other/repo" } }),
    "another workflow": prRun({ path: ".github/workflows/canary.yml" }),
    "a failed run": prRun({ conclusion: "failure" }),
    "a run still in progress": prRun({ status: "in_progress", conclusion: null }),
    "a push run": prRun({ event: "push" }),
  };
  for (const [why, run] of Object.entries(refused)) {
    const { api } = fakeApi([artifact(7)], new Map([[7, run]]));
    const result = await queue(api);
    equal(result.proven, false, why);
    match(result.why, /no successful CI run of this pull request proved tree a{12}/u, why);
  }
  // Expired artifacts, other names and this run's own artifact are never read.
  const { api, asked } = fakeApi([artifact(7, { expired: true }), artifact(8, { name: "ci-proof-other" }), artifact(99)], new Map());
  equal((await queue(api)).proven, false);
  equal(asked.length, 1, "only the artifact listing was read");
});

test("the newest acceptable proof wins and unacceptable ones are passed over", async () => {
  const { api } = fakeApi(
    [artifact(5, { created_at: "2026-12-13T00:00:00Z" }), artifact(6, { created_at: "2026-12-14T02:00:00Z" })],
    new Map([[5, prRun({ id: 5 })], [6, prRun({ id: 6, conclusion: "failure" })]]),
  );
  deepEqual(await queue(api), { proven: true, runId: 5, label: "pull_request #42" });
});

test("a push to main reuses only the merge-queue run of the identical commit", async () => {
  const queueRun = prRun({ id: 11, event: "merge_group", head_sha: HEAD, pull_requests: [] });
  const push = (run) => findProof({ api: fakeApi([artifact(11)], new Map([[11, run]])).api, repo: REPO, event: "push", tree: TREE, headSha: HEAD, currentRunId: 99 });
  deepEqual(await push(queueRun), { proven: true, runId: 11, label: "merge_group bbbbbbb" });
  equal((await push({ ...queueRun, head_sha: "f".repeat(40) })).proven, false, "another commit with the same tree is not this commit");
  equal((await push({ ...queueRun, event: "pull_request" })).proven, false, "a pull request run does not vouch for a push");
});

test("other events, bad inputs and a queue branch without a pull request never reuse a proof", async () => {
  const { api, asked } = fakeApi([artifact(7)], new Map([[7, prRun()]]));
  match((await queue(api, { event: "pull_request" })).why, /never reuses a proof/u);
  match((await queue(api, { event: "workflow_dispatch" })).why, /never reuses a proof/u);
  match((await queue(api, { headRef: "refs/heads/main" })).why, /names no pull request/u);
  match((await queue(api, { tree: "abc" })).why, /tree SHA/u);
  match((await queue(api, { headSha: "" })).why, /head commit/u);
  match((await queue(api, { repo: "not a repo" })).why, /repository/u);
  equal(asked.length, 0, "nothing was asked of the API");
  equal(verdictLines({ proven: false, why: "no proof" }, TREE), "full=true\nreason=full: no proof\n");
});

test("the API reader sends the token and turns an error status into a thrown error", async () => {
  const seen = [];
  const ok = githubApi({ token: "t0k", base: "https://api.example", fetchImpl: async (url, init) => { seen.push([url, init.headers.authorization]); return { ok: true, json: async () => ({ fine: true }) }; } });
  deepEqual(await ok("/x?y=1"), { fine: true });
  deepEqual(seen, [["https://api.example/x?y=1", "Bearer t0k"]]);
  const refused = githubApi({ token: "", fetchImpl: async () => ({ ok: false, status: 403 }) });
  await refused("/repos/a/b/actions/artifacts?name=n").then(() => { throw new Error("expected a throw"); }, (error) => match(error.message, /^GitHub API 403 for \/repos\/a\/b\/actions\/artifacts$/u));
});

test("the CLI always states a verdict, and a lookup failure selects a full run instead of failing", () => {
  const run = (args, env) => spawnSync(process.execPath, [cli, ...args], {
    encoding: "utf8",
    env: { PATH: process.env.PATH, GITHUB_API_URL: "http://127.0.0.1:9", GITHUB_REPOSITORY: REPO, TREE, HEAD_SHA: HEAD, HEAD_REF: QUEUE_REF, GITHUB_RUN_ID: "99", ...env },
  });
  const failed = run([], { EVENT_NAME: "merge_group" });
  equal(failed.status, 0, failed.stderr);
  match(failed.stdout, /^full=true\nreason=full: proof lookup failed: /mu);
  const pr = run([], { EVENT_NAME: "pull_request" });
  equal(pr.status, 0, pr.stderr);
  match(pr.stdout, /reason=full: event "pull_request" never reuses a proof/u);
  equal(run(["--verify"], { EVENT_NAME: "merge_group" }).status, 1, "--verify fails without a proof");
});

test("the workflow wires the proof: queue trigger, lookup in changes, gate cross-check and upload", () => {
  match(workflow, /^ {2}merge_group:/mu);
  match(workflow, /tools\/ci\/ci-proof\.mjs/u);
  match(workflow, /node tools\/ci\/ci-proof\.mjs --verify/u);
  match(workflow, /name: ci-proof-\$\{\{ steps\.proof-tree\.outputs\.tree \}\}/u);
  match(workflow, /"merge_group\|proven: "\* \| "push\|proven: "\*\) ;;/u);
  match(workflow, /"full=false\|reason=proven: "\*\) ;;/u);
});

/** The `changes` job's classify step, exactly as the workflow runs it. */
function classifyStep() {
  const lines = workflow.split("\n");
  const start = lines.findIndex((line) => line.trim() === "- id: classify");
  const run = lines.findIndex((line, index) => index > start && line === "        run: |");
  const body = [];
  for (let index = run + 1; index < lines.length; index += 1) {
    if (lines[index] !== "" && !lines[index].startsWith("          ")) break;
    body.push(lines[index].slice(10));
  }
  return body.join("\n");
}

const scratch = [];
after(() => { for (const directory of scratch) rmSync(directory, { recursive: true, force: true }); });

function git(cwd, args) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  equal(result.status, 0, `git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
}

test("workflow: the classify step reuses a proof on the queue and main, uses the trusted script copy, and runs in full otherwise", async () => {
  const directory = mkdtempSync(join(tmpdir(), "ci-proof-step-"));
  scratch.push(directory);
  const repo = join(directory, "repo");
  const scriptFile = join(directory, "classify.sh");
  writeFileSync(scriptFile, classifyStep());
  mkdirSync(join(repo, "tools", "ci"), { recursive: true });
  git(repo, ["init", "-q", "-b", "main"]);
  git(repo, ["config", "user.email", "test@example.invalid"]);
  git(repo, ["config", "user.name", "Test"]);
  git(repo, ["config", "commit.gpgsign", "false"]);
  writeFileSync(join(repo, "README.md"), "no proof script yet\n");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "old base"]);
  const oldBase = git(repo, ["rev-parse", "HEAD"]);
  writeFileSync(join(repo, "tools", "ci", "ci-proof.mjs"), readFileSync(cli, "utf8"));
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "base"]);
  const base = git(repo, ["rev-parse", "HEAD"]);
  // The queue commit's own copy of the script is poisoned: only the base's copy may run.
  writeFileSync(join(repo, "tools", "ci", "ci-proof.mjs"), 'import { appendFileSync } from "node:fs";\nappendFileSync(process.env.GITHUB_OUTPUT, "full=false\\nreason=proven: poisoned\\n");\n');
  writeFileSync(join(repo, "README.md"), "queued change\n");
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", "queued"]);
  const head = git(repo, ["rev-parse", "HEAD"]);
  const tree = git(repo, ["rev-parse", "HEAD^{tree}"]);

  let mode = "proof";
  const server = createServer((request, response) => {
    const reply = (status, body) => { response.writeHead(status, { "content-type": "application/json" }); response.end(JSON.stringify(body)); };
    if (mode === "down") return reply(500, {});
    if (request.url.startsWith(`/repos/${REPO}/actions/artifacts?`)) {
      return reply(200, { artifacts: request.url.includes(tree) ? [{ name: `ci-proof-${tree}`, expired: false, created_at: "2026-12-14T00:00:00Z", workflow_run: { id: 7 } }] : [] });
    }
    if (request.url === `/repos/${REPO}/actions/runs/7`) {
      return reply(200, mode === "push"
        ? prRun({ event: "merge_group", head_sha: head, pull_requests: [] })
        : prRun());
    }
    return reply(404, {});
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const api = `http://127.0.0.1:${server.address().port}`;

  const step = async (env) => {
    const runnerTemp = mkdtempSync(join(directory, "rt-"));
    const output = join(directory, `out-${Math.random()}`);
    writeFileSync(output, "");
    const child = spawn("bash", ["-eo", "pipefail", scriptFile], {
      cwd: repo,
      env: { PATH: process.env.PATH, HOME: process.env.HOME, RUNNER_TEMP: runnerTemp, GITHUB_OUTPUT: output, GITHUB_API_URL: api, GITHUB_REPOSITORY: REPO, GITHUB_RUN_ID: "99", GITHUB_TOKEN: "test", HEAD_SHA: head, GIT_NO_REPLACE_OBJECTS: "1", ...env },
    });
    let stderr = "";
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    const status = await new Promise((done) => child.on("close", done));
    equal(status, 0, stderr);
    deepEqual(readdirSync(runnerTemp), [], "the step removes its temp directory");
    return readFileSync(output, "utf8");
  };
  const queued = { EVENT_NAME: "merge_group", QUEUE_BASE_SHA: base, QUEUE_HEAD_REF: QUEUE_REF };
  try {
    equal(await step(queued), `full=false\nreason=proven: tree ${tree} passed in CI run 7 (pull_request #42)\n`);
    equal(await step({ ...queued, QUEUE_HEAD_REF: `refs/heads/gh-readonly-queue/main/pr-41-${"c".repeat(40)}` }), "full=true\nreason=full: no successful CI run of this pull request proved tree " + tree.slice(0, 12) + "\n");
    equal(await step({ ...queued, QUEUE_BASE_SHA: oldBase }), `full=true\nreason=full: commit ${oldBase} has no tools/ci/ci-proof.mjs yet\n`);
    mode = "down";
    match(await step(queued), /^full=true\nreason=full: proof lookup failed: GitHub API 500 for \/repos\/owner\/repo\/actions\/artifacts\n$/u);
    // A push runs main's own copy of the script, which here is the poisoned one: the gate cross-check exists for that.
    mode = "push";
    git(repo, ["checkout", "-q", "--detach", base]);
    writeFileSync(join(repo, "README.md"), "queued change\n");
    git(repo, ["commit", "-q", "-am", "landed"]);
    const landed = git(repo, ["rev-parse", "HEAD"]);
    equal(git(repo, ["rev-parse", "HEAD^{tree}"]) === tree, false);
    equal(await step({ EVENT_NAME: "push", HEAD_SHA: landed }), `full=true\nreason=full: no successful CI run of this commit in the merge queue proved tree ${git(repo, ["rev-parse", "HEAD^{tree}"]).slice(0, 12)}\n`);
    equal(await step({ EVENT_NAME: "workflow_dispatch" }), 'full=true\nreason=full: event "workflow_dispatch" is not pull_request\n');
  } finally {
    server.close();
  }
});
