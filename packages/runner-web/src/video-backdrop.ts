import type { AssetKey, Diagnostic, HostDisplayGeometry, VideoBackdrop } from "@tk-reawakened/core";
import type { HostViewport } from "./host-state.ts";

/** Native presentation below the normal renderer (docs/spec/engine/video-backdrop.md). */
export function createVideoBackdropHost(
  viewport: HostViewport | undefined,
  audio: AudioContext,
  read: (key: AssetKey) => Promise<Uint8Array | null>,
  diagnose: (diagnostic: Diagnostic) => void,
) {
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const reported = new Set<AssetKey>();
  let declaration: VideoBackdrop | null = null;
  let active: ReturnType<typeof mount> | null = null;
  let gestured = false;
  let volume = 1;
  let gameReduceMotion = false;
  const motionSuppressed = (): boolean => gameReduceMotion || reducedMotion.matches;

  function mount(view: VideoBackdrop, host: HostViewport) {
    const document = host.canvas.ownerDocument;
    const layer = document.createElement("div");
    layer.setAttribute("aria-hidden", "true");
    Object.assign(layer.style, { position: "absolute", inset: "0", zIndex: "-1", background: "black", pointerEvents: "none" });
    const game = document.createElement("div");
    const slot = document.createElement("div");
    const cropper = document.createElement("div");
    for (const box of [game, slot, cropper]) Object.assign(box.style, { position: "absolute", overflow: "hidden" });
    const poster = document.createElement("img");
    poster.alt = "";
    poster.hidden = true;
    Object.assign(poster.style, { position: "absolute", inset: "0", width: "100%", height: "100%", objectFit: view.fit });
    const video = document.createElement("video");
    video.playsInline = true;
    video.disablePictureInPicture = true;
    video.preload = "auto";
    video.loop = view.loop;
    video.muted = !view.audio;
    Object.assign(video.style, { position: "absolute", left: "0", top: "0", transformOrigin: "0 0" });
    cropper.hidden = true;
    cropper.append(video);
    slot.append(poster, cropper);
    game.append(slot);
    layer.append(game);
    const previousBackground = host.canvas.style.backgroundColor;
    const previousIsolation = host.viewport.style.isolation;
    const previousPosition = host.viewport.style.position;
    host.viewport.style.isolation = "isolate";
    if (getComputedStyle(host.viewport).position === "static") host.viewport.style.position = "relative";
    host.canvas.style.backgroundColor = "transparent";
    host.viewport.insertBefore(layer, host.canvas);

    let url: string | null = null;
    let posterUrl: string | null = null;
    let gain: GainNode | null = null;
    let source: MediaElementAudioSourceNode | null = null;
    let stopped = false;
    let playing = false;
    let bad = false;
    const window = document.defaultView;
    let focused = document.hasFocus();
    let startControl: HTMLButtonElement | null = null;
    let targetW = 0;
    let targetH = 0;
    let lastRegion: HostDisplayGeometry["game"] | undefined;
    let lastWidth = 0;
    let lastHeight = 0;

    const reveal = (): void => {
      const visible = playing && !bad && !motionSuppressed();
      cropper.hidden = !visible;
      poster.hidden = visible || posterUrl === null;
    };
    function fail(message: string): void {
      if (stopped || bad) return;
      bad = true;
      reveal();
      removeStartControl();
      releaseVideo();
      report(view, message);
    }
    function releaseVideo(): void {
      if (url === null) return;
      video.pause();
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
      url = null;
      source?.disconnect();
      gain?.disconnect();
    }
    function playbackAllowed(): boolean {
      return focused && !document.hidden && (view.audio ? gestured : !motionSuppressed());
    }
    function removeStartControl(): void {
      if (startControl === null) return;
      const restoreFocus = document.activeElement === startControl;
      startControl.remove();
      startControl = null;
      if (restoreFocus && !stopped) host.canvas.focus();
    }
    function placeStartControl(): void {
      if (startControl === null || view.retry === null || lastRegion === undefined) return;
      const { x, y, w, h } = view.retry;
      const sx = lastRegion.width / lastWidth;
      const sy = lastRegion.height / lastHeight;
      place(startControl, lastRegion.x + x * sx, lastRegion.y + y * sy, w * sx, h * sy);
      startControl.style.fontSize = `${Math.min(14, h * sy * 0.74)}px`;
    }
    function offerStartControl(): void {
      if (stopped || bad || startControl !== null || !video.paused || (!view.audio && motionSuppressed())) return;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "backdrop-play-control";
      button.textContent = view.retry === null ? "Play video" : "Play";
      button.setAttribute("aria-label", "Play video");
      Object.assign(button.style, {
        position: "absolute", zIndex: "3", font: "600 12px system-ui", // Above the fallback touch layer (2).
        color: "#fff", background: "#25252b", border: "1px solid #a8a8b8", borderRadius: "3px",
      });
      if (view.retry === null) {
        Object.assign(button.style, { right: "8px", top: "1px", minHeight: "20px", padding: "1px 8px" });
      } else {
        Object.assign(button.style, {
          boxSizing: "border-box", padding: "0", lineHeight: "1", overflow: "hidden",
          whiteSpace: "nowrap", outlineOffset: "-2px",
        });
      }
      // Native keyboard activation must not also confirm a selected game action.
      const consumeGameKey = (event: KeyboardEvent): void => event.stopPropagation();
      button.addEventListener("keydown", consumeGameKey);
      button.addEventListener("keyup", consumeGameKey);
      button.addEventListener("click", (event) => {
        if (!event.isTrusted || !playbackAllowed()) return;
        if (view.audio && audio.state === "suspended") void audio.resume();
        startPlayback();
      });
      startControl = button;
      placeStartControl();
      host.viewport.append(button);
    }
    function reconcilePlayback(): void {
      if (!playbackAllowed()) {
        video.pause();
        return;
      }
      if (startControl === null) startPlayback();
    }
    function startPlayback(): void {
      if (stopped || bad || url === null || !video.paused || video.ended) return;
      void video.play().catch((error: unknown) => {
        if (error instanceof DOMException) {
          if (error.name === "NotAllowedError") { offerStartControl(); return; }
          if (error.name === "AbortError") return;
        }
        fail("the native video player could not start this asset");
      });
    }
    function fit(): void {
      const width = video.videoWidth;
      const height = video.videoHeight;
      if (width === 0 || height === 0 || targetW <= 0 || targetH <= 0) return;
      const crop = view.crop ?? { x: 0, y: 0, w: width, h: height };
      if (crop.x + crop.w > width || crop.y + crop.h > height) {
        fail("the source crop is outside the decoded video");
        return;
      }
      const scale = view.fit === "cover" ? Math.max(targetW / crop.w, targetH / crop.h) : Math.min(targetW / crop.w, targetH / crop.h);
      const w = crop.w * scale;
      const h = crop.h * scale;
      place(cropper, (targetW - w) / 2, (targetH - h) / 2, w, h);
      // Transform the native image rather than rounding the scaled element and its offset separately.
      video.width = width;
      video.height = height;
      video.style.transform = `translate(${-crop.x * scale}px, ${-crop.y * scale}px) scale(${scale})`;
    }
    const onPreferenceChange = (): void => {
      reveal();
      if (!view.audio && motionSuppressed()) removeStartControl();
      reconcilePlayback();
    };
    const onBlur = (): void => { focused = false; reconcilePlayback(); };
    const onFocus = (): void => { focused = true; reconcilePlayback(); };
    reducedMotion.addEventListener("change", onPreferenceChange);
    window?.addEventListener("blur", onBlur);
    window?.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", reconcilePlayback);
    video.addEventListener("loadedmetadata", fit);
    video.addEventListener("playing", () => { playing = true; reveal(); removeStartControl(); });
    video.addEventListener("error", () => fail(video.error?.message || "the host could not decode the video"));

    if (view.poster !== null) void read(view.poster).then((bytes) => {
      if (stopped || bytes === null) return;
      posterUrl = objectUrl(bytes);
      poster.src = posterUrl;
      reveal();
    }).catch(() => { /* A missing optional poster does not prevent playback. */ });
    void read(view.asset).then((bytes) => {
      if (stopped) return;
      if (bytes === null) { fail("the video is not in the game package"); return; }
      if (view.audio) {
        source = audio.createMediaElementSource(video);
        gain = audio.createGain();
        gain.gain.value = volume;
        source.connect(gain).connect(audio.destination);
      }
      url = objectUrl(bytes);
      video.src = url;
      reconcilePlayback();
    }).catch(() => fail("could not read the video from the game package"));

    return {
      reconcilePlayback,
      preferenceChanged: onPreferenceChange,
      volume(value: number) { if (gain !== null && gain.gain.value !== value) gain.gain.value = value; },
      layout({ game: region }: HostDisplayGeometry, width: number, height: number) {
        if (lastWidth === width && lastHeight === height && lastRegion !== undefined && lastRegion.x === region.x
          && lastRegion.y === region.y && lastRegion.width === region.width && lastRegion.height === region.height) return;
        lastRegion = region;
        lastWidth = width;
        lastHeight = height;
        const { x, y, w, h } = view.rect ?? { x: 0, y: 0, w: width, h: height };
        const sx = region.width / width;
        const sy = region.height / height;
        place(game, region.x, region.y, region.width, region.height);
        targetW = w * sx;
        targetH = h * sy;
        place(slot, x * sx, y * sy, targetW, targetH);
        placeStartControl();
        fit();
      },
      stop() {
        stopped = true;
        reducedMotion.removeEventListener("change", onPreferenceChange);
        window?.removeEventListener("blur", onBlur);
        window?.removeEventListener("focus", onFocus);
        document.removeEventListener("visibilitychange", reconcilePlayback);
        releaseVideo();
        if (posterUrl !== null) URL.revokeObjectURL(posterUrl);
        removeStartControl();
        layer.remove();
        host.canvas.style.backgroundColor = previousBackground;
        host.viewport.style.isolation = previousIsolation;
        host.viewport.style.position = previousPosition;
      },
    };
  }

  function report(view: VideoBackdrop, message: string): void {
    if (reported.has(view.asset)) return;
    reported.add(view.asset);
    diagnose({ code: "host.backdrop-unsupported", file: view.file, line: view.line, message: `${view.asset}: ${message}` });
  }

  return {
    reconcile(next: VideoBackdrop | null, gain: number, reduceMotion: boolean) {
      const motionChanged = gameReduceMotion !== reduceMotion;
      gameReduceMotion = reduceMotion;
      volume = gain;
      if (declaration === next) {
        active?.volume(gain);
        if (motionChanged) active?.preferenceChanged();
        return;
      }
      active?.stop();
      active = null;
      declaration = next;
      if (next === null) return;
      if (viewport === undefined || viewport.canvas.parentElement !== viewport.viewport) report(next, "this runner has no video backdrop surface");
      else active = mount(next, viewport);
    },
    gesture() { gestured = true; active?.reconcilePlayback(); },
    layout(geometry: HostDisplayGeometry, width: number, height: number) { active?.layout(geometry, width, height); },
    dispose() { active?.stop(); active = null; declaration = null; },
  };
}

function place(element: HTMLElement, x: number, y: number, w: number, h: number): void {
  Object.assign(element.style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
}

function objectUrl(bytes: Uint8Array): string {
  const part = bytes.buffer instanceof ArrayBuffer ? new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength) : new Uint8Array(bytes);
  return URL.createObjectURL(new Blob([part]));
}
