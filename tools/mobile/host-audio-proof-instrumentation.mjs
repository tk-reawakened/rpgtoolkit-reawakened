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
          result: { readonly prepared: PreparedPcm; readonly lengthTicks: number | null },
          expectedRequestId: string | null,
        ) => void;
      };
    }).__tkrMobileHostAudioProof;
    const mobileAudioProofRequestId = mobileAudioProof?.begin(context, message) ?? null;
    const proofContext = context as AudioContext & { __tkrMobileActiveHostAudioRequestId?: string };
    const previousProofRequestId = proofContext.__tkrMobileActiveHostAudioRequestId;
    if (mobileAudioProofRequestId !== null) proofContext.__tkrMobileActiveHostAudioRequestId = mobileAudioProofRequestId;
    let decoding: ReturnType<HostAudioAdapter["decode"]>;
    try {
      decoding = adapter.decode(context, message.data, message.asset);
    } finally {
      if (mobileAudioProofRequestId !== null) {
        if (previousProofRequestId === undefined) delete proofContext.__tkrMobileActiveHostAudioRequestId;
        else proofContext.__tkrMobileActiveHostAudioRequestId = previousProofRequestId;
      }
    }
    void decoding.then((result) => {`,
    "host decoder invocation",
  );
  return replaceExactlyOnce(
    output,
    "        onPrepared(message, result);",
    "        mobileAudioProof?.prepared(context, message, result, mobileAudioProofRequestId);\n        onPrepared(message, result);",
    "prepared host decoder result",
  );
}

export function instrumentHostAudioSource(source) {
  return replaceExactlyOnce(
    source,
    "    const audio = await decodeContext.decodeAudioData(input.buffer);\n    return prepareHostDecodedAudio(audio, info, context.sampleRate);",
    `    const audio = await decodeContext.decodeAudioData(input.buffer);
    const prepared = prepareHostDecodedAudio(audio, info, context.sampleRate);
    (window as typeof window & {
      __tkrMobileHostAudioProof?: {
        tagPrepared: (decoded: AudioBuffer, result: HostDecodedAudio) => void;
      };
    }).__tkrMobileHostAudioProof?.tagPrepared(audio, prepared);
    return prepared;`,
    "decoded AudioBuffer to prepared PCM handoff",
  );
}

export function mobileHostAudioProofPlugin() {
  return {
    name: "tkr-mobile-host-audio-proof",
    setup(build) {
      build.onLoad({ filter: /[\\/]packages[\\/]runner-web[\\/]src[\\/](audio-sink|host-audio)\\.ts$/ }, (args) => {
        const source = readFileSync(args.path, "utf8");
        const instrumented = basename(args.path) === "audio-sink.ts"
          ? instrumentHostAudioSinkSource(source)
          : instrumentHostAudioSource(source);
        return { contents: instrumented, loader: "ts", resolveDir: dirname(args.path) };
      });
    },
  };
}
