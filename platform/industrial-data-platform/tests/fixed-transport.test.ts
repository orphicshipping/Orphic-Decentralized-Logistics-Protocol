import assert from "node:assert/strict"
import { getEventListeners } from "node:events"
import { createServer } from "node:http"
import test from "node:test"
import { gzipSync } from "node:zlib"
import { FoundationError } from "../src/foundation/canonical"
import { fetchFixed } from "../src/platform/transport"

const SOURCE = "fmcsa-company-census", MAX_BYTES = 8192
const errorIs = (code: string, http: number) => (error: unknown) => error instanceof FoundationError && error.code === code && error.http === http

async function withFetch<T>(fetcher: typeof fetch, run: () => Promise<T>): Promise<T> {
  const prior = globalThis.fetch
  globalThis.fetch = fetcher
  try { return await run() } finally { globalThis.fetch = prior }
}

function streamed(chunks: Uint8Array[], headers: Record<string, string> = {}, status = 200, cancel?: () => void | Promise<void>) {
  let pulls = 0, cancellations = 0
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (pulls === chunks.length) { controller.close(); return }
      controller.enqueue(chunks[pulls++])
    },
    cancel() { cancellations++; return cancel?.() },
  }, { highWaterMark: 0 })
  return { response: new Response(body, { status, headers }), pulls: () => pulls, cancellations: () => cancellations }
}

test("fixed transport cancels an oversized decoded stream without buffering its complete body", async () => {
  const source = streamed(Array.from({ length: 256 }, () => new Uint8Array(MAX_BYTES)))
  await withFetch(async () => source.response, async () => {
    await assert.rejects(fetchFixed(SOURCE), errorIs("intake-limit", 413))
  })
  assert.equal(source.cancellations(), 1)
  assert.ok(source.pulls() <= 2, `The complete 2MiB stream must not be consumed; read ${source.pulls()} chunks.`)
  assert.equal(source.response.body?.locked, false)
})

test("fixed transport preserves exact bounded binary bytes, metadata and the fixed HTTPS request", async () => {
  const expected = Buffer.alloc(MAX_BYTES)
  for (let index = 0; index < expected.length; index++) expected[index] = index % 251
  const source = streamed([new Uint8Array(expected.subarray(0, 17)), new Uint8Array(expected.subarray(17))], {
    "content-length": String(MAX_BYTES), "content-type": "application/json; charset=utf-8", "last-modified": "Tue, 27 Oct 2026 12:00:00 GMT",
  })
  let calls = 0
  await withFetch(async (url, options) => {
    calls++
    assert.ok(url instanceof URL)
    assert.equal(url.protocol, "https:"); assert.equal(url.hostname, "data.transportation.gov")
    assert.equal(url.searchParams.get("$limit"), "1")
    assert.equal(options?.redirect, "error")
    assert.ok(options?.signal instanceof AbortSignal)
    const headers = new Headers(options.headers)
    assert.equal(headers.get("accept"), "application/json")
    assert.equal(headers.has("authorization"), false)
    assert.match(headers.get("user-agent") ?? "", /bounded source qualification/)
    return source.response
  }, async () => {
    const actual = await fetchFixed(SOURCE)
    assert.deepEqual(actual.body, expected)
    assert.equal(actual.contentType, "application/json; charset=utf-8")
    assert.equal(actual.lastModified, "Tue, 27 Oct 2026 12:00:00 GMT")
    assert.equal(actual.status, 200)
  })
  assert.equal(calls, 1); assert.equal(source.cancellations(), 0); assert.equal(source.response.body?.locked, false)
})

test("oversized Content-Length is refused and cancelled before reading any response chunk", async () => {
  for (const length of ["8193", "9999999999999999999999999999999999999999999999"]) {
    const source = streamed([new Uint8Array(1)], { "content-length": length })
    await withFetch(async () => source.response, async () => assert.rejects(fetchFixed(SOURCE), errorIs("intake-limit", 413)))
    assert.equal(source.pulls(), 0); assert.equal(source.cancellations(), 1); assert.equal(source.response.body?.locked, false)
  }
})

test("malformed Content-Length fails closed before consumption", async () => {
  for (const length of ["", "-1", "+1", "1e3", "8192.0", "NaN", "Infinity", "8192, 8192", "8192,8193"]) {
    const source = streamed([new Uint8Array(1)], { "content-length": length })
    await withFetch(async () => source.response, async () => assert.rejects(fetchFixed(SOURCE), errorIs("transport", 502)))
    assert.equal(source.pulls(), 0, length); assert.equal(source.cancellations(), 1, length)
  }
})

test("missing or misleading compressed length cannot replace the actual decoded byte bound", async () => {
  const cases: Record<string, string>[] = [{}, { "content-length": "1" }, { "content-length": "64", "content-encoding": "gzip" }]
  for (const headers of cases) {
    // Fetch delivers decoded chunks, even when the response still carries an
    // encoded Content-Length. No network or decompressor is mocked as trusted.
    const source = streamed([new Uint8Array(MAX_BYTES), new Uint8Array(1), new Uint8Array(1_000_000)], headers)
    await withFetch(async () => source.response, async () => assert.rejects(fetchFixed(SOURCE), errorIs("intake-limit", 413)))
    assert.equal(source.pulls(), 2); assert.equal(source.cancellations(), 1); assert.equal(source.response.body?.locked, false)
  }
})

test("actual Fetch gzip decoding remains bounded when the compressed Content-Length is small", async () => {
  const small = Buffer.from(Array.from({ length: MAX_BYTES }, (_, index) => index % 251)), large = Buffer.alloc(2 * 1024 * 1024, 65)
  const compressed = { small: gzipSync(small), large: gzipSync(large) }
  assert.ok(compressed.large.byteLength < MAX_BYTES, "The encoded header must pass the wire-size precheck.")
  let selected: keyof typeof compressed = "small", fetched: Response | null = null
  const actualFetch = globalThis.fetch
  const server = createServer((_request, response) => {
    const bytes = compressed[selected]
    response.writeHead(200, { "content-type": "application/json", "content-encoding": "gzip", "content-length": String(bytes.byteLength) })
    response.end(bytes)
  })
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve) })
  try {
    const address = server.address(); assert.ok(address && typeof address === "object")
    await withFetch(async (url, options) => {
      assert.ok(url instanceof URL && url.protocol === "https:" && url.hostname === "data.transportation.gov")
      // Only this test adapter maps the unchanged fixed target to its own
      // loopback fixture. Actual Fetch performs decompression and cancellation.
      fetched = await actualFetch(`http://127.0.0.1:${address.port}/`, options)
      return fetched
    }, async () => {
      assert.deepEqual((await fetchFixed(SOURCE)).body, small)
      selected = "large"
      await assert.rejects(fetchFixed(SOURCE), errorIs("intake-limit", 413))
    })
    assert.equal((fetched as Response | null)?.body?.locked, false)
  } finally {
    const closed = new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
    server.closeAllConnections()
    await closed
  }
})

test("a bounded body does not use Content-Length as a decoded-size assertion", async () => {
  const cases: Record<string, string>[] = [{}, { "content-length": "0" }, { "content-length": "00008192" }, { "content-length": "8", "content-encoding": "gzip" }]
  for (const headers of cases) {
    const source = streamed([new Uint8Array(MAX_BYTES)], headers)
    await withFetch(async () => source.response, async () => assert.equal((await fetchFixed(SOURCE)).body.byteLength, MAX_BYTES))
    assert.equal(source.cancellations(), 0); assert.equal(source.response.body?.locked, false)
  }
  await withFetch(async () => new Response(null), async () => {
    const actual = await fetchFixed(SOURCE)
    assert.equal(actual.body.byteLength, 0); assert.equal(actual.contentType, "application/json"); assert.equal(actual.lastModified, null)
  })
})

test("non-200 transport responses discard their body before any buffering", async () => {
  const source = streamed([new Uint8Array(2 * 1024 * 1024)], { "content-length": "2097152" }, 503)
  await withFetch(async () => source.response, async () => assert.rejects(fetchFixed(SOURCE), errorIs("transport", 502)))
  assert.equal(source.pulls(), 0); assert.equal(source.cancellations(), 1); assert.equal(source.response.body?.locked, false)
})

test("stream failure releases the reader and cleanup does not mask the original error", async () => {
  let pulls = 0
  const original = new Error("source-body-failed")
  const response = new Response(new ReadableStream<Uint8Array>({
    pull(controller) { if (++pulls === 1) controller.enqueue(new Uint8Array(1)); else controller.error(original) },
  }, { highWaterMark: 0 }))
  await withFetch(async () => response, async () => assert.rejects(fetchFixed(SOURCE), error => error === original))
  assert.equal(response.body?.locked, false)
  const rejectedCleanup = streamed([new Uint8Array(MAX_BYTES + 1)], {}, 200, () => Promise.reject(new Error("cancel-failed")))
  await withFetch(async () => rejectedCleanup.response, async () => assert.rejects(fetchFixed(SOURCE), errorIs("intake-limit", 413)))
  assert.equal(rejectedCleanup.cancellations(), 1); assert.equal(rejectedCleanup.response.body?.locked, false)
})

async function withDeadline<T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> {
  const prior = AbortSignal.timeout
  AbortSignal.timeout = milliseconds => { assert.equal(milliseconds, 25_000); return signal }
  try { return await run() } finally { AbortSignal.timeout = prior }
}

test("the same 25s deadline remains active during a stalled body and does not await an uncooperative cancellation", { timeout: 5000 }, async () => {
  const controller = new AbortController(), reason = new DOMException("source deadline elapsed", "TimeoutError")
  let begin!: () => void, cancellations = 0
  const pendingRead = new Promise<void>(resolve => { begin = resolve })
  const response = new Response(new ReadableStream<Uint8Array>({
    pull() { begin() },
    cancel() { cancellations++; return new Promise<void>(() => {}) },
  }, { highWaterMark: 0 }))
  await withDeadline(controller.signal, async () => withFetch(async (_url, options) => {
    assert.equal(options?.signal, controller.signal)
    return response
  }, async () => {
    const outcome = fetchFixed(SOURCE)
    await pendingRead
    controller.abort(reason)
    await assert.rejects(outcome, error => error === reason)
  }))
  assert.equal(cancellations, 1); assert.equal(response.body?.locked, false)
  assert.equal(getEventListeners(controller.signal, "abort").length, 0)
})

test("a deadline already elapsed after headers cancels the unread body", async () => {
  const controller = new AbortController(), reason = new DOMException("source deadline elapsed", "TimeoutError")
  const source = streamed([new Uint8Array(1)])
  await withDeadline(controller.signal, async () => withFetch(async () => {
    controller.abort(reason)
    return source.response
  }, async () => assert.rejects(fetchFixed(SOURCE), error => error === reason)))
  assert.equal(source.pulls(), 0); assert.equal(source.cancellations(), 1); assert.equal(source.response.body?.locked, false)
})

test("blocked and arbitrary source identities never select an input URL or call fetch", async () => {
  let calls = 0
  await withFetch(async () => { calls++; throw new Error("unexpected-network-call") }, async () => {
    await assert.rejects(fetchFixed("maritime-ais"), errorIs("blocked-source", 400))
    for (const source of ["https://elsewhere.test", "../secret"]) await assert.rejects(fetchFixed(source), /not in the tracked inventory/)
  })
  assert.equal(calls, 0)
})
