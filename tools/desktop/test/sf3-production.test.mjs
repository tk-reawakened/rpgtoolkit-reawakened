import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

import { installWasmProvenance } from "@tk-reawakened/runner-web/testing";
import { bindSf3ProofDocument, installSf3ProofInstrumentation } from "../sf3-production.mjs";

test("SF3 instrumentation assigns a new document identity on each injected navigation", async () => {
  let script = null;
  const page = {
    async send(method, params) {
      if (method === "Page.addScriptToEvaluateOnNewDocument") {
        script = params.source;
        return { identifier: "sf3-observer" };
      }
      return {};
    },
  };
  const installationToken = await installSf3ProofInstrumentation(page, { proofWorkletUrl: "app://proof/worklet.js" });
  const provenanceInvocation = `      (${installWasmProvenance.toString()})("page");`;
  const end = script.indexOf(provenanceInvocation);
  assert.notEqual(end, -1, "captured observer has an executable per-document setup prefix");
  const initializer = script.slice(0, end);
  let entropy = 0;
  const crypto = {
    getRandomValues(bytes) {
      entropy += 1;
      bytes.fill(entropy);
      return bytes;
    },
  };
  const documentToken = () => {
    const window = {};
    runInNewContext(initializer, { window, crypto, Uint8Array });
    assert.equal(window.__tkrSf3ProofInstallationToken, installationToken);
    return window.__tkrSf3ProofDocumentToken;
  };
  assert.notEqual(documentToken(), documentToken(), "same-installation reloads have distinct document tokens");
});

test("SF3 evidence rejects a same-URL document replacement between readiness and final capture", async () => {
  const activeDocument = {
    href: "app://player/game.html?package=/private/user/game.tpk",
    loaderId: "first-loader",
    installationToken: "probe-installation",
    documentToken: "first-document",
  };
  let finalCaptureStarted = false;
  const page = {
    async send(method) {
      assert.equal(method, "Page.getFrameTree");
      return { frameTree: { frame: { id: "main-frame", loaderId: activeDocument.loaderId, url: activeDocument.href } } };
    },
  };
  const evaluate = async (expression) => {
    if (expression.includes("installationToken: window.__tkrSf3ProofInstallationToken")) {
      return {
        href: activeDocument.href,
        installationToken: activeDocument.installationToken,
        documentToken: activeDocument.documentToken,
      };
    }

    const installationMatch = expression.match(/window\.__tkrSf3ProofInstallationToken !== ("[^"]+")/);
    const documentMatch = expression.match(/window\.__tkrSf3ProofDocumentToken !== ("[^"]+")/);
    assert.ok(installationMatch, "evaluation carries the installation binding guard");
    assert.ok(documentMatch, "evaluation carries the per-document binding guard");
    if (JSON.parse(installationMatch[1]) !== activeDocument.installationToken
      || JSON.parse(documentMatch[1]) !== activeDocument.documentToken) {
      throw new Error("desktop SF3 proof document changed after its first committed navigation");
    }
    if (expression.includes("window.__readinessEvidence")) return { ready: true };
    if (expression.includes("window.__finalCaptureEvidence")) {
      finalCaptureStarted = true;
      return { captured: true };
    }
    throw new Error("unexpected SF3 test evaluation");
  };

  const context = await bindSf3ProofDocument(page, {
    frameId: "main-frame",
    loaderId: "first-loader",
  }, {
    proofDocumentToken: "probe-installation",
    expectedPageUrl: activeDocument.href,
  }, evaluate, async () => {});

  assert.equal(context.frameId, "main-frame");
  assert.equal(context.loaderId, "first-loader");
  assert.deepEqual(await context.evaluate("window.__readinessEvidence"), { ready: true });

  activeDocument.loaderId = "replacement-loader";
  activeDocument.documentToken = "replacement-document";
  // Reload keeps the URL and probe installation token; only document identity changes.
  assert.equal(activeDocument.href, context.href);
  await assert.rejects(context.evaluate("window.__finalCaptureEvidence"), /document changed/);
  assert.equal(finalCaptureStarted, false, "the replacement page must not contribute final audio/decoder evidence");
});
