/**
 * Safe pointer capture helpers shared by touch and stylus motion hooks.
 */
export function setPointerCaptureSafe(el: HTMLElement, pointerId: number): void {
  if (typeof el.setPointerCapture !== 'function') return;
  try {
    el.setPointerCapture(pointerId);
  } catch {
    // Ignore synthetic or already-released pointer events.
  }
}

export function releasePointerCaptureSafe(el: HTMLElement, pointerId: number): void {
  if (typeof el.releasePointerCapture !== 'function') return;
  try {
    if (typeof el.hasPointerCapture === 'function' && !el.hasPointerCapture(pointerId)) {
      return;
    }
    el.releasePointerCapture(pointerId);
  } catch {
    // Ignore already-released pointers.
  }
}
