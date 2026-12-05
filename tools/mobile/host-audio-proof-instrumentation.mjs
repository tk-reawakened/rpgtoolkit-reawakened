import { readFileSync } from "node:fs";
import { basename, dirname } from "node:path";

function replaceExactlyOnce(source, target, replacement, label) {
  const first = source.indexOf(target);
  if (first < 0 || source.indexOf(target, first + target.length) >= 0) {
    throw new Error(`mobile host-audio proof instrumentation expected exactly one ${label} seam`);
  }
  return `${source.slice(0, first)}${replacement}${source.slice(first + target.length)}`;
}

export function instrumentHostAudioSinkSource(source) {
  let output = replaceExactlyOnce(
    source,
    "    void adapter.decode(context, message.data, message.asset).then((result) => {",
    `    const mobileAudioProof = (window as typeof window & {
      __tkrMobileHostAudioProof?: {
        begin: (decodeContext: AudioContext, load: Extract<AudioMessage, { kind: "load" }>) => string | null;
        prepared: (
          decodeContext: AudioContext,
          load: Extract<AudioMessage, { kind: "load" }>,
          result: { readonly prepared: PreparedPcm; readonly lengthTicks: number | null; mobileProofRequestId?: string },
          expectedRequestId: string | null,
        ) => string | null;
      };
    }).__tkrMobileHostAudioProof;
    const mobileAudioProofRequestId = mobileAudioProof?.begin?.(context, message) ?? null;
    const proofContext = context as AudioContext & { __tkrMobileActiveHostAudioRequestId?: string };
    const proofGlobal = window as typeof window & { __tkrMobileActiveHostAudioRequestId?: string };
    const previousProofRequestId = proofContext.__tkrMobileActiveHostAudioRequestId;
    const previousGlobalProofRequestId = proofGlobal.__tkrMobileActiveHostAudioRequestId;
    if (mobileAudioProofRequestId !== null) {
      proofContext.__tkrMobileActiveHostAudioRequestId = mobileAudioProofRequestId;
      proofGlobal.__tkrMobileActiveHostAudioRequestId = mobileAudioProofRequestId;
    }
    let decoding: ReturnType<HostAudioAdapter["decode"]>;
    try {
      decoding = adapter.decode(context, message.data, message.asset);
    } finally {
      if (mobileAudioProofRequestId !== null) {
        if (previousProofRequestId === undefined) delete proofContext.__tkrMobileActiveHostAudioRequestId;
        else proofContext.__tkrMobileActiveHostAudioRequestId = previousProofRequestId;
        if (previousGlobalProofRequestId === undefined) delete proofGlobal.__tkrMobileActiveHostAudioRequestId;
        else proofGlobal.__tkrMobileActiveHostAudioRequestId = previousGlobalProofRequestId;
      }
    }
    void decoding.then((result) => {`,
    "host decoder invocation",
  );
  output = replaceExactlyOnce(
    output,
    "        onPrepared(message, result);",
    "        mobileAudioProof?.prepared?.(context, message, result, mobileAudioProofRequestId);\n        onPrepared(message, result);",
    "prepared host decoder result",
  );
  output = replaceExactlyOnce(
    output,
    "      node.port.onmessage = (event:",
    "      globalThis.__tkrMobileAudioProofGraph = { context, node };\n      globalThis.__tkrAppleAudioProofAttach?.(context, node);\n      node.port.onmessage = (event:",
    "live proof worklet graph",
  );
  output = replaceExactlyOnce(
    output,
    "    sink.notifyWorkletFailure(message.voice, code, error instanceof Error ? error.message : String(error));",
    "    globalThis.__tkrMobileHostAudioProof?.rejected?.(context, message, error);\n    sink.notifyWorkletFailure(message.voice, code, error instanceof Error ? error.message : String(error));",
    "host decoder rejection event",
  );
  return output;
}

export function instrumentHostAudioSource(source) {
  return replaceExactlyOnce(
    source,
    "    const audio = await decodeContext.decodeAudioData(input.buffer);\n    return prepareHostDecodedAudio(audio, info, context.sampleRate);",
    `    const requestId = (window as typeof window & {
      __tkrMobileHostAudioProof?: {
        decoderInput: (decodeContext: BaseAudioContext, buffer: ArrayBuffer) => string | null;
        tagPrepared: (decoded: AudioBuffer, result: HostDecodedAudio, requestId: string | null) => void;
      };
    }).__tkrMobileHostAudioProof?.decoderInput?.(decodeContext, input.buffer) ?? null;
    const audio = await decodeContext.decodeAudioData(input.buffer);
    const prepared = prepareHostDecodedAudio(audio, info, context.sampleRate);
    (window as typeof window & {
      __tkrMobileHostAudioProof?: {
        tagPrepared: (decoded: AudioBuffer, result: HostDecodedAudio, requestId: string | null) => void;
      };
    }).__tkrMobileHostAudioProof?.tagPrepared?.(audio, prepared, requestId);
    return prepared;`,
    "decoded AudioBuffer to prepared PCM handoff",
  );
}
export function instrumentDistHostAudioSinkSource(source) {
  const observedDecodeCall = `        const observeDecodeInput = globalThis.__tkrMobileHostAudioDecodeInput;
        const decoding = observeDecodeInput === undefined
            ? adapter.decode(context, message.data, message.asset, message.voice)
            : Promise.resolve(observeDecodeInput(context, message.data, message.asset, message.voice))
                .then(() => adapter.decode(context, message.data, message.asset, message.voice));`;
  const mobileAudioProofSetup = `        const mobileAudioProof = globalThis.__tkrMobileHostAudioProof;
        const mobileAudioProofRequestId = mobileAudioProof?.begin?.(context, message) ?? null;
        const proofContext = context;
        const proofGlobal = globalThis;
        const previousProofRequestId = proofContext.__tkrMobileActiveHostAudioRequestId;
        const previousGlobalProofRequestId = proofGlobal.__tkrMobileActiveHostAudioRequestId;
        const decodeForProof = () => {
            if (mobileAudioProofRequestId !== null) {
                proofContext.__tkrMobileActiveHostAudioRequestId = mobileAudioProofRequestId;
                proofGlobal.__tkrMobileActiveHostAudioRequestId = mobileAudioProofRequestId;
            }
            try {
                return adapter.decode(context, message.data, message.asset, message.voice);
            }
            finally {
                if (mobileAudioProofRequestId !== null) {
                    if (previousProofRequestId === undefined) delete proofContext.__tkrMobileActiveHostAudioRequestId;
                    else proofContext.__tkrMobileActiveHostAudioRequestId = previousProofRequestId;
                    if (previousGlobalProofRequestId === undefined) delete proofGlobal.__tkrMobileActiveHostAudioRequestId;
                    else proofGlobal.__tkrMobileActiveHostAudioRequestId = previousGlobalProofRequestId;
                }
            }
        };`;
  let output;
  if (source.includes(observedDecodeCall)) {
    output = replaceExactlyOnce(
      source,
      observedDecodeCall,
      `${mobileAudioProofSetup}
        const observeDecodeInput = globalThis.__tkrMobileHostAudioDecodeInput;
        const decoding = observeDecodeInput === undefined
            ? decodeForProof()
            : Promise.resolve(observeDecodeInput(context, message.data, message.asset, message.voice)).then(decodeForProof);`,
      "built host decoder invocation",
    );
  } else {
    output = replaceExactlyOnce(
      source,
      "    void adapter.decode(context, message.data, message.asset).then((result) => {",
      `    const mobileAudioProof = globalThis.__tkrMobileHostAudioProof;
    const mobileAudioProofRequestId = mobileAudioProof?.begin?.(context, message) ?? null;
    const proofContext = context;
    const proofGlobal = globalThis;
    const previousProofRequestId = proofContext.__tkrMobileActiveHostAudioRequestId;
    const previousGlobalProofRequestId = proofGlobal.__tkrMobileActiveHostAudioRequestId;
    let decoding;
    try {
      if (mobileAudioProofRequestId !== null) {
        proofContext.__tkrMobileActiveHostAudioRequestId = mobileAudioProofRequestId;
        proofGlobal.__tkrMobileActiveHostAudioRequestId = mobileAudioProofRequestId;
      }
      decoding = adapter.decode(context, message.data, message.asset);
    } finally {
      if (mobileAudioProofRequestId !== null) {
        if (previousProofRequestId === undefined) delete proofContext.__tkrMobileActiveHostAudioRequestId;
        else proofContext.__tkrMobileActiveHostAudioRequestId = previousProofRequestId;
        if (previousGlobalProofRequestId === undefined) delete proofGlobal.__tkrMobileActiveHostAudioRequestId;
        else proofGlobal.__tkrMobileActiveHostAudioRequestId = previousGlobalProofRequestId;
      }
    }
    void decoding.then((result) => {`,
      "built host decoder invocation",
    );
  }
  const preparedLine = output.match(/^[ \t]*onPrepared\(message, result\);$/gm);
  if (preparedLine === null || preparedLine.length !== 1) {
    throw new Error(`built prepared host decoder result expected one callback, found ${preparedLine?.length ?? 0}`);
  }
  const indent = preparedLine[0].match(/^[ \t]*/)[0];
  output = replaceExactlyOnce(
    output,
    preparedLine[0],
    `${indent}const resultProofRequestId = mobileAudioProof?.prepared?.(context, message, result, mobileAudioProofRequestId) ?? null;
${indent}if (resultProofRequestId !== null) result.mobileProofRequestId = resultProofRequestId;
${indent}onPrepared(message, result);`,
    "built prepared host decoder result",
  );
  output = replaceExactlyOnce(
    output,
    "            node.port.onmessage = (event) => {",
    `            globalThis.__tkrMobileAudioProofGraph = { context, node };
            globalThis.__tkrAppleAudioProofAttach?.(context, node);
            node.port.onmessage = (event) => {`,
    "built production AudioWorklet graph attach",
  );
  output = replaceExactlyOnce(
    output,
    "        sink.notifyWorkletFailure(message.voice, code, error instanceof Error ? error.message : String(error));",
    "        globalThis.__tkrMobileHostAudioProof?.rejected?.(context, message, error);\n        sink.notifyWorkletFailure(message.voice, code, error instanceof Error ? error.message : String(error));",
    "built host decoder rejection event",
  );
  return output;
}


export function instrumentDistHostAudioSource(source) {
  return replaceExactlyOnce(
    source,
    `        const audio = await decodeContext.decodeAudioData(input.buffer);
        return prepareHostDecodedAudio(audio, info, context.sampleRate);`,
    `        const requestId = globalThis.__tkrMobileHostAudioProof?.decoderInput?.(decodeContext, input.buffer) ?? null;
        const audio = await decodeContext.decodeAudioData(input.buffer);
        const prepared = prepareHostDecodedAudio(audio, info, context.sampleRate);
        globalThis.__tkrMobileHostAudioProof?.tagPrepared?.(audio, prepared, requestId);
        return prepared;`,
    "built decoded AudioBuffer to prepared PCM handoff",
  );
}

export function mobileHostAudioProofPlugin() {
  return {
    name: "tkr-mobile-host-audio-proof",
    setup(build) {
      build.onLoad({ filter: /[\\/]runner-web[\\/](?:src[\\/](?:audio-sink|host-audio)\.ts|dist[\\/](?:audio-sink|host-audio)\.js)$/ }, (args) => {
        const source = readFileSync(args.path, "utf8");
        const audioSink = basename(args.path).startsWith("audio-sink.");
        const sourceTypescript = args.path.endsWith(".ts");
        const instrumented = sourceTypescript
          ? (audioSink ? instrumentHostAudioSinkSource(source) : instrumentHostAudioSource(source))
          : (audioSink ? instrumentDistHostAudioSinkSource(source) : instrumentDistHostAudioSource(source));
        return { contents: instrumented, loader: sourceTypescript ? "ts" : "js", resolveDir: dirname(args.path) };
      });
    },
  };
}
