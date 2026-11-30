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
    const copy = response.clone();
    const captured = copy.arrayBuffer().then((bytes) => tkrCapture(operation, bytes, tkrStack(operation)));
    return Promise.all([captured, original(response, ...args)]).then(([bytes, result]) => {
      const module = operation === "instantiateStreaming" ? result.module : result;
      if (bytes !== null && module instanceof tkrOriginalModule) tkrWorkerUses.set(module, bytes);
      return result;
    });
  });
}
globalThis.addEventListener("message", (event) => {
  if (event.data?.type !== "__tkrWasmProvenanceNegativeControl") return;
  event.stopImmediatePropagation();
  tkrNegativeControl = true;
  try {
    const module = new WebAssembly.Module(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]));
    new WebAssembly.Instance(module, {});
  } finally {
    tkrNegativeControl = false;
  }
  tkrPostMessage({ type: "__tkrWasmProvenanceNegativeControlComplete" });
});
