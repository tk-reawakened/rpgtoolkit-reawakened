// Test-only instrumentation prepended to the production worklet bundle for host provenance proofs.
const tkrWasmUses = [];
const tkrModuleBytes = new WeakMap();
const tkrOriginalModule = WebAssembly.Module;
const tkrOriginalInstance = WebAssembly.Instance;
let tkrNegativeControl = false;
const tkrStack = (operation) => new Error(`WebAssembly.${operation} source`).stack ?? "";
const tkrBytesOf = (source) => {
  if (source instanceof tkrOriginalModule) return tkrModuleBytes.get(source) ?? null;
  if (source instanceof ArrayBuffer) return new Uint8Array(source);
  if (ArrayBuffer.isView(source)) return new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
  return null;
};
const tkrCapture = (operation, source, sourceStack) => {
  const bytes = tkrBytesOf(source);
  tkrWasmUses.push({ operation, source: sourceStack, bytes: bytes === null ? null : new Uint8Array(bytes), negativeControl: tkrNegativeControl });
  return bytes === null ? null : new Uint8Array(bytes);
};
const tkrInstantiate = WebAssembly.instantiate.bind(WebAssembly);
WebAssembly.instantiate = ((source, imports) => {
  const bytes = tkrCapture("instantiate", source, tkrStack("instantiate"));
  return Promise.resolve(tkrInstantiate(source, imports)).then((result) => {
    if (bytes !== null && typeof result === "object" && result !== null && "module" in result) tkrModuleBytes.set(result.module, bytes);
    return result;
  });
});
const tkrCompile = WebAssembly.compile.bind(WebAssembly);
WebAssembly.compile = ((source) => {
  const bytes = tkrCapture("compile", source, tkrStack("compile"));
  return tkrCompile(source).then((module) => {
    if (bytes !== null) tkrModuleBytes.set(module, bytes);
    return module;
  });
});
WebAssembly.Module = class extends tkrOriginalModule {
  constructor(source) {
    const bytes = tkrCapture("Module", source, tkrStack("Module"));
    super(source);
    if (bytes !== null) tkrModuleBytes.set(this, bytes);
  }
};
WebAssembly.Instance = class extends tkrOriginalInstance {
  constructor(module, imports) {
    tkrCapture("Instance", module, tkrStack("Instance"));
    super(module, imports);
  }
};
for (const operation of ["instantiateStreaming", "compileStreaming"]) {
  if (typeof WebAssembly[operation] !== "function") continue;
  const original = WebAssembly[operation].bind(WebAssembly);
  WebAssembly[operation] = ((response, ...args) => {
    const copied = response.clone();
    const captured = copied.arrayBuffer().then((bytes) => tkrCapture(operation, bytes, tkrStack(operation)));
    return Promise.all([captured, original(response, ...args)]).then(([bytes, result]) => {
      const module = operation === "instantiateStreaming" ? result.module : result;
      if (bytes !== null && module instanceof tkrOriginalModule) tkrModuleBytes.set(module, bytes);
      return result;
    });
  });
}
registerProcessor("tkr-wasm-source-probe", class extends AudioWorkletProcessor {
  constructor() {
    super();
    this.port.onmessage = ({ data }) => {
      if (data === "foreign") {
        tkrNegativeControl = true;
        try {
          const module = new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
          new WebAssembly.Instance(module, {});
        } finally {
          tkrNegativeControl = false;
        }
        this.port.postMessage("foreign-complete");
      } else if (data === "sources") {
        this.port.postMessage(tkrWasmUses.map((use) => ({ ...use, bytes: use.bytes?.slice() ?? null })));
      }
    };
  }
  process() { return true; }
});
