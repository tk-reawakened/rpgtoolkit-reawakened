import { randomBytes } from "node:crypto";
import { createReadStream, statSync } from "node:fs";
import { createServer } from "node:http";
import { execFileSync } from "node:child_process";
import { extname, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { readAppleProofAssetSnapshot, serveAppleProofSnapshotAsset } from "./apple-host-audio-proof-assets.mjs";

const root = resolve(fileURLToPath(new URL("../../packages/runner-mobile/dist/", import.meta.url)));
if (process.platform !== "darwin") throw new Error("macOS Safari proof server must run on the same macOS host as Safari");
const osVersion = execFileSync("sw_vers", ["-productVersion"], { encoding: "utf8" }).trim();
if (!/^\d+(?:\.\d+){1,2}$/.test(osVersion)) throw new Error(`sw_vers returned an invalid macOS version: ${JSON.stringify(osVersion)}`);
const portArg = process.argv.indexOf("--port");
const port = Number(portArg < 0 ? process.env.PORT ?? 4176 : process.argv[portArg + 1]);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`invalid proof server port: ${port}`);
const runToken = randomBytes(32).toString("hex");
const proofPageUrl = `http://127.0.0.1:${port}/?run=${runToken}`;
const proofAssets = readAppleProofAssetSnapshot(root);
const contentTypes = new Map([
  [".html", "text/html; charset=utf-8"], [".js", "text/javascript; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"], [".json", "application/json; charset=utf-8"],
  [".wasm", "application/wasm"], [".tpk", "application/octet-stream"],
]);
function observeSafariIdentity(request, runTokens, pageNonces) {
  const requestedRunToken = runTokens.length === 1 ? runTokens[0] : null;
  const requestedPageNonce = pageNonces.length === 1 ? pageNonces[0] : null;
  const requestedPageUrl = requestedRunToken === runToken ? proofPageUrl : null;
  const failure = (reason, frontmostBundleId = null, currentTabUrl = null) => ({
    source: "osascript-frontmost-safari-current-tab",
    verified: false,
    preflightVerified: false,
    binding: "preflight-only-active-safari-page-runtime-nonce-challenge",
    pageRuntimeAuthenticated: false,
    preflightPageRuntimeAuthenticated: false,
    captureBoundToReport: false,
    authenticationScope: "Preflight only: Safari active-tab JavaScript nonce checked before capture; neither the player capture nor the final report is authenticated.",
    frontmostBundleId,
    currentTabUrl,
    requestedPageUrl,
    failure: reason,
  });
  if (runTokens.length !== 1 || requestedRunToken !== runToken) {
    return failure("metadata request is not bound to the active server-issued run token");
  }
  if (pageNonces.length !== 1 || !/^[a-f0-9]{64}$/.test(requestedPageNonce ?? "")) {
    return failure("metadata request lacks the per-page runtime challenge");
  }
  if (request.headers.host !== `127.0.0.1:${port}`) return failure("proof server requires the exact 127.0.0.1 origin");
  let frontmostBundleId;
  try {
    frontmostBundleId = execFileSync("osascript", ["-e",
      'tell application "System Events" to get bundle identifier of first process whose frontmost is true'],
    { encoding: "utf8", timeout: 3000 }).trim();
  } catch (error) {
    return failure(`System Events could not independently identify the frontmost application: ${String(error)}`);
  }
  if (frontmostBundleId !== "com.apple.Safari") {
    return failure(`frontmost application is ${frontmostBundleId || "unknown"}, not Safari`, frontmostBundleId);
  }
  let currentTabUrl;
  let safariVersion;
  let safariPageNonce;
  try {
    currentTabUrl = execFileSync("osascript", ["-e",
      'tell application "Safari" to get URL of current tab of front window'],
    { encoding: "utf8", timeout: 3000 }).trim();
    safariVersion = execFileSync("osascript", ["-e", 'tell application "Safari" to get version'],
      { encoding: "utf8", timeout: 3000 }).trim();
    safariPageNonce = execFileSync("osascript", ["-e",
      'tell application "Safari" to do JavaScript "window.__tkrAppleProofPageNonce" in current tab of front window'],
    { encoding: "utf8", timeout: 3000 }).trim();
  } catch (error) {
    return failure(`Safari Apple Events could not read the active tab, runtime challenge, or version; enable Develop > Allow JavaScript from Apple Events and macOS Automation access: ${String(error)}`, frontmostBundleId);
  }
  const preflightPageRuntimeAuthenticated = currentTabUrl === proofPageUrl && safariPageNonce === requestedPageNonce;
  const preflightVerified = preflightPageRuntimeAuthenticated && /^\d+(?:\.\d+)+$/.test(safariVersion);
  return {
    source: "osascript-frontmost-safari-current-tab",
    verified: false,
    preflightVerified,
    binding: "preflight-only-active-safari-page-runtime-nonce-challenge",
    pageRuntimeAuthenticated: false,
    preflightPageRuntimeAuthenticated,
    captureBoundToReport: false,
    authenticationScope: "Preflight only: Safari active-tab JavaScript nonce checked before capture; neither the player capture nor the final report is authenticated.",
    ...(preflightVerified ? { runToken } : {}),
    frontmostBundleId,
    currentTabUrl,
    requestedPageUrl,
    safariVersion,
    ...(!preflightVerified ? { failure: currentTabUrl !== proofPageUrl
      ? "frontmost Safari tab is not the exact local proof page for this server run"
      : "request nonce did not match the active Safari page runtime challenge or Safari version was not exact" }
      : { failure: "pre-capture Safari observation is not bound to the final report" }),
  };
}

const server = createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://127.0.0.1");
  if (url.pathname === "/__apple-proof-host-metadata.json") {
    response.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
    response.end(JSON.stringify({
      platform: process.platform,
      osVersion,
      browserIdentity: observeSafariIdentity(request, url.searchParams.getAll("run"), url.searchParams.getAll("pageNonce")),
    }));
    return;
  }
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch { response.writeHead(400); response.end("bad path"); return; }
  const relative = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const path = resolve(root, relative);
  if (path !== root && !path.startsWith(`${root}${sep}`)) { response.writeHead(404); response.end("not found"); return; }
  if (serveAppleProofSnapshotAsset(response, relative, proofAssets)) return;
  try {
    if (!statSync(path).isFile()) { response.writeHead(404); response.end("not found"); return; }
  } catch { response.writeHead(404); response.end("not found"); return; }
  response.writeHead(200, { "Content-Type": contentTypes.get(extname(path)) ?? "application/octet-stream", "Cache-Control": "no-store" });
  createReadStream(path).pipe(response);
});
server.listen(port, "127.0.0.1", () => {
  console.log(`Apple proof server: ${proofPageUrl} (macOS ${osVersion})`);
  console.log("Operator: enable Safari Develop > Allow JavaScript from Apple Events; if prompted, allow this terminal/launcher to control System Events and Safari in System Settings > Privacy & Security > Automation.");
});
