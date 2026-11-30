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
  tkrWasmUses.push({ operation, source: sourceStack, bytes: bytes === null ? null : new Uint8Array(bytes), negativeControl: tkrNegativeControl, unknownBytes: bytes === null });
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
    const captured = Promise.resolve(response)
      .then((resolved) => resolved.clone().arrayBuffer())
      .then((bytes) => tkrCapture(operation, bytes, tkrStack(operation)), () => tkrCapture(operation, null, tkrStack(operation)));
    const result = original(response, ...args);
    return Promise.all([captured, result]).then(([bytes, value]) => {
      const module = operation === "instantiateStreaming" ? value.module : value;
      if (bytes !== null && module instanceof tkrOriginalModule) tkrModuleBytes.set(module, bytes);
      return value;
    });
  });
}
registerProcessor("tkr-wasm-source-probe", class extends AudioWorkletProcessor {
  constructor() {
    super();
    this.port.onmessage = async ({ data }) => {
      if (data === "foreign") {
        tkrNegativeControl = true;
        try {
          const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
          const module = new WebAssembly.Module(bytes);
          new WebAssembly.Instance(module, {});
          new WebAssembly.Instance(new tkrOriginalModule(bytes), {});
          await WebAssembly.instantiate(bytes, {});
          await WebAssembly.instantiate(module, {});
          await WebAssembly.compile(bytes);
          if (typeof Response === "function") {
            const response = () => new Response(bytes.slice(), { headers: { "Content-Type": "application/wasm" } });
            const streaming = [];
            if (typeof WebAssembly.compileStreaming === "function") streaming.push(WebAssembly.compileStreaming(Promise.resolve(response())));
            if (typeof WebAssembly.instantiateStreaming === "function") streaming.push(WebAssembly.instantiateStreaming(Promise.resolve(response()), {}));
            await Promise.all(streaming);
          }
          this.port.postMessage("foreign-complete");
        } catch (error) {
          this.port.postMessage({ kind: "foreign-error", detail: String(error) });
        } finally {
          tkrNegativeControl = false;
        }
      } else if (data === "sources") {
        this.port.postMessage(tkrWasmUses.map((use) => ({ ...use, bytes: use.bytes?.slice() ?? null })));
      }
    };
  }
  process() { return true; }
});
