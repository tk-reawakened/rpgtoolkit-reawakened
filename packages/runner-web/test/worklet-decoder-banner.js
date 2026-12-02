// Test-only prefix, evaluated in the same AudioWorklet global as the shipped processor.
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
    this.firstWindowFrames = 0;
    this.startFrame = null;
    this.control = null;
    this.port.onmessage = ({ data }) => {
      if (data.kind === "measure" || data.kind === "measure-control") {
        this.remaining = data.frames;
        this.energy = 0;
        this.firstWindowEnergy = 0;
        this.lateWindowEnergy = 0;
        this.framesProcessed = 0;
        this.firstWindowFrames = Math.min(data.frames, data.firstWindowFrames ?? data.frames);
        this.startFrame = null;
        this.control = data.kind === "measure-control" ? data.control : null;
      }
    };
  }
  process(inputs) {
    if (this.remaining > 0) {
      const input = inputs[0] ?? [];
      const count = Math.min(this.remaining, input[0]?.length ?? 128);
      if (this.startFrame === null) this.startFrame = currentFrame;
      const controlled = this.control;
      const channels = controlled === null ? input.length : 2;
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
        });
        this.control = null;
      }
    }
    return true;
  }
});

const messagePortOnMessage = Object.getOwnPropertyDescriptor(MessagePort.prototype, "onmessage");
if (messagePortOnMessage?.get === undefined || messagePortOnMessage.set === undefined) {
  throw new Error("AudioWorklet MessagePort.onmessage cannot be instrumented for play timing");
}
Object.defineProperty(MessagePort.prototype, "onmessage", {
  configurable: true,
  enumerable: messagePortOnMessage.enumerable,
  get() {
    return messagePortOnMessage.get.call(this);
  },
  set(handler) {
    if (typeof handler !== "function") {
      messagePortOnMessage.set.call(this, handler);
      return;
    }
    const port = this;
    messagePortOnMessage.set.call(port, function(event) {
      const data = event.data;
      handler.call(port, event);
      if (data?.kind === "message" && data.message?.kind === "play") {
        port.postMessage({ kind: "probe.play-handled", voice: data.message.voice, frame: currentFrame });
      }
    });
  },
});
