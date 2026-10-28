function observeOrphicFetch(config) {
  'use strict';
  const nativeFetch = window.fetch;
  const headers = ['content-type', 'x-read-receipt-hash', 'x-result-digest', 'x-source-read-receipt-hash', 'x-read-surface', 'x-response-canonical-digest', 'x-denied-read-receipt-hash'];
  window.fetch = async function (...args) {
    const input = args[0], init = args[1];
    const url = new URL(input instanceof Request ? input.url : String(input), location.href);
    const eligible = url.origin === config.origin && url.pathname.startsWith('/api/pilot/');
    const method = String(init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const requestBody = init?.body === undefined ? null : init.body;
    if (eligible && ((input instanceof Request && input.body !== null) || (requestBody !== null && typeof requestBody !== 'string'))) throw new Error('Local observer requires the exact string API request body.');
    if (eligible && (new TextEncoder().encode(url.href).length > config.maximumUrlBytes || (requestBody !== null && new TextEncoder().encode(requestBody).length > config.maximumRequestBytes))) throw new Error('Local observer request metadata exceeds its bound.');
    const response = await nativeFetch.apply(window, args);
    if (!eligible) return response;
    const reader = response.clone().body?.getReader();
    if (!reader) throw new Error('Local observer requires an original response stream.');
    const chunks = []; let bytes = 0;
    try {
      while (true) {
        const next = await reader.read(); if (next.done) break;
        bytes += next.value.byteLength;
        if (bytes > config.maximumResponseBytes) throw new Error('Local observer response exceeds its bound.');
        chunks.push(next.value);
      }
    } catch (error) { void reader.cancel().catch(() => {}); throw error; }
    finally { reader.releaseLock(); }
    const merged = new Uint8Array(bytes); let offset = 0;
    for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.length; }
    const selected = {};
    for (const name of headers) { const value = response.headers.get(name); if (value !== null) selected[name] = value; }
    // This test-only observer delays delivery until the original clone is
    // copied. The original request, Response, headers and bytes are unchanged.
    const snapshot = { url: url.href, method, status: response.status, requestBody, headers: selected, body: new TextDecoder('utf-8', { fatal: true }).decode(merged) };
    if (new TextEncoder().encode(JSON.stringify(snapshot)).length > config.maximumSnapshotBytes) throw new Error('Local observer serialized evidence exceeds its bound.');
    await window[config.binding](snapshot);
    return response;
  };
}
