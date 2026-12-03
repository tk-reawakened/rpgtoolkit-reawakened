import type { DecodedTexture } from "@tk-reawakened/core";
import type { previewArtworkSource } from "@tk-reawakened/editor-model";
import type { ReadSignal } from "@tk-reawakened/platform-services";
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "preact/hooks";

export type ArtworkFramePreview = (frameId: string, signal: ReadSignal) => ReturnType<typeof previewArtworkSource>;
type PreviewResult = Awaited<ReturnType<ArtworkFramePreview>>;

/** Request identity gates rendering as well as completion: old pixels disappear before an effect runs. */
export function useArtworkPreview(load: ArtworkFramePreview, frameId: string) {
  const [refresh, setRefresh] = useState(0);
  const request = useMemo(() => ({ load, frameId, refresh }), [load, frameId, refresh]);
  const [completed, setCompleted] = useState<{ readonly request: typeof request; readonly result: PreviewResult } | null>(null);
  useLayoutEffect(() => {
    const controller = new AbortController();
    setCompleted(null);
    if (request.frameId !== "") {
      void request.load(request.frameId, controller.signal).then((result) => {
        if (!controller.signal.aborted) setCompleted({ request, result });
      }, (error: unknown) => {
        if (!controller.signal.aborted) setCompleted({ request, result: { ok: false, message: error instanceof Error ? error.message : String(error) } });
      });
    }
    return () => controller.abort();
  }, [request]);
  const result = completed?.request === request ? completed.result : null;
  const fail = useCallback((message: string) => setCompleted({ request, result: { ok: false, message } }), [request]);
  return {
    picture: result?.ok === true ? result.picture : null,
    loading: frameId !== "" && result === null,
    message: frameId === "" ? "No frame selected." : result === null ? "Loading artwork pixels…"
      : result.ok ? "Read-only artwork preview. Crop outlines do not change pixels." : `Artwork preview unavailable: ${result.message}`,
    refresh: () => setRefresh((value) => value + 1),
    fail,
  };
}

/** Canvas is presentation only; the shared model's straight RGBA never passes back through it. */
export function useArtworkPixelCanvases(picture: DecodedTexture | null, fail: (message: string) => void) {
  const main = useRef<HTMLCanvasElement>(null);
  const overview = useRef<HTMLCanvasElement>(null);
  const overviewWidth = picture === null ? 1 : Math.max(1, Math.round(picture.w * Math.min(1, 160 / picture.w, 144 / picture.h)));
  const overviewHeight = picture === null ? 1 : Math.max(1, Math.round(picture.h * Math.min(1, 160 / picture.w, 144 / picture.h)));
  useLayoutEffect(() => {
    if (picture === null) return;
    const canvas = main.current;
    const thumbnail = overview.current;
    if (canvas === null || thumbnail === null) return;
    const context = canvas.getContext("2d");
    const thumbnailContext = thumbnail.getContext("2d");
    if (context === null || thumbnailContext === null) {
      fail("This host could not create a canvas for the verified pixels.");
      return;
    }
    // The shared compositor owns this fresh ArrayBuffer; no SharedArrayBuffer crosses this seam.
    context.putImageData(new ImageData(new Uint8ClampedArray(picture.rgba.buffer as ArrayBuffer, picture.rgba.byteOffset, picture.rgba.byteLength), picture.w, picture.h), 0, 0);
    thumbnailContext.clearRect(0, 0, thumbnail.width, thumbnail.height);
    thumbnailContext.imageSmoothingEnabled = false;
    thumbnailContext.drawImage(canvas, 0, 0, thumbnail.width, thumbnail.height);
  }, [picture, fail]);
  return { main, overview, overviewWidth, overviewHeight };
}
