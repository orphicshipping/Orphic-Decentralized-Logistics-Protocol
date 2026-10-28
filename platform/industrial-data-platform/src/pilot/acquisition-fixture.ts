import { createServer } from "node:http"
import { hashCanonical } from "../foundation/canonical"

/** Owned deterministic loopback source for the opt-in local-only controller
 * profile. It supplies no provider authenticity, source rights or live data. */
export async function startAcquisitionFixture(port: number) {
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw new Error("Invalid local fixture port.")
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1")
    if (request.method !== "GET" || url.pathname !== "/acquisition/pages" || [...url.searchParams.keys()].some(key => !["portfolio", "page", "pageToken", "cursor"].includes(key)) || [...url.searchParams.keys()].some(key => url.searchParams.getAll(key).length !== 1) || url.searchParams.get("portfolio") !== "synthetic-huron-usgs") {
      response.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: "acquisition-fixture-query" })); return
    }
    const index = url.searchParams.get("page"), token = url.searchParams.get("pageToken"), cursor = url.searchParams.get("cursor")
    if (!(index === "0" && token === null || index === "1" && token === "synthetic-page-2") || cursor !== null && cursor !== "synthetic-revision-2") {
      response.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify({ error: "acquisition-fixture-token" })); return
    }
    const n = Number(index), listingId = `synthetic-${hashCanonical({ portfolio: "synthetic-huron-usgs", cursor })}`
    const documentJson = '{\r\n"type":"FeatureCollection","features":' + JSON.stringify([{ type: "Feature", id: `synthetic-event-${n}`, properties: { mag: n === 0 ? 0 : null, magType: "mw", time: 1793102400000, updated: 1793102400000, place: "Synthetic Huron corridor π", status: "reviewed" }, geometry: { type: "Point", coordinates: [10 + n, 45, 8] } }]) + '\r\n}'
    const page = { index: n, requestToken: token, nextPageToken: n === 0 ? "synthetic-page-2" : null, listingId,
      documentJson, itemCount: 1, nextPosition: "synthetic-revision-2", positionRelation: cursor === "synthetic-revision-2" ? "UNCHANGED" : "ADVANCE" }
    response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" }).end(JSON.stringify({ contract: "orphic.synthetic-usgs-page.v1", page }))
  })
  await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", resolve) })
  const address = server.address(); if (!address || typeof address === "string") throw new Error("Local fixture did not bind.")
  return { endpoint: `http://127.0.0.1:${address.port}/acquisition/pages`, close: () => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())) }
}
