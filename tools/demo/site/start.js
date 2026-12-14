// The demo page's start screen (#5162). The player loads at once, behind the screen. The screen offers "start" only
// when the game and its title movie are ready, so the visitor's first click or key press is the gesture the browser
// needs to play the title sound, and it reaches the player as that gesture.
(() => {
  const packagePath = document.querySelector('meta[name="demo-package"]')?.getAttribute("content");
  const overlay = document.getElementById("demo-start");
  const button = document.getElementById("demo-start-button");
  if (!packagePath || !overlay || !button) throw new Error("demo: the page is missing its package, start screen or button");

  // The player reads its package from the address. Add it without a reload, so `/` stays the address people share.
  // `mode=whole` fetches the package once, in one request. The visitor needs all of it before the title anyway, and it
  // does not depend on the host answering byte-range requests.
  const params = new URLSearchParams(location.search);
  if (!params.has("package")) {
    params.set("package", packagePath);
    params.set("mode", "whole");
    history.replaceState(null, "", `${location.pathname}?${params}`);
  }
  const player = document.createElement("script");
  player.src = "/apps/browser/player.js";
  document.body.append(player);

  const READY_WAIT_MS = 20000;
  const began = performance.now();
  let started = false;

  const failure = () => window.__report?.error ?? window.__live?.error ?? null;
  const ready = () => {
    if (window.__session === undefined) return false;
    const video = document.querySelector("#stage video");
    // The title movie is optional for the check: a page whose movie never loads still starts after a wait.
    return video === null ? performance.now() - began > 2000 : video.readyState >= 3 || performance.now() - began > READY_WAIT_MS;
  };

  const start = () => {
    if (started || button.disabled) return;
    started = true;
    overlay.hidden = true;
    document.getElementById("screen")?.focus();
  };

  button.addEventListener("click", start);

  // While the screen is up, no key reaches the game: Enter would otherwise choose New Game and skip the title. The first
  // key press is reported to the player as the visitor's gesture (docs/design/basic-demo/title-contract.md), and it starts
  // the game's title once the screen is ready. Tab and shortcuts with Ctrl, Alt or Meta are left alone.
  const swallowed = new Set();
  window.addEventListener("keydown", (event) => {
    if (overlay.hidden || !event.isTrusted || event.key === "Tab" || event.altKey || event.ctrlKey || event.metaKey) return;
    event.stopImmediatePropagation();
    event.preventDefault();
    swallowed.add(event.code);
    window.dispatchEvent(new Event("tkr-host-gesture"));
    start();
  }, true);
  window.addEventListener("keyup", (event) => {
    if (swallowed.delete(event.code)) event.stopImmediatePropagation();
  }, true);

  const timer = setInterval(() => {
    const problem = failure();
    if (problem !== null) {
      clearInterval(timer);
      button.hidden = true;
      document.getElementById("demo-start-note").textContent = `The game could not start: ${problem}. Try a current desktop browser.`;
      return;
    }
    if (!ready()) return;
    clearInterval(timer);
    button.disabled = false;
    button.textContent = "Click or press a key to start";
    button.focus();
  }, 100);
})();
