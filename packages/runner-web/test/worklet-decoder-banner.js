// Test-only prefix, evaluated in the same AudioWorklet global as the shipped processor.
const nativeRegisterProcessor = registerProcessor;
let probeMeter = null;
let probeSelectedVoice = null;
let probeFirstNonzeroSent = false;
function probeVoiceSnapshot(sink, id) {
  const voice = sink.voices?.get(id);
  const source = voice?.source;
  const cursorFrames = Number.isFinite(source?.position) ? source.position : null;
  const midi = source?.midi;
  const midiTimeline = Array.isArray(midi?.timeline) ? midi.timeline.slice(0, 16).map(({ tr, ev }) => {
    const event = midi.tracks?.[tr]?.events?.[ev];
    if (event === undefined) return null;
    const summary = {
      tick: Number.isFinite(event.ticks) ? event.ticks : null,
      seconds: Number.isFinite(event.ticks) && typeof midi.midiTicksToSeconds === "function"
        ? midi.midiTicksToSeconds(event.ticks) : null,
      fields: Object.keys(event).sort(),
    };
    for (const field of ["type", "subtype", "channel", "note", "key", "velocity", "program", "status", "controller", "value"]) {
      if (typeof event[field] === "string" || typeof event[field] === "number") summary[field] = event[field];
    }
    if (ArrayBuffer.isView(event.data) || Array.isArray(event.data)) summary.data = Array.from(event.data).slice(0, 4);
    return summary;
  }).filter((event) => event !== null) : [];
  return {
    sourceType: source?.constructor?.name ?? null,
    cursorFrames,
    cursorTicks: cursorFrames === null ? null : cursorFrames * 60 / sampleRate,
    playing: typeof source?.playing === "boolean" ? source.playing : null,
    loop: typeof source?.loop === "boolean" ? source.loop : null,
    lengthTicks: Number.isFinite(source?.lengthTicks) ? source.lengthTicks : voice?.lengthTicks ?? null,
    lengthFrames: Number.isFinite(source?.lengthFrames) ? source.lengthFrames : null,
    midiTimeline,
  };
}
function probePlayingVoiceIds(sink) {
  return Array.from(sink.voices ?? [], ([id, voice]) => voice?.source?.playing === true ? id : null)
    .filter((id) => id !== null);
}
registerProcessor = (name, processor) => {
  if (name === "decoder-probe-meter") {
    class ProbedMeter extends processor {
      constructor(...args) {
        super(...args);
        probeMeter = this;
      }
      setActiveVoiceIds(ids) { this.activeVoiceIds = ids; }
    }
    nativeRegisterProcessor(name, ProbedMeter);
    return;
  }
  if (name === "tkr-pcm-processor") {
    class ProbedPcmProcessor extends processor {
      constructor(...args) {
        super(...args);
        const sink = this.sink;
        if (typeof sink?.handle !== "function") throw new Error("PCM processor sink cannot be instrumented");
        const handle = sink.handle.bind(sink);
        sink.handle = (message) => {
          handle(message);
          if (message?.kind !== "play" || message.voice !== probeMeter?.expectedVoice
            || probeMeter?.waitingForPlay !== true) return;
          const frame = currentFrame;
          probeSelectedVoice = message.voice;
          probeFirstNonzeroSent = false;
          const voiceState = probeVoiceSnapshot(sink, message.voice);
          probeMeter.startAt(frame, message.voice);
          this.port.postMessage({
            kind: "probe.play-handled",
            voice: message.voice,
            frame,
            positionTicks: message.positionTicks,
            ...voiceState,
          });
        };
      }
      process(inputs, outputs, parameters) {
        const activeVoiceIds = probePlayingVoiceIds(this.sink);
        probeMeter?.setActiveVoiceIds(activeVoiceIds);
        const result = super.process(inputs, outputs, parameters);
        if (probeSelectedVoice === null || probeFirstNonzeroSent) return result;
        const channels = outputs[0] ?? [];
        const left = channels[0];
        const right = channels[1];
        const frames = left?.length ?? right?.length ?? 0;
        const source = this.sink.voices?.get(probeSelectedVoice)?.source;
        const cursorAfter = Number.isFinite(source?.position) ? source.position : null;
        for (let i = 0; i < frames; i++) {
          const leftSample = left?.[i] ?? 0;
          const rightSample = right?.[i] ?? 0;
          if (leftSample === 0 && rightSample === 0) continue;
          const sample = leftSample !== 0 ? leftSample : rightSample;
          const cursorAtSample = cursorAfter === null ? null : Math.max(0, cursorAfter - frames + i);
          this.port.postMessage({
            kind: "probe.first-nonzero",
            voice: probeSelectedVoice,
            frame: currentFrame + i,
            offset: i,
            sample,
            cursorFramesAtSample: cursorAtSample,
            cursorTicksAtSample: cursorAtSample === null ? null : cursorAtSample * 60 / sampleRate,
            ...probeVoiceSnapshot(this.sink, probeSelectedVoice),
          });
          probeFirstNonzeroSent = true;
          break;
        }
        return result;
      }
    }
    nativeRegisterProcessor(name, ProbedPcmProcessor);
    return;
  }
  nativeRegisterProcessor(name, processor);
};

const probeInstantiate = WebAssembly.instantiate;
let probeSource = "";
let probeRelease;
let probeReject;
WebAssembly.instantiate = (...args) => new Promise((resolve, reject) => {
  probeSource = new Error("decoder instantiation source").stack ?? "";
  probeRelease = () => probeInstantiate(...args).then(resolve, reject);
  probeReject = () => reject(new Error("worklet-decoder-probe-failure"));
});
registerProcessor("decoder-probe-control", class extends AudioWorkletProcessor {
  constructor() {
    super();
    this.port.onmessage = ({ data }) => {
      if (data.kind === "pending") {
        if (probeRelease === undefined) throw new Error("decoder did not start");
        this.port.postMessage({ kind: "pending" });
      } else if (data.kind === "resolve") {
        probeRelease().then(() => this.port.postMessage({ kind: "decoded" }));
        this.port.postMessage({ kind: "released" });
      } else if (data.kind === "resolve-held") {
        // A release acknowledgement does not mean asynchronous instantiation has completed.
        this.port.postMessage({ kind: "released" });
      } else if (data.kind === "finish") {
        probeRelease().then(() => this.port.postMessage({ kind: "decoded" }));
      } else if (data.kind === "source") this.port.postMessage({ kind: "source", stack: probeSource });
      else if (data.kind === "reject") probeReject();
    };
  }
  process() { return true; }
});
registerProcessor("decoder-probe-meter", class extends AudioWorkletProcessor {
  constructor() {
    super();
    this.remaining = 0;
    this.energy = 0;
    this.firstWindowEnergy = 0;
    this.lateWindowEnergy = 0;
    this.framesProcessed = 0;
    this.nextProgressFrames = 24_000;
    this.firstWindowFrames = 0;
    this.startFrame = null;
    this.playFrame = null;
    this.playVoice = null;
    this.renderQuantumSize = 128;
    this.waitingForPlay = false;
    this.control = null;
    this.expectedVoice = null;
    this.activeVoiceIds = [];
    this.voiceIsolated = true;
    this.port.onmessage = ({ data }) => {
      if (data.kind === "arm") {
        this.remaining = data.frames;
        this.energy = 0;
        this.firstWindowEnergy = 0;
        this.lateWindowEnergy = 0;
        this.framesProcessed = 0;
        this.nextProgressFrames = 24_000;
        this.firstWindowFrames = Math.min(data.frames, data.firstWindowFrames ?? data.frames);
        this.startFrame = null;
        this.playFrame = null;
        this.playVoice = null;
        this.renderQuantumSize = 128;
        this.control = null;
        this.expectedVoice = data.voice;
        this.activeVoiceIds = [];
        this.voiceIsolated = true;
        this.waitingForPlay = true;
        this.port.postMessage({ kind: "armed", frames: data.frames, frame: currentFrame, voice: data.voice });
      } else if (data.kind === "measure" || data.kind === "measure-control") {
        this.remaining = data.frames;
        this.energy = 0;
        this.firstWindowEnergy = 0;
        this.lateWindowEnergy = 0;
        this.framesProcessed = 0;
        this.nextProgressFrames = 24_000;
        this.firstWindowFrames = Math.min(data.frames, data.firstWindowFrames ?? data.frames);
        this.startFrame = null;
        this.playFrame = null;
        this.playVoice = null;
        this.renderQuantumSize = 128;
        this.control = data.kind === "measure-control" ? data.control : null;
        this.waitingForPlay = false;
      }
    };
  }
  startAt(frame, voice) {
    if (!this.waitingForPlay || voice !== this.expectedVoice) return;
    this.playFrame = frame;
    this.playVoice = voice;
    this.voiceIsolated = true;
    this.waitingForPlay = false;
  }
  process(inputs) {
    if (this.remaining > 0 && !this.waitingForPlay) {
      const input = inputs[0] ?? [];
      const count = Math.min(this.remaining, input[0]?.length ?? 128);
      this.renderQuantumSize = input[0]?.length ?? 128;
      if (this.startFrame === null) this.startFrame = currentFrame;
      const controlled = this.control;
      const channels = controlled === null ? input.length : 2;
      this.voiceIsolated = this.voiceIsolated
        && this.activeVoiceIds.length === 1 && this.activeVoiceIds[0] === this.playVoice;
      for (let i = 0; i < count; i++) {
        const frame = this.framesProcessed + i;
        for (let channel = 0; channel < channels; channel++) {
          const sample = controlled === null
            ? input[channel]?.[i] ?? 0
            : frame < controlled.silenceFrames ? 0 : controlled.level;
          const magnitude = Math.abs(sample);
          this.energy += magnitude;
          if (frame < this.firstWindowFrames) this.firstWindowEnergy += magnitude;
          else this.lateWindowEnergy += magnitude;
        }
      }
      this.remaining -= count;
      this.framesProcessed += count;
      if (this.remaining > 0 && this.framesProcessed >= this.nextProgressFrames) {
        this.port.postMessage({ kind: "measurement-progress", frames: this.framesProcessed });
        this.nextProgressFrames += 24_000;
      }
      if (this.remaining <= 0) {
        this.port.postMessage({
          kind: "measured",
          energy: this.energy,
          firstWindowEnergy: this.firstWindowEnergy,
          lateWindowEnergy: this.lateWindowEnergy,
          firstWindowFrames: this.firstWindowFrames,
          frames: this.framesProcessed,
          startFrame: this.startFrame,
          endFrame: currentFrame + count,
          playHandledFrame: this.playFrame,
          playVoice: this.playVoice,
          renderQuantumSize: this.renderQuantumSize,
          voiceIsolated: this.voiceIsolated,
        });
        this.control = null;
        this.playFrame = null;
        this.playVoice = null;
      }
    }
    return true;
  }
});
