import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"

import { API_PATHS, handleRequest } from "../src/foundation/http"
import { LOCAL, preparePolyethylene } from "../src/foundation/qualification"
import { foundation, repoRoot } from "./support"

test("every API route fails closed without a session", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "huron-http-"))
  const fx = foundation(root)
  preparePolyethylene(fx)
  const deps = { foundation: () => fx }
  for (const route of API_PATHS) {
    const response = await handleRequest(new Request("http://desk.local/api/" + route), [route], deps)
    assert.equal(response.status, 401, route)
    const body = (await response.json()) as { error: string }
    assert.equal(body.error, "unauthenticated")
  }
  const unknown = await handleRequest(new Request("http://desk.local/api/secret"), ["secret"], deps)
  assert.equal(unknown.status, 401)
  const outsider = await handleRequest(
    new Request("http://desk.local/api/drilldown", {
      method: "POST",
      headers: { authorization: `Bearer ${LOCAL.tokens.cleo}`, "content-type": "application/json" },
      body: JSON.stringify({
        assertionId: [...fx.fold().assertions.values()].find((item) => item.object === "0.939")?.id,
      }),
    }),
    ["drilldown"],
    deps,
  )
  assert.equal(outsider.status, 403)
  const reader = await handleRequest(
    new Request("http://desk.local/api/desk", {
      headers: { authorization: `Bearer ${LOCAL.tokens.ben}` },
    }),
    ["desk"],
    deps,
  )
  assert.equal(reader.status, 403)
  const operator = await handleRequest(
    new Request("http://desk.local/api/assess", {
      method: "POST",
      headers: { authorization: `Bearer ${LOCAL.tokens.ada}`, "content-type": "application/json" },
      body: JSON.stringify({ freshness: "current" }),
    }),
    ["assess"],
    deps,
  )
  assert.equal(operator.status, 200)
  const assessment = (await operator.json()) as { decision: string; production: string }
  assert.equal(assessment.decision, "unresolved")
  assert.equal(assessment.production, "NO-GO")
  assert.equal(repoRoot.length > 0, true)
})
