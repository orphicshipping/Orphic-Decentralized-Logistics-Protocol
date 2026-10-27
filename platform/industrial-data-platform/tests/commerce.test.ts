import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"

import { isFoundationError } from "../src/foundation/canonical"
import { handleRequest } from "../src/foundation/http"
import { LOCAL, preparePolyethylene } from "../src/foundation/qualification"
import { harborWindowCase } from "../src/commerce/case"
import { validateCommerce, type CommerceRecord } from "../src/commerce/validate"
import { foundation, repoRoot } from "./support"

test("the receiving-window illustration keeps unknowns and unchosen outcomes", () => {
  const rows = harborWindowCase("ws-huron-south")
  assert.equal(rows.length, 12)
  const invoice = rows.find((row) => row.id === "invoice-resin")
  assert.equal(invoice?.body.realizedMargin, 3000)
  assert.equal(invoice?.body.observed, false)
  const held = rows.find((row) => row.id === "latent-held-out")
  assert.equal(held?.body.heldOut, true)
  assert.equal(held?.body.beatsBaseline, true)
  for (const row of rows) validateCommerce(row)
  const inferred = rows.find((row) => row.id === "demand-mill-resin")
  assert.equal(inferred?.body.standing, "inferred")
  const air = rows.find((row) => row.id === "recovery-wait")
  const alternatives = air?.body.alternatives as { id: string; chosen: boolean; outcome: unknown }[]
  assert.equal(alternatives.find((item) => item.id === "partial-air")?.outcome, null)
  assert.equal(air?.body.causalClaim, false)
  const broken = structuredClone(rows[0]) as CommerceRecord
  broken.body = { ...broken.body, usedAsConfirmed: true }
  assert.throws(() => validateCommerce(broken), (error: unknown) => isFoundationError(error) && error.code === "commerce")
})

test("commerce records stay unadmitted on the ledger", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "commerce-"))
  const fx = foundation(root)
  preparePolyethylene(fx, repoRoot)
  for (const row of harborWindowCase(LOCAL.workspace)) {
    fx.retainCommerce(LOCAL.tokens.ncp, row)
  }
  assert.equal(fx.fold().commerceRecords.size, 12)
  assert.equal([...fx.fold().commerceRecords.values()].every((row) => row.admission === "UNADMITTED"), true)
  const report = await handleRequest(
    new Request("http://desk.local/api/commerce", { headers: { authorization: `Bearer ${LOCAL.tokens.ada}` } }),
    ["commerce"],
    { foundation: () => fx },
  )
  const body = (await report.json()) as { postgresql: boolean; records: number; measures: { value: null }[] }
  assert.equal(report.status, 200)
  assert.equal(body.postgresql, false)
  assert.equal(body.records, 12)
  assert.equal(body.measures.every((item) => item.value === null), true)
  assert.throws(
    () => fx.retainCommerce(LOCAL.tokens.cleo, harborWindowCase(LOCAL.workspace)[0]!),
    (error: unknown) => isFoundationError(error) && error.code === "workspace-isolation",
  )
})
