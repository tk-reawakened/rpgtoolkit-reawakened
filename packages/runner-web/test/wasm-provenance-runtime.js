// Test-only WebAssembly provenance instrumentation, self-contained for injection into the shipped page, worker and worklet realms.
export function installWasmProvenance(realm) {
  if (realm !== "page" && realm !== "worker" && realm !== "worklet") {
    throw new Error(`unsupported Wasm provenance realm: ${realm}`);
  }
  const host = globalThis;
  const uses = [];
  const pending = [];
  const moduleBytes = new WeakMap();
  const OriginalModule = WebAssembly.Module;
  const OriginalInstance = WebAssembly.Instance;
  const nativePostMessage = typeof host.postMessage === "function" ? host.postMessage.bind(host) : null;
  let negativeControl = false;
  const stack = (operation) => new Error(`WebAssembly.${operation} source`).stack ?? "";
  const bytesOf = (source) => {
    if (source instanceof OriginalModule) return moduleBytes.get(source) ?? null;
    if (source instanceof ArrayBuffer) return new Uint8Array(source);
    if (ArrayBuffer.isView(source)) return new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
    return null;
  };
  const capture = (operation, source, sourceStack) => {
    const bytes = bytesOf(source);
    const copy = bytes === null ? null : new Uint8Array(bytes);
    const use = {
      operation,
      source: sourceStack,
      byteLength: copy?.byteLength ?? null,
      sha256: null,
      resourceUrl: null,
      executionUrl: null,
      realm,
      negativeControl,
      unknownBytes: copy === null,
    };
    if (realm === "page") {
      uses.push(use);
      if (copy !== null) {
        const task = crypto.subtle.digest("SHA-256", copy).then((digest) => {
          use.sha256 = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
        });
        pending.push(task);
      }
    } else if (realm === "worker") {
      if (nativePostMessage === null) throw new Error("the instrumented worker cannot report Wasm provenance");
      nativePostMessage({ type: "__tkrWasmProvenance", use: { ...use, bytes: copy } });
    } else {
      uses.push({ ...use, bytes: copy });
    }
    return copy;
  };
  const instantiate = WebAssembly.instantiate.bind(WebAssembly);
  WebAssembly.instantiate = ((source, imports) => {
    const bytes = capture("instantiate", source, stack("instantiate"));
    return Promise.resolve(instantiate(source, imports)).then((result) => {
      if (bytes !== null && typeof result === "object" && result !== null && "module" in result) moduleBytes.set(result.module, bytes);
      return result;
    });
  });
  const compile = WebAssembly.compile.bind(WebAssembly);
  WebAssembly.compile = ((source) => {
    const bytes = capture("compile", source, stack("compile"));
    return compile(source).then((module) => {
      if (bytes !== null) moduleBytes.set(module, bytes);
      return module;
    });
  });
  WebAssembly.Module = class extends OriginalModule {
    constructor(source) {
      const bytes = capture("Module", source, stack("Module"));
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
  for (const operation of ["instantiateStreaming", "compileStreaming"]) {
    if (typeof WebAssembly[operation] !== "function") continue;
    const original = WebAssembly[operation].bind(WebAssembly);
    WebAssembly[operation] = ((response, ...args) => {
      const sourceStack = stack(operation);
      const captured = Promise.resolve(response)
        .then((resolved) => resolved.clone().arrayBuffer())
        .then((bytes) => capture(operation, bytes, sourceStack), () => capture(operation, null, sourceStack));
      const result = original(response, ...args);
      return Promise.all([captured, result]).then(([bytes, value]) => {
        const module = operation === "instantiateStreaming" ? value.module : value;
        if (bytes !== null && module instanceof OriginalModule) moduleBytes.set(module, bytes);
        return value;
      });
    });
  }
  const runForeignControl = async () => {
    const bytes = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
    const module = new WebAssembly.Module(bytes);
    new WebAssembly.Instance(module, {});
    new WebAssembly.Instance(new OriginalModule(bytes), {});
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
  };

  if (realm === "page") {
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
    const workerChildren = [];
    const controlWaiters = new WeakMap();
    const OriginalWorker = host.Worker;
    if (typeof OriginalWorker === "function") {
      host.Worker = class extends OriginalWorker {
        constructor(scriptURL, options) {
          super(scriptURL, options);
          const executionUrl = String(scriptURL);
          const resourceUrl = workerUrlSources.get(executionUrl) ?? executionUrl;
          const record = { worker: this, resourceUrl, executionUrl };
          workerRecords.push(record);
          this.addEventListener("message", (event) => {
            const message = event.data;
            if (typeof message !== "object" || message === null) return;
            if (message.type === "__tkrWasmProvenance") {
              event.stopImmediatePropagation();
              const use = message.use;
              const bytes = use?.bytes instanceof Uint8Array ? use.bytes : null;
              const useRecord = {
                operation: String(use?.operation ?? ""),
                source: String(use?.source ?? ""),
                byteLength: bytes?.byteLength ?? null,
                sha256: null,
                resourceUrl,
                executionUrl,
                realm: "worker",
                negativeControl: use?.negativeControl === true,
                unknownBytes: bytes === null || use?.unknownBytes === true,
              };
              uses.push(useRecord);
              if (bytes !== null) {
                pending.push(crypto.subtle.digest("SHA-256", bytes).then((digest) => {
                  useRecord.sha256 = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
                }));
              }
            } else if (message.type === "__tkrWasmUntrackedChildRealm") {
              event.stopImmediatePropagation();
              workerChildren.push({ type: String(message.realmType ?? ""), resourceUrl: String(message.resourceUrl ?? "") });
            } else if (message.type === "__tkrWasmProvenanceNegativeControlComplete") {
              event.stopImmediatePropagation();
              const resolve = controlWaiters.get(this);
              if (resolve !== undefined) resolve();
            }
          });
        }
      };
    }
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
    const probeUnknown = () => {
      negativeControl = true;
      try {
        new WebAssembly.Instance(new OriginalModule(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])), {});
      } finally {
        negativeControl = false;
      }
    };
    const probeForeign = async () => {
      negativeControl = true;
      try {
        await runForeignControl();
      } finally {
        negativeControl = false;
      }
      await Promise.all(pending);
    };
    const workletRecords = [];
    const OriginalAudioWorklet = host.AudioWorklet;
    if (OriginalAudioWorklet !== undefined) {
      const addModule = OriginalAudioWorklet.prototype.addModule;
      OriginalAudioWorklet.prototype.addModule = function(scriptURL, options) {
        const record = { url: String(scriptURL), error: null };
        workletRecords.push(record);
        return addModule.call(this, scriptURL, options).catch((error) => {
          record.error = String(error);
          throw error;
        });
      };
    }
    const sharedWorkerRecords = [];
    const OriginalSharedWorker = host.SharedWorker;
    if (typeof OriginalSharedWorker === "function") {
      host.SharedWorker = class extends OriginalSharedWorker {
        constructor(scriptURL, options) {
          sharedWorkerRecords.push({ url: String(scriptURL) });
          super(scriptURL, options);
        }
      };
    }
    Object.defineProperty(host, "__tkrWasmProvenance", {
      configurable: false,
      value: {
        uses,
        flush: () => Promise.all(pending),
        probeWorker,
        probeForeign,
        probeUnknown,
        get workers() { return workerRecords.map(({ resourceUrl, executionUrl }) => ({ resourceUrl, executionUrl })); },
        get workerChildren() { return workerChildren.slice(); },
        get workletLoads() { return workletRecords.map(({ url, error }) => ({ url, error })); },
        get sharedWorkers() { return sharedWorkerRecords.slice(); },
      },
    });
    return;
  }

  if (realm === "worker") {
    for (const realmType of ["Worker", "SharedWorker"]) {
      const OriginalChild = host[realmType];
      if (typeof OriginalChild !== "function") continue;
      host[realmType] = class extends OriginalChild {
        constructor(scriptURL) {
          nativePostMessage?.({ type: "__tkrWasmUntrackedChildRealm", realmType, resourceUrl: String(scriptURL) });
          throw new Error(`test instrumentation refuses untracked ${realmType} creation`);
        }
      };
    }
    host.addEventListener("message", async (event) => {
      if (event.data?.type !== "__tkrWasmProvenanceNegativeControl") return;
      event.stopImmediatePropagation();
      negativeControl = true;
      try {
        await runForeignControl();
      } catch (error) {
        nativePostMessage?.({
          type: "__tkrWasmProvenance",
          use: { operation: "negative-control-error", source: String(error), bytes: null, unknownBytes: true, negativeControl: true },
        });
      } finally {
        negativeControl = false;
        nativePostMessage?.({ type: "__tkrWasmProvenanceNegativeControlComplete" });
      }
    });
    return;
  }

  registerProcessor("tkr-wasm-source-probe", class extends AudioWorkletProcessor {
    constructor() {
      super();
      this.port.onmessage = async ({ data }) => {
        if (data === "foreign") {
          negativeControl = true;
          try {
            await runForeignControl();
            this.port.postMessage("foreign-complete");
          } catch (error) {
            this.port.postMessage({ kind: "foreign-error", detail: String(error) });
          } finally {
            negativeControl = false;
          }
        } else if (data === "unknown") {
          negativeControl = true;
          try {
            new WebAssembly.Instance(new OriginalModule(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])), {});
            this.port.postMessage("unknown-complete");
          } finally {
            negativeControl = false;
          }
        } else if (data === "sources") {
          this.port.postMessage(uses.map((use) => ({ ...use, bytes: use.bytes?.slice() ?? null })));
        }
      };
    }
    process() { return true; }
  });
}
