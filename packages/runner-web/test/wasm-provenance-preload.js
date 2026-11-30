export function installWasmProvenance() {
  const uses = [];
  const pending = [];
  const moduleBytes = new WeakMap();
  const OriginalModule = WebAssembly.Module;
  const OriginalInstance = WebAssembly.Instance;
  const stack = (operation) => new Error(`WebAssembly.${operation} source`).stack ?? "";
  const bytesOf = (source) => {
    if (source instanceof OriginalModule) return moduleBytes.get(source) ?? null;
    if (source instanceof ArrayBuffer) return new Uint8Array(source);
    if (ArrayBuffer.isView(source)) return new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
    return null;
  };
  const capture = (operation, source, sourceStack) => {
    const bytes = bytesOf(source);
    const use = { operation, source: sourceStack, byteLength: bytes?.byteLength ?? null, sha256: null, resourceUrl: null, executionUrl: null, realm: "page", negativeControl: false, unknownBytes: bytes === null };
    uses.push(use);
    if (bytes !== null) {
      const task = crypto.subtle.digest("SHA-256", bytes).then((digest) => {
        use.sha256 = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
      });
      pending.push(task);
      return new Uint8Array(bytes);
    }
    return null;
  };
  const instantiate = WebAssembly.instantiate.bind(WebAssembly);
  WebAssembly.instantiate = ((source, imports) => {
    const sourceStack = stack("instantiate");
    const bytes = capture("instantiate", source, sourceStack);
    const result = instantiate(source, imports);
    return Promise.resolve(result).then((value) => {
      if (bytes !== null && typeof value === "object" && value !== null && "module" in value) moduleBytes.set(value.module, bytes);
      return value;
    });
  });
  const compile = WebAssembly.compile.bind(WebAssembly);
  WebAssembly.compile = ((source) => {
    const sourceStack = stack("compile");
    const bytes = capture("compile", source, sourceStack);
    return compile(source).then((module) => {
      if (bytes !== null) moduleBytes.set(module, bytes);
      return module;
    });
  });
  WebAssembly.Module = class extends OriginalModule {
    constructor(source) {
      const sourceStack = stack("Module");
      const bytes = capture("Module", source, sourceStack);
      super(source);
      if (bytes !== null) moduleBytes.set(this, bytes);
    }
  };
  WebAssembly.Instance = class extends OriginalInstance {
    constructor(module, imports) {
      capture("Instance", module, stack("Instance"));
      super(module, imports);
    }
  };
  const wrapStreaming = (operation) => {
    const original = WebAssembly[operation].bind(WebAssembly);
    WebAssembly[operation] = ((response, ...args) => {
      const sourceStack = stack(operation);
      const copy = response.clone();
      const captured = copy.arrayBuffer().then((buffer) => capture(operation, buffer, sourceStack));
      return Promise.all([captured, original(response, ...args)]).then(([bytes, result]) => {
        const module = operation === "instantiateStreaming" ? result.module : result;
        if (bytes !== null && module instanceof OriginalModule) moduleBytes.set(module, bytes);
        return result;
      });
    });
  };
  if (typeof WebAssembly.instantiateStreaming === "function") wrapStreaming("instantiateStreaming");
  if (typeof WebAssembly.compileStreaming === "function") wrapStreaming("compileStreaming");
  const blobWorkerSources = new WeakMap();
  const workerUrlSources = new Map();
  const originalBlob = Response.prototype.blob;
  Response.prototype.blob = function(...args) {
    const resourceUrl = this.url;
    return originalBlob.apply(this, args).then((blob) => {
      if (resourceUrl !== "") blobWorkerSources.set(blob, resourceUrl);
      return blob;
    });
  };
  const originalCreateObjectURL = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (object) => {
    const url = originalCreateObjectURL(object);
    const resourceUrl = blobWorkerSources.get(object);
    if (resourceUrl !== undefined) workerUrlSources.set(url, resourceUrl);
    return url;
  };
  const workerRecords = [];
  const controlWaiters = new WeakMap();
  const OriginalWorker = window.Worker;
  window.Worker = class extends OriginalWorker {
    constructor(scriptURL, options) {
      super(scriptURL, options);
      const executionUrl = String(scriptURL);
      const resourceUrl = workerUrlSources.get(executionUrl) ?? executionUrl;
      workerRecords.push({ worker: this, resourceUrl, executionUrl });
      this.addEventListener("message", (event) => {
        const message = event.data;
        if (typeof message !== "object" || message === null) return;
        if (message.type === "__tkrWasmProvenance") {
          event.stopImmediatePropagation();
          const use = message.use;
          const bytes = use?.bytes instanceof Uint8Array ? use.bytes : null;
          const record = {
            operation: String(use.operation ?? ""),
            source: String(use.source ?? ""),
            byteLength: bytes?.byteLength ?? null,
            sha256: null,
            resourceUrl,
            executionUrl,
            realm: "worker",
            negativeControl: use.negativeControl === true,
            unknownBytes: bytes === null || use.unknownBytes === true,
          };
          uses.push(record);
          if (bytes !== null) {
            pending.push(crypto.subtle.digest("SHA-256", bytes).then((digest) => {
              record.sha256 = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
            }));
          }
        } else if (message.type === "__tkrWasmProvenanceNegativeControlComplete") {
          event.stopImmediatePropagation();
          const resolve = controlWaiters.get(this);
          if (resolve !== undefined) resolve();
        }
      });
    }
  };
  const probeWorker = async (resourceUrl) => {
    const matches = workerRecords.filter((record) => record.resourceUrl === resourceUrl);
    if (matches.length !== 1) throw new Error(`expected one worker at ${resourceUrl}, found ${matches.length}`);
    const { worker } = matches[0];
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        controlWaiters.delete(worker);
        reject(new Error(`worker Wasm provenance control timed out for ${resourceUrl}`));
      }, 5000);
      controlWaiters.set(worker, () => {
        clearTimeout(timer);
        controlWaiters.delete(worker);
        resolve();
      });
      worker.postMessage({ type: "__tkrWasmProvenanceNegativeControl" });
    });
    await Promise.all(pending);
  };
  Object.defineProperty(window, "__tkrWasmProvenance", {
    configurable: false,
    value: { uses, flush: () => Promise.all(pending), probeWorker },
  });
}
