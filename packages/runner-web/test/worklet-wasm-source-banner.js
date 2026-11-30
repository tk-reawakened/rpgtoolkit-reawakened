// Test-only instrumentation prepended to the production worklet bundle in the VS Code WebView proof.
const tkrWasmSources = [];
const tkrInstantiate = WebAssembly.instantiate.bind(WebAssembly);
const tkrCompile = WebAssembly.compile.bind(WebAssembly);
WebAssembly.instantiate = (...args) => {
  tkrWasmSources.push(new Error("WebAssembly.instantiate source").stack ?? "");
  return tkrInstantiate(...args);
};
WebAssembly.compile = (...args) => {
  tkrWasmSources.push(new Error("WebAssembly.compile source").stack ?? "");
  return tkrCompile(...args);
};
registerProcessor("tkr-wasm-source-probe", class extends AudioWorkletProcessor {
  constructor() {
    super();
    this.port.onmessage = ({ data }) => {
      if (data === "sources") this.port.postMessage(tkrWasmSources);
    };
  }
  process() { return true; }
});
