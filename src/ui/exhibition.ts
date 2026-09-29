/** Local display controls only. The homepage never reaches into this frame. */
export function mountExhibitionControls(canvas: HTMLCanvasElement): void {
  const root = document.documentElement;
  root.dataset.inspect = 'false';
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', 'Geographic globe. Drag to rotate; wheel to zoom; slash for view commands.');
  // Capture runs before the existing command bar's slash listener, allowing
  // that same input and grammar to work after revealing the controls.
  window.addEventListener('keydown', (event) => {
    const target = event.target as HTMLElement | null;
    const editing = target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
    if (event.key === '/' && !editing && !event.ctrlKey && !event.metaKey && !event.altKey) {
      root.dataset.inspect = 'true';
    } else if (event.key === 'Escape' && root.dataset.inspect === 'true') {
      root.dataset.inspect = 'false';
      canvas.focus({ preventScroll: true });
    }
  }, { capture: true });
}
