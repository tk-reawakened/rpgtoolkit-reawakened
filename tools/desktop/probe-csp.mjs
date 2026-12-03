// This probe runs in the real Electron page; it is slower than a unit test because it reloads a live game.
import { build } from "esbuild";
import { randomUUID } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { evaluateSf2Playback } from "./worklet-decoder-verdict.mjs";
export const SF2_METER_EVALUATION_TIMEOUT_MS = 150_000;

export const evaluateLongMeterCapture = (evaluate, runnerFilename, workletFilename, probeName) => evaluate(
  `import('/apps/desktop/${runnerFilename}').then(m => m.${probeName}('/apps/desktop/${workletFilename}'))`,
  { timeoutMs: SF2_METER_EVALUATION_TIMEOUT_MS },
);


export async function verifySf2AfterDecoderRejection(evaluate, runnerFilename, workletFilename, pendingPhase) {
  const pageDecoderPendingBeforeMeasurement = await evaluate("window.__decoderProbePending");
  const pageDecoderLifecycleBeforeMeasurement = await evaluate("window.__decoderProbeLifecycle");
  const playback = await evaluateLongMeterCapture(evaluate, runnerFilename, workletFilename, "probeSf2WhileDecoderPending");
  const pageDecoderPending = await evaluate("window.__decoderProbePending");
  const pageDecoderLifecycle = await evaluate("window.__decoderProbeLifecycle");
  const rejectedBefore = pageDecoderLifecycleBeforeMeasurement?.rejected;
  const pendingBefore = pageDecoderLifecycleBeforeMeasurement?.pending;
  const pendingAfter = pageDecoderLifecycle?.pending;
  const verdict = evaluateSf2Playback({
    pageDecoderPending,
    expectedPageDecoderPending: false,
    playback,
  });
  const lifecycleValid = pageDecoderPendingBeforeMeasurement === false
    && typeof rejectedBefore === "number" && rejectedBefore >= 1
    && pendingBefore === 0
    && pageDecoderLifecycleBeforeMeasurement?.events?.some(({ state }) => state === "rejected") === true
    && pageDecoderPending === false && pendingAfter === 0;
  if (!verdict.ok || !lifecycleValid) {
    const failures = [...verdict.failures];
    if (!lifecycleValid && !failures.includes("page-decoder-state-mismatch")) failures.push("page-decoder-state-mismatch");
    throw new Error(`SF2 production PCM failed after the page decoder was rejected (${failures.join(",")}): ${JSON.stringify({
      verdict, pageDecoderPendingBeforeMeasurement, pageDecoderLifecycleBeforeMeasurement,
      pageDecoderPending, pageDecoderLifecycle, pendingPhase, playback,
    })}`);
  }
  return {
    playback,
    pageDecoderPendingBeforeMeasurement,
    pageDecoderLifecycleBeforeMeasurement,
    pageDecoderPending,
    pageDecoderLifecycle,
  };
}

export async function probeDesktopCsp(page, evaluate, root, sleep) {
  const id = randomUUID();
  const filename = `desktop-csp-probe-${id}.js`;
  const output = join(root, "apps", "desktop", filename);
  const workletFilename = `desktop-worklet-probe-${id}.js`;
  const workletOutput = join(root, "apps", "desktop", workletFilename);
  const runnerFilename = `desktop-worklet-runner-${id}.js`;
  const runnerOutput = join(root, "apps", "desktop", runnerFilename);
  const waitFor = async (expression) => {
    for (let n = 0; n < 150; n += 1) {
      try { if (await evaluate(expression)) return; } catch (error) {
        if (!/context|navigation/i.test(String(error))) throw error;
      }
      await sleep(100);
    }
    let observed;
    try {
      observed = await evaluate(`({ tick: window.__live?.tick ?? null, error: window.__live?.error ?? null,
        status: document.querySelector('#live-status')?.textContent ?? null })`);
    } catch (error) {
      observed = { unavailable: String(error) };
    }
    throw new Error(`desktop CSP probe timed out: ${expression}; last observed ${JSON.stringify(observed)}`);
  };
  try {
    // Run in the loaded app:// player, not an HTTP stand-in or a DevTools-injected script (which bypasses CSP).
    // CDP only creates the element; Chromium must decide whether its inline body may execute.
    const inline = await evaluate(`new Promise((resolve) => {
      const probe = document.createElement('script');
      const playerScript = [...document.scripts].find((script) => new URL(script.src, location.href).pathname === '/apps/desktop/player-desktop-live.js');
      const result = { url: location.href, tick: window.__live?.tick ?? null, board: window.__live?.board ?? null,
        playerScript: playerScript?.src ?? null, executed: false, violation: null };
      const finish = () => {
        document.removeEventListener('securitypolicyviolation', onViolation);
        probe.remove();
        result.executed = window.__desktopInlineCspProbe === true;
        delete window.__desktopInlineCspProbe;
        resolve(result);
      };
      const timer = setTimeout(finish, 2000);
      const onViolation = (event) => {
        if (event.effectiveDirective !== 'script-src-elem' || event.blockedURI !== 'inline') return;
        result.violation = { directive: event.effectiveDirective, blockedURI: event.blockedURI };
        clearTimeout(timer);
        finish();
      };
      document.addEventListener('securitypolicyviolation', onViolation);
      probe.textContent = 'window.__desktopInlineCspProbe = true';
      document.head.appendChild(probe);
    })`);
    if (!inline.url.startsWith("app://player/") || inline.tick === null || inline.tick <= 0 || inline.board === null
      || inline.playerScript !== "app://player/apps/desktop/player-desktop-live.js" || inline.executed
      || inline.violation?.directive !== "script-src-elem" || inline.violation.blockedURI !== "inline") {
      throw new Error(`desktop inline CSP enforcement failed: ${JSON.stringify(inline)}`);
    }
    await build({ entryPoints: [join(root, "packages/synth/test/browser-csp-probe.mjs")], outfile: output, bundle: true, format: "esm", platform: "browser", target: "chrome120", logLevel: "silent" });
    const sound = await evaluate(`import('/apps/desktop/${filename}').then(m => m.probeCompressedAudio())`);
    if (!sound.ended || sound.energy <= 0.0001 || !sound.evalBlocked) throw new Error(`desktop CSP/audio probe failed: ${JSON.stringify(sound)}`);
    await build({
      entryPoints: [join(root, "packages/runner-web/src/audio-worklet.ts")], outfile: workletOutput,
      bundle: true, format: "iife", platform: "browser", target: "chrome120", logLevel: "silent",
      banner: { js: readFileSync(join(root, "packages/runner-web/test/worklet-decoder-banner.js"), "utf8") },
    });
    await build({ entryPoints: [join(root, "packages/runner-web/test/worklet-decoder-probe.mjs")], outfile: runnerOutput, bundle: true, format: "esm", platform: "browser", target: "chrome120", logLevel: "silent" });
    const race = await evaluate(`import('/apps/desktop/${runnerFilename}').then(m => m.probeWorkletDecoder('/apps/desktop/${workletFilename}'))`);
    if (race.before !== 0 || race.during !== 0 || race.after <= 0.0001) throw new Error(`worklet decoder race: ${JSON.stringify(race)}`);
    const cueReadiness = await evaluate(`import('/apps/desktop/${runnerFilename}').then(m => m.probeCueReadiness('/apps/desktop/${workletFilename}'))`);
    if (cueReadiness.early !== 0 || cueReadiness.scheduled.length !== 1
      || cueReadiness.scheduled[0].track !== "music" || cueReadiness.scheduled[0].positionTicks !== 30) {
      throw new Error(`worklet cue readiness/late drop failed: ${JSON.stringify(cueReadiness)}`);
    }
    const workletFailure = await evaluate(`import('/apps/desktop/${runnerFilename}').then(m => m.probeWorkletFailure('/apps/desktop/${workletFilename}'))`);
    if (!String(workletFailure.detail).includes("worklet-decoder-probe-failure")
      || workletFailure.pcmEnergy <= 0.0001 || workletFailure.plainEnergy <= 0.0001) {
      throw new Error(`worklet decoder failure or ordinary audio: ${JSON.stringify(workletFailure)}`);
    }
    const fallback = await evaluateLongMeterCapture(evaluate, runnerFilename, workletFilename, "probeGraphFallback");
    if (fallback.retained !== "plain" || fallback.energy <= 0.0001 || !fallback.reset || fallback.restored !== "plain") {
      throw new Error(`worklet bank fallback/reset failed: ${JSON.stringify(fallback)}`);
    }
    const isolation = await evaluate(`import('/apps/desktop/${runnerFilename}').then(m => m.probePendingIsolation('/apps/desktop/${workletFilename}'))`);
    if (isolation.paused !== 0 || isolation.muted !== 0 || isolation.stopped !== 0
      || isolation.resumed <= 0.0001 || isolation.unrelated <= 0.0001 || isolation.superseded <= 0.0001 || !isolation.reset) {
      throw new Error(`pending decoder blocked independent audio: ${JSON.stringify(isolation)}`);
    }
    for (const replacement of ["plain", "none", "compressed"]) {
      const installed = await evaluate(`import('/apps/desktop/${runnerFilename}').then(m => m.probeReleasedSupersession('/apps/desktop/${workletFilename}', '${replacement}'))`);
      const expected = replacement === "none" ? null : replacement;
      if (installed.length !== 1 || installed[0] !== expected) {
        throw new Error(`stale bank installed after decoder release (${replacement}): ${JSON.stringify(installed)}`);
      }
    }

    // Exercise the actual desktop graph and status display with the decoder rejected in its own realm.
    await page.send("Page.enable");
    const injection = await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `{
      const addModule = AudioWorklet.prototype.addModule;
      AudioWorklet.prototype.addModule = function(url, options) {
        if (new URL(url, location.href).pathname === '/apps/desktop/audio-worklet.js') {
          return addModule.call(this, new URL('/apps/desktop/${workletFilename}', location.href).href, options);
        }
        return addModule.call(this, url, options);
      };
      const Original = window.AudioWorkletNode;
      window.AudioWorkletNode = class extends Original {
        constructor(context, name, options) {
          super(context, name, options);
          if (name === 'tkr-pcm-processor') {
            window.__probeProcessor = this;
            window.__probeControl = new Original(context, 'decoder-probe-control');
            window.__probeControl.connect(context.destination);
            window.__probeContext = context;
          }
        }
      };
    }` });
    await page.send("Page.reload");
    await waitFor("!!window.__probeControl");
    // The failure is displayed on a game tick; do not start its timeout before the reloaded game can advance.
    await waitFor("window.__live?.tick > 0 || !!window.__live?.error");
    const reloaded = await evaluate("window.__live");
    if (reloaded.error !== undefined) throw new Error(`desktop failed to start before worklet failure probe: ${JSON.stringify(reloaded)}`);
    await evaluate(`(() => {
      window.__audioErrorHashReads = 0;
      const engine = window.__session.engine;
      const stateHash = engine.stateHash.bind(engine);
      engine.stateHash = () => { window.__audioErrorHashReads += 1; return stateHash(); };
      return true;
    })()`);
    await evaluate(`fetch('/packages/synth/test/fixtures/test-minimal.sf3').then(r => r.arrayBuffer()).then(bytes => {
      window.__probeProcessor.port.postMessage({kind:'message', message:{kind:'setBank', bankKind:'soundfont', bank:{source:'bundled',id:'test',sha256:null}, bankBytes:new Uint8Array(bytes), bankSha:'test'}});
      window.__probeContext.resume();
      window.__probeControl.port.postMessage({kind:'reject'});
      return true;
    })`);
    await waitFor("document.querySelector('#live-status')?.textContent.includes('worklet-decoder-probe-failure')");
    const audioErrorPresentation = await evaluate(`(() => {
      window.__tkrDiagnostics(true);
      window.__tkrDiagnostics(false);
      const status = document.querySelector('#live-status');
      return { hidden: status.hidden, text: status.textContent, diagnostics: window.__tkrDiagnostics(), hashReads: window.__audioErrorHashReads };
    })()`);
    if (audioErrorPresentation.hidden || audioErrorPresentation.diagnostics || audioErrorPresentation.hashReads !== 0
      || !audioErrorPresentation.text.startsWith('audio: ') || !audioErrorPresentation.text.includes('worklet-decoder-probe-failure')) {
      throw new Error(`desktop audio error presentation failed: ${JSON.stringify(audioErrorPresentation)}`);
    }
    await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: injection.identifier });
    await evaluate("delete window.__probeControl; delete window.__live; true");
    await page.send("Page.reload");
    await waitFor("window.__live?.tick > 0 || !!window.__live?.error");
    if (await evaluate("!!window.__live?.error")) throw new Error("desktop failed to restart after worklet failure probe");

    // Defer the real WebAssembly initializer before the next document executes. An unguarded player would start
    // immediately and could open a compressed bank before its decoder is ready.
    await page.send("Page.enable");
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `{
      const query = Document.prototype.querySelector;
      Document.prototype.querySelector = function(selector) {
        if (selector === '#screen') window.__desktopPassedDecoderGate = true;
        return query.call(this, selector);
      };
      const original = WebAssembly.instantiate;
      const lifecycle = window.__decoderProbeLifecycle = {
        calls: 0, attempts: 0, pending: 0, released: 0, rejected: 0, passedThrough: 0, decoderCallsite: null, events: [],
      };
      WebAssembly.instantiate = (...args) => {
        const stack = new Error('decoder probe WebAssembly.instantiate').stack?.split('\\n').slice(1, 7).join('\\n') ?? null;
        const callsite = stack?.split('\\n')[1]?.trim() ?? null;
        if (callsite === null) throw new Error('decoder probe could not identify the WebAssembly callsite');
        const id = ++lifecycle.calls;
        if (lifecycle.decoderCallsite !== null && callsite !== lifecycle.decoderCallsite) {
          lifecycle.passedThrough += 1;
          lifecycle.events.push({ id, state: 'passed-through', callsite, stack });
          return original(...args);
        }
        lifecycle.decoderCallsite ??= callsite;
        return new Promise((resolve, reject) => {
          const attempt = { id, state: 'pending', callsite, stack };
          lifecycle.attempts += 1;
          lifecycle.events.push(attempt);
          lifecycle.pending += 1;
          window.__decoderProbePending = lifecycle.pending > 0;
          const settle = (state) => {
            if (attempt.state !== 'pending') throw new Error('decoder probe request settled more than once');
            attempt.state = state;
            lifecycle.pending -= 1;
            lifecycle[state] += 1;
            window.__decoderProbePending = lifecycle.pending > 0;
          };
          window.__resolveWasmProbe = () => {
            settle('released');
            original(...args).then(resolve, reject);
          };
          window.__rejectWasmProbe = () => {
            settle('rejected');
            reject(new Error('decoder-probe-failure'));
          };
        });
      };
    }` });
    await page.send("Page.reload");
    await waitFor("typeof window.__resolveWasmProbe === 'function'");
    // Decoder initialization is deliberately unresolved here: a host without the decoder must keep running.
    await waitFor("window.__desktopPassedDecoderGate === true && (window.__live?.tick > 0 || !!window.__live?.error)");
    const pending = await evaluate("({ passedGate: window.__desktopPassedDecoderGate === true, tick: window.__live?.tick ?? -1, error: window.__live?.error })");
    if (!pending.passedGate || pending.tick <= 0 || pending.error !== undefined) {
      throw new Error(`desktop game did not remain playable while decoder initialization was pending: ${JSON.stringify(pending)}`);
    }
    const sf2WhilePending = await evaluateLongMeterCapture(evaluate, runnerFilename, workletFilename, "probeSf2WhileDecoderPending");
    const decoderStillPending = await evaluate("window.__decoderProbePending");
    const decoderLifecycleStillPending = await evaluate("window.__decoderProbeLifecycle");
    const sf2WhilePendingVerdict = evaluateSf2Playback({
      pageDecoderPending: decoderStillPending,
      expectedPageDecoderPending: true,
      playback: sf2WhilePending,
    });
    if (!sf2WhilePendingVerdict.ok || typeof decoderLifecycleStillPending?.pending !== "number"
      || decoderLifecycleStillPending.pending < 1 || decoderLifecycleStillPending.rejected !== 0) {
      throw new Error(`SF2 production PCM did not play after the rendering worklet decoder rejected while the page decoder remained pending: ${JSON.stringify({
        verdict: sf2WhilePendingVerdict, decoderStillPending, decoderLifecycleStillPending, sf2WhilePending,
      })}`);
    }
    await evaluate("window.__resolveWasmProbe(); true");
    await waitFor("window.__desktopPassedDecoderGate === true");
    await waitFor("window.__live?.tick > 0 || !!window.__live?.error");
    const started = await evaluate("window.__live");
    if (started.error !== undefined) throw new Error(`desktop startup failed after decoder readiness: ${started.error}`);
    // Do not mistake the previous document's callback for the new one if CDP observes the old context first.
    await evaluate("delete window.__rejectWasmProbe; true");

    await page.send("Page.reload");
    await waitFor("typeof window.__rejectWasmProbe === 'function'");
    await waitFor("window.__desktopPassedDecoderGate === true && (window.__live?.tick > 0 || !!window.__live?.error)");
    const beforeReject = await evaluate("window.__live?.tick ?? 0");
    await evaluate("window.__rejectWasmProbe(); true");
    await waitFor(`window.__live?.tick > ${beforeReject} || !!window.__live?.error`);
    const rejected = await evaluate("({ tick: window.__live?.tick ?? -1, error: window.__live?.error, audioError: window.__session?.audioError?.() ?? null })");
    if (rejected.error !== undefined || rejected.audioError !== null || rejected.tick <= beforeReject) {
      throw new Error(`ordinary desktop game did not remain playable after decoder rejection: ${JSON.stringify(rejected)}`);
    }
    const sf2AfterRejection = await verifySf2AfterDecoderRejection(evaluate, runnerFilename, workletFilename, {
      pageDecoderPending: decoderStillPending,
      pageDecoderLifecycle: decoderLifecycleStillPending,
      playback: sf2WhilePending,
    });
    return {
      inline, energy: sound.energy, evalBlocked: sound.evalBlocked, readinessWaited: true,
      pageDecoderRejectionNonfatal: true, workletRace: race, workletFailureVisible: true,
      audioErrorPresentation,
      pageDecoderPendingWhilePending: decoderStillPending,
      pageDecoderLifecycleWhilePending: decoderLifecycleStillPending,
      sf2WhilePending, sf2AfterRejection,
    };
  } finally {
    rmSync(output, { force: true });
    rmSync(workletOutput, { force: true });
    rmSync(runnerOutput, { force: true });
  }
}
