/** A rectangle in the picture's own pixels. */
export interface PictureRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** How far to scroll one axis so that `start..end` is inside `from..to`: nothing when it already is. */
function shift(start: number, end: number, from: number, to: number): number {
  if (start < from) return start - from;
  // Something larger than the view shows its start.
  return end > to ? Math.min(end - to, start - from) : 0;
}

/** Scroll `scroller` as little as possible so `rect` of the picture on `canvas` is visible. Its zoom does not change. */
export function revealInScroller(scroller: Element | null, canvas: HTMLCanvasElement | null, rect: PictureRect): void {
  if (scroller === null || canvas === null || canvas.width === 0 || canvas.height === 0) return;
  const picture = canvas.getBoundingClientRect();
  const box = scroller.getBoundingClientRect();
  const left = box.left + scroller.clientLeft;
  const top = box.top + scroller.clientTop;
  const scaleX = picture.width / canvas.width;
  const scaleY = picture.height / canvas.height;
  const x = picture.left + rect.x * scaleX;
  const y = picture.top + rect.y * scaleY;
  // Whole pixels, rounded outwards: a scroll position may be truncated, which would leave an edge hidden.
  const outwards = (by: number): number => by < 0 ? Math.floor(by) : Math.ceil(by);
  const dx = outwards(shift(x, x + rect.width * scaleX, left, left + scroller.clientWidth));
  const dy = outwards(shift(y, y + rect.height * scaleY, top, top + scroller.clientHeight));
  if (dx !== 0) scroller.scrollLeft += dx;
  if (dy !== 0) scroller.scrollTop += dy;
}
