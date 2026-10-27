/** Small same-origin navigation/session bridge. Existing view engines stay isolated. */
import { runtimePlatformAccessTokenProvider } from '../data/platform/accessToken';

if (window.parent !== window && new URLSearchParams(location.search).get('embed') === '1') {
  try {
    if (window.parent.location.origin === location.origin) {
      const provider = runtimePlatformAccessTokenProvider(window.parent as unknown as typeof globalThis);
      if (provider && !window.orphicRuntimeAuthentication) window.orphicRuntimeAuthentication = { getAccessToken: () => {
        const current = runtimePlatformAccessTokenProvider(window.parent as unknown as typeof globalThis);
        if (!current) throw new Error('The parent identity bridge is no longer available.');
        return current();
      } };
      const views: Record<string, string> = { 'index.html': 'overview', 'twin.html': 'twin', 'scene.html': 'scene', 'instrument-workbench.html': 'instruments', 'industrial.html': 'industrial' };
      document.addEventListener('click', event => {
        const anchor = (event.target as Element | null)?.closest?.('a');
        if (!(anchor instanceof HTMLAnchorElement) || anchor.target || anchor.download) return;
        const url = new URL(anchor.href, location.href), view = views[url.pathname.split('/').pop() || ''];
        if (url.origin !== location.origin || !view || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
        event.preventDefault(); window.parent.postMessage({ contract: 'orphic.workspace.navigate.v1', view }, location.origin);
      });
      window.addEventListener('keydown', event => { if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); window.parent.postMessage({ contract: 'orphic.workspace.terminal-focus.v1' }, location.origin); } });
    }
  } catch { /* A different origin cannot inherit a session bridge. */ }
}
