// Test-only prelude for the production decode worker; reports every WebAssembly source to its owning page.
const tkrWorkerUses = new WeakMap();
const tkrOriginalModule = WebAssembly.Module;
const tkrOriginalInstance = WebAssembly.Instance;
const tkrPostMessage = globalThis.postMessage.bind(globalThis);
const tkrStack = (operation) => new Error(`WebAssembly.${operation} source`).stack ?? "";
let tkrNegativeControl = false;
const tkrBytesOf = (source) => {
  if (source instanceof tkrOriginalModule) return tkrWorkerUses.get(source) ?? null;
  if (source instanceof ArrayBuffer) return new Uint8Array(source);
  if (ArrayBuffer.isView(source)) return new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
  return null;
};
const tkrCapture = (operation, source, sourceStack) => {
  const bytes = tkrBytesOf(source);
  const copy = bytes === null ? null : new Uint8Array(bytes);
  tkrPostMessage({
    type: "__tkrWasmProvenance",
    use: { operation, source: sourceStack, bytes: copy, unknownBytes: copy === null, negativeControl: tkrNegativeControl },
  });
  return copy;
};
const tkrInstantiate = WebAssembly.instantiate.bind(WebAssembly);
WebAssembly.instantiate = ((source, imports) => {
  const bytes = tkrCapture("instantiate", source, tkrStack("instantiate"));
  return Promise.resolve(tkrInstantiate(source, imports)).then((result) => {
    if (bytes !== null && typeof result === "object" && result !== null && "module" in result) tkrWorkerUses.set(result.module, bytes);
    return result;
  });
});
const tkrCompile = WebAssembly.compile.bind(WebAssembly);
WebAssembly.compile = ((source) => {
  const bytes = tkrCapture("compile", source, tkrStack("compile"));
  return tkrCompile(source).then((module) => {
    if (bytes !== null) tkrWorkerUses.set(module, bytes);
    return module;
  });
});
WebAssembly.Module = class extends tkrOriginalModule {
  constructor(source) {
    const bytes = tkrCapture("Module", source, tkrStack("Module"));
    super(source);
    if (bytes !== null) tkrWorkerUses.set(this, bytes);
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
      if (bytes !== null && module instanceof tkrOriginalModule) tkrWorkerUses.set(module, bytes);
      return value;
    });
  });
}
globalThis.addEventListener("message", async (event) => {
  if (event.data?.type !== "__tkrWasmProvenanceNegativeControl") return;
  event.stopImmediatePropagation();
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
  } catch (error) {
    tkrPostMessage({
      type: "__tkrWasmProvenance",
      use: { operation: "negative-control-error", source: String(error), bytes: null, unknownBytes: true, negativeControl: true },
    });
  } finally {
    tkrNegativeControl = false;
    tkrPostMessage({ type: "__tkrWasmProvenanceNegativeControlComplete" });
  }
});
