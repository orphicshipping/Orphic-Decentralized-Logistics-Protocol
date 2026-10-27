import assert from "node:assert/strict"
import test from "node:test"
import { exactReadQuery, MAX_PILOT_READ_RESPONSE_BYTES, MCP_READ_ENVELOPE_RESERVE_BYTES, requirePilotRead, requireReadTransferSize } from "../src/pilot/read-policy"
import { parsePilotRequestBytes, PilotRequestFormatError } from "../src/pilot/request-json"

test("read scopes reject repeated, unknown and missing selectors without silently choosing a resource", () => {
  const create = (query: string) => new Request(`https://orphic.example/read${query}`)
  assert.equal(exactReadQuery(create("?jobId=one&include=status"), ["jobId"], ["include"]).get("jobId"), "one")
  assert.equal(exactReadQuery(create("?jobId=one"), ["jobId"], ["include"]).get("include"), null)
  for (const query of ["?jobId=one&jobId=two", "?jobId=one&%6aobId=two", "?jobId=one&knownAt=2026-10-27", "?include=result", "?jobId=one&include=status&include=result"]) {
    assert.throws(() => exactReadQuery(create(query), ["jobId"], ["include"]), query)
  }
})

test("MCP source content reserves its bounded JSON-RPC envelope before surface custody", () => {
  const source = JSON.stringify({ text: "x".repeat(MAX_PILOT_READ_RESPONSE_BYTES - MCP_READ_ENVELOPE_RESERVE_BYTES - 11) })
  assert.equal(Buffer.byteLength(source), MAX_PILOT_READ_RESPONSE_BYTES - MCP_READ_ENVELOPE_RESERVE_BYTES)
  assert.doesNotThrow(() => requireReadTransferSize(source,"mcp"))
  assert.throws(() => requireReadTransferSize(`${source} `,"mcp"), { http:413 })
  assert.doesNotThrow(() => requireReadTransferSize("x".repeat(MAX_PILOT_READ_RESPONSE_BYTES),"export"))
  assert.throws(() => requireReadTransferSize("x".repeat(MAX_PILOT_READ_RESPONSE_BYTES + 1),"export"), { http:413 })
  assert.throws(() => requireReadTransferSize("é".repeat(MAX_PILOT_READ_RESPONSE_BYTES / 2),"mcp"), { http:413 }, "The limit counts UTF-8 bytes.")
})

test("protocol adapters distinguish malformed JSON from a valid unsupported request shape", () => {
  const parse = (text:string) => parsePilotRequestBytes(new TextEncoder().encode(text))
  assert.throws(()=>parse("{"),(error:unknown)=>error instanceof PilotRequestFormatError && error.code==="pilot-json" && error.reason==="syntax")
  for(const value of ["[]","null","1"]) assert.throws(()=>parse(value),(error:unknown)=>error instanceof PilotRequestFormatError && error.code==="pilot-json" && error.reason==="shape")
})

test("review, catalog and state enforce the caller's exact declared inspection purpose and complete scope", () => {
  const request = (query: string, purpose?: string) => new Request(`https://orphic.example/read${query}`, { headers: purpose ? { "x-read-purpose": purpose } : {} })
  assert.equal(requirePilotRead(request(`?actionDigest=${"a".repeat(64)}`, "review-action-status"), "review").size, 1)
  for (const purpose of [undefined, "compute-status", "review-action-status:export"]) assert.throws(() => requirePilotRead(request(`?actionDigest=${"a".repeat(64)}`, purpose), "review"), /exact/)
  assert.throws(() => requirePilotRead(request("?filter=weather", "instrumentation-catalog-inspection"), "instruments"), /exact resource/)
  assert.throws(() => requirePilotRead(request("?entityId=shipment&validAt=2026-10-27T00:00:00Z", "temporal-state-inspection"), "state"), /exact resource/)
})
