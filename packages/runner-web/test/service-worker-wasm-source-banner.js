// Test-only prelude for the production offline service worker; reports all Wasm calls over a MessagePort.
const tkrSwUses = [];
const tkrSwModules = new WeakMap();
const tkrSwOriginalModule = WebAssembly.Module;
const tkrSwOriginalInstance = WebAssembly.Instance;
let tkrSwNegativeControl = false;
const tkrSwBytesOf = (source) => {
  if (source instanceof tkrSwOriginalModule) return tkrSwModules.get(source) ?? null;
  if (source instanceof ArrayBuffer) return new Uint8Array(source);
  if (ArrayBuffer.isView(source)) return new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
  return null;
};
const tkrSwCapture = (operation, source) => {
  const bytes = tkrSwBytesOf(source);
  const copy = bytes === null ? null : new Uint8Array(bytes);
  tkrSwUses.push({
    operation,
    source: new Error(`WebAssembly.${operation} source`).stack ?? "",
    bytes: copy,
    unknownBytes: copy === null,
    negativeControl: tkrSwNegativeControl,
  });
  return copy;
};
const tkrSwInstantiate = WebAssembly.instantiate.bind(WebAssembly);
WebAssembly.instantiate = ((source, imports) => {
  const bytes = tkrSwCapture("instantiate", source);
  return Promise.resolve(tkrSwInstantiate(source, imports)).then((result) => {
    if (bytes !== null && typeof result === "object" && result !== null && "module" in result) tkrSwModules.set(result.module, bytes);
    return result;
  });
});
const tkrSwCompile = WebAssembly.compile.bind(WebAssembly);
WebAssembly.compile = ((source) => {
  const bytes = tkrSwCapture("compile", source);
  return tkrSwCompile(source).then((module) => {
    if (bytes !== null) tkrSwModules.set(module, bytes);
    return module;
  });
});
WebAssembly.Module = class extends tkrSwOriginalModule {
  constructor(source) {
    const bytes = tkrSwCapture("Module", source);
    super(source);
    if (bytes !== null) tkrSwModules.set(this, bytes);
  }
};
WebAssembly.Instance = class extends tkrSwOriginalInstance {
  constructor(module, imports) {
    tkrSwCapture("Instance", module);
    super(module, imports);
  }
};
for (const operation of ["instantiateStreaming", "compileStreaming"]) {
  if (typeof WebAssembly[operation] !== "function") continue;
  const original = WebAssembly[operation].bind(WebAssembly);
  WebAssembly[operation] = ((response, ...args) => {
    const captured = Promise.resolve(response)
      .then((resolved) => resolved.clone().arrayBuffer())
      .then((bytes) => tkrSwCapture(operation, bytes), () => tkrSwCapture(operation, null));
    const result = original(response, ...args);
    return Promise.all([captured, result]).then(([bytes, value]) => {
      const module = operation === "instantiateStreaming" ? value.module : value;
      if (bytes !== null && module instanceof tkrSwOriginalModule) tkrSwModules.set(module, bytes);
      return value;
    });
  });
}
const tkrSwProbe = async () => {
  tkrSwNegativeControl = true;
  try {
    const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
    const module = new WebAssembly.Module(bytes);
    new WebAssembly.Instance(module, {});
    new WebAssembly.Instance(new tkrSwOriginalModule(bytes), {});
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
    tkrSwUses.push({
      operation: "negative-control-error",
      source: String(error),
      bytes: null,
      unknownBytes: true,
      negativeControl: true,
    });
  } finally {
    tkrSwNegativeControl = false;
  }
};
globalThis.addEventListener("message", async (event) => {
  if (event.data?.type !== "__tkrWasmProvenanceProbe" || event.ports[0] === undefined) return;
  event.stopImmediatePropagation();
  if (event.data.controls === true) await tkrSwProbe();
  event.ports[0].postMessage({ uses: tkrSwUses.splice(0) });
});
