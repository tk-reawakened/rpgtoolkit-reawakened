const POLICY = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; media-src 'self' blob:; worker-src 'self' blob:;";

export async function probeSf3Production(page, evaluate, sleep) {
  await page.send("Page.enable");
  await page.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `(() => {
      window.__desktopSf3Cues = [];
      window.__tkrAudioCueObserver = cue => window.__desktopSf3Cues.push(cue);
      window.__desktopSf3WasmCalls = [];
      const instantiate = WebAssembly.instantiate.bind(WebAssembly);
      WebAssembly.instantiate = (...args) => {
        window.__desktopSf3WasmCalls.push(new Error('wasm provenance').stack ?? '');
        return instantiate(...args);
      };
      const addModule = AudioWorklet.prototype.addModule;
      AudioWorklet.prototype.addModule = function(url, options) {
        window.__desktopSf3WorkletUrl = new URL(url, location.href).href;
        return addModule.call(this, url, options);
      };
      const connect = AudioWorkletNode.prototype.connect;
      AudioWorkletNode.prototype.connect = function(destination, ...rest) {
        const result = connect.call(this, destination, ...rest);
        if (destination === this.context.destination && window.__desktopSf3Graph === undefined) {
          const analyser = this.context.createAnalyser();
          analyser.fftSize = 2048;
          analyser.smoothingTimeConstant = 0;
          const sink = this.context.createMediaStreamDestination();
          connect.call(this, analyser);
          analyser.connect(sink);
          window.__desktopSf3Graph = { analyser, context: this.context, stream: sink.stream };
        }
        return result;
      };
    })();`,
  });
  await page.send("Page.reload");
  let box = null;
  for (let attempt = 0; attempt < 200 && box === null; attempt += 1) {
    box = await evaluate(`(() => {
      const rect = document.querySelector('#screen')?.getBoundingClientRect();
      return rect === undefined ? null : { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
    })()`);
    if (box === null) await sleep(50);
  }
  if (box === null) throw new Error("desktop player screen did not load for audio unlock gesture");
  await page.send("Input.dispatchMouseEvent", { type: "mouseMoved", x: box.x, y: box.y });
  await page.send("Input.dispatchMouseEvent", { type: "mousePressed", x: box.x, y: box.y, button: "left", clickCount: 1 });
  await page.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: box.x, y: box.y, button: "left", clickCount: 1 });

  let live = null;
  for (let attempt = 0; attempt < 160; attempt += 1) {
    live = await evaluate(`(() => {
      const cues = window.__desktopSf3Cues ?? [];
      return {
        live: window.__live ?? null,
        graph: window.__desktopSf3Graph === undefined ? null : {
          state: window.__desktopSf3Graph.context.state,
          sampleRate: window.__desktopSf3Graph.context.sampleRate,
        },
        workletUrl: window.__desktopSf3WorkletUrl ?? null,
        bank: cues.find(cue => cue.kind === 'soundfont.set') ?? null,
        play: cues.find(cue => cue.kind === 'media.play') ?? null,
      };
    })()`);
    if (live.live?.tick > 0 && live.graph !== null && live.bank !== null && live.play !== null) break;
    await sleep(50);
  }
  if (live?.live?.tick <= 0 || live?.graph === null || live?.bank === null || live?.play === null) {
    throw new Error(`desktop packaged game did not reach the production audio graph: ${JSON.stringify(live)}`);
  }
  if (live.bank.asset !== "media/game.sf2" || live.bank.kind !== "soundfont.set"
    || live.play.kind !== "media.play" || live.play.asset !== "media/vip - title2.mid") {
    throw new Error(`desktop game did not select and play its packaged assets: ${JSON.stringify({ bank: live.bank, play: live.play })}`);
  }
  if (live.workletUrl !== "app://player/apps/desktop/audio-worklet.js") {
    throw new Error(`desktop audio did not use the shipped app:// AudioWorklet: ${JSON.stringify(live.workletUrl)}`);
  }

  const evalProbe = await evaluate(`new Promise(resolve => {
    const script = document.createElement('script');
    script.src = '/apps/desktop/sf3-csp-eval-probe.js';
    script.onload = () => {
      const result = window.__desktopSf3EvalProbe ?? 'missing-result';
      delete window.__desktopSf3EvalProbe;
      script.remove();
      resolve(result);
    };
    script.onerror = () => { script.remove(); resolve('not-loaded'); };
    document.head.append(script);
  })`);
  const security = await evaluate(`(() => {
    const csp = document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content ?? '';
    const externalScripts = [...document.scripts].map(script => script.src).filter(src => src !== '' && new URL(src).origin !== location.origin);
    const script = document.createElement('script');
    script.textContent = 'window.__desktopSf3InlineProbe = true;';
    document.head.append(script);
    script.remove();
    const inlineScriptBlocked = window.__desktopSf3InlineProbe !== true;
    delete window.__desktopSf3InlineProbe;
    const wasmCalls = window.__desktopSf3WasmCalls ?? [];
    const noSyntheticProbeProcessor = window.__probeProcessor === undefined;
    const bundledDecoder = wasmCalls.length > 0
      && wasmCalls.every(stack => stack.includes('app://player/apps/desktop/player-desktop-live.js'));
    return { csp, inlineScriptBlocked, externalScripts, bundledDecoder, noSyntheticProbeProcessor, wasmCalls };
  })()`);
  security.javascriptEvalBlocked = evalProbe === "blocked";
  if (security.csp !== POLICY || !security.inlineScriptBlocked || security.externalScripts.length !== 0
    || !security.bundledDecoder || !security.noSyntheticProbeProcessor || !security.javascriptEvalBlocked) {
    throw new Error(`desktop player policy/provenance negative control failed: ${JSON.stringify(security)}`);
  }

  const output = await evaluate(`new Promise(resolve => {
    const analyser = window.__desktopSf3Graph.analyser;
    const buffer = new Float32Array(analyser.fftSize);
    let peak = 0;
    let sum = 0;
    let frames = 0;
    const sample = () => {
      analyser.getFloatTimeDomainData(buffer);
      for (const value of buffer) { peak = Math.max(peak, Math.abs(value)); sum += value * value; }
      frames += buffer.length;
      if (frames < 96 * buffer.length) requestAnimationFrame(sample);
      else resolve({ peak, rms: Math.sqrt(sum / frames), frames });
    };
    sample();
  })`);
  if (output.peak <= 1e-5 || output.rms <= 1e-6) {
    throw new Error(`desktop game's packaged MIDI produced no output on the production worklet graph: ${JSON.stringify(output)}`);
  }
  return {
    gameBank: live.bank.asset,
    midiAsset: live.play.asset,
    tick: live.live.tick,
    workletUrl: live.workletUrl,
    context: live.graph,
    output,
    csp: security.csp,
    inlineScriptBlocked: security.inlineScriptBlocked,
    javascriptEvalBlocked: security.javascriptEvalBlocked,
    decoderFromBundledPlayer: security.bundledDecoder,
    syntheticProbeProcessorAbsent: security.noSyntheticProbeProcessor,
    externalScripts: security.externalScripts,
    pageWasmCallstacks: security.wasmCalls,
    provenanceGate: "desktop:build only bundles the G6-reviewed decoder; production game data used the player-created PcmSink and shipped worklet",
  };
}
