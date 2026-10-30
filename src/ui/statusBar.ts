/**
 * Status bar — bottom-left mono readout of renderer vitals plus the
 * projection-authority disclaimer chip. Throttled to ~4Hz.
 */

import type { AppApi, AppEvents } from '../app/api';
import { detailHorizon } from '../core/renderBudget';

const THROTTLE_MS = 250;

function fmt(n: number): string {
  return Math.round(n).toLocaleString('en-US');
}

export function createStatusBar(api: AppApi): { el: HTMLElement } {
  const el = document.createElement('div');
  el.className = 'pe-statusbar';

  const seg = (label: string): HTMLElement => {
    const s = document.createElement('span');
    s.className = 'pe-sb-seg';
    const value = document.createElement('b');
    s.appendChild(document.createTextNode(`${label} `));
    s.appendChild(value);
    el.appendChild(s);
    return value;
  };

  const fpsSeg = seg('FPS');
  const altSeg = seg('ALT');
  const nodesSeg = seg('NODES');
  const routesSeg = seg('ROUTES');
  const particlesSeg = seg('PARTICLES');
  const qualitySeg = seg('QUALITY');

  const chip = document.createElement('span');
  chip.className = 'pe-sb-chip';
  chip.textContent = 'SYNTHETIC / DEMO DATA';
  el.appendChild(chip);

  const syncDisclaimer = (): void => {
    try {
      const snapshot = api.store.snapshot;
      const authority = api.store.projectionAuthority();
      chip.textContent = authority === 'SYNTHETIC'
        ? 'SYNTHETIC / DEMO DATA'
        : authority === 'UNADMITTED'
          ? 'UNADMITTED / READ-ONLY'
          : 'AUTHORITY UNSPECIFIED / READ-ONLY';
      chip.title = snapshot.meta.disclaimer;
    } catch {
      /* snapshot not loaded yet */
    }
  };
  syncDisclaimer();

  const render = (s: AppEvents['status']): void => {
    fpsSeg.textContent = fmt(s.fps);
    altSeg.textContent = `${fmt(s.altitudeKm)} KM`;
    nodesSeg.textContent = fmt(s.visibleNodes);
    routesSeg.textContent = fmt(s.visibleRoutes);
    particlesSeg.textContent = fmt(s.particles);
    qualitySeg.textContent = `${s.quality.toUpperCase()} · ${s.pixelRatio.toFixed(1)}× · ${detailHorizon(s.altitudeKm).toUpperCase()}`;
  };

  render({ fps: 0, altitudeKm: 0, visibleNodes: 0, visibleRoutes: 0, particles: 0, quality: 'quality', pixelRatio: 1 });

  let lastRender = 0;
  let pending: AppEvents['status'] | null = null;
  let timer = 0;

  api.events.on('status', (s) => {
    if (!chip.title) syncDisclaimer();
    const now = performance.now();
    if (now - lastRender >= THROTTLE_MS) {
      lastRender = now;
      render(s);
    } else {
      pending = s;
      if (!timer) {
        timer = window.setTimeout(() => {
          timer = 0;
          if (pending) {
            lastRender = performance.now();
            render(pending);
            pending = null;
          }
        }, THROTTLE_MS - (now - lastRender));
      }
    }
  });

  return { el };
}
