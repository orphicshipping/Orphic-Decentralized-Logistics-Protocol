import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"

import { BlobProtocol } from "../src/foundation/blob-protocol"
import { Journal } from "../src/foundation/journal"
import { isFoundationError } from "../src/foundation/canonical"
import { readFinalsLine } from "../src/platform/eop"
import { historicalGagp, parseGagpHeader, refuseInverseByNegation, resolveRawBroadcastWeek } from "../src/platform/ggto"
import { decideIdentity, reviseIdentity } from "../src/platform/identity"
import { basicC2t06a, readSpatialBuild } from "../src/platform/spatial-build"
import { repoRoot } from "./support"

test("the journal blob protocol detects orphans, missing bytes and repeated publication", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "blob-"))
  const protocol = new BlobProtocol(new Journal(root), "2026-10-25T23:00:00Z")
  const staged = protocol.stage(Buffer.from("retained-bytes"))
  assert.deepEqual(protocol.orphans(), [staged.hash])
  assert.throws(() => protocol.acknowledge("missing"), (error: unknown) => isFoundationError(error) && error.code === "blob-missing")
  const first = protocol.commit(staged.hash, "key-1")
  const replay = protocol.commit(staged.hash, "key-1")
  assert.equal(replay.duplicate, true)
  assert.equal(replay.reference.hash, first.reference.hash)
  assert.deepEqual(protocol.orphans(), [])
  const published = protocol.publish("key-1")
  assert.equal(protocol.publish("key-1").duplicate, true)
  assert.equal(published.reference.outbox, "published")
  fs.rmSync(path.join(root, "blobs", staged.hash))
  assert.deepEqual(protocol.missingReferences(), [staged.hash])
})

test("a corrected celestial profile and a name merge do not rewrite history", () => {
  assert.throws(
    () => basicC2t06a(repoRoot, {
      profile: "corrected",
      frame: "ITRF",
      ttJd1: 2451545,
      ttJd2: 0,
      ut1Jd1: 2451545,
      ut1Jd2: 0,
      xpArcsec: 0.1,
      ypArcsec: 0.2,
      dxMas: 0.1,
      dyMas: 0.2,
    }),
    (error: unknown) => isFoundationError(error) && error.code === "eop",
  )
  assert.throws(
    () => basicC2t06a(repoRoot, {
      profile: "basic",
      frame: "TEME",
      ttJd1: 2451545,
      ttJd2: 0,
      ut1Jd1: 2451545,
      ut1Jd2: 0,
      xpArcsec: 0,
      ypArcsec: 0,
      dxMas: null,
      dyMas: null,
    }),
    (error: unknown) => isFoundationError(error) && error.code === "orbital-product",
  )
  if (readSpatialBuild(repoRoot) && fs.existsSync(path.join(repoRoot, "artifacts/spatial-build/bin/sofa-c2t"))) {
    const matrix = basicC2t06a(repoRoot, {
      profile: "basic",
      frame: "ITRF",
      ttJd1: 2451545,
      ttJd2: 0,
      ut1Jd1: 2451545,
      ut1Jd2: 0,
      xpArcsec: 0.15,
      ypArcsec: 0.3,
      dxMas: null,
      dyMas: null,
    })
    assert.equal(matrix.qualified, false)
    assert.equal(matrix.teme, false)
    assert.equal(matrix.matrix.length, 3)
  }
  const issued = decideIdentity({
    basis: "issuer-assigned-key",
    workspaceId: "ws-source-qualification",
    sourceId: "fmcsa-company-census",
    left: { id: "a", observationId: "obs-a", contentDigest: `sha256:${"a".repeat(64)}`, recordKey: "usdot:80806", label: "ACME" },
    right: { id: "b", observationId: "obs-b", contentDigest: `sha256:${"b".repeat(64)}`, recordKey: "usdot:80806", label: "OTHER" },
  })
  const split = reviseIdentity(issued, "split")
  assert.equal(split.rewritten, false)
  assert.equal(split.priorResolutionId, issued.id)
  assert.notEqual(split.canonicalId, issued.canonicalId)
  assert.equal(reviseIdentity(issued, "merge-request").decision, "REFUSED")
})

test("Galileo parsing keeps D exponents and refuses an inverse by negation", () => {
  const header = "GAGP  4.8312358558D-09-2.664535259D-15      0 2307          TIME SYSTEM CORR"
  const parsed = parseGagpHeader(header, 0)
  assert.equal(parsed.a0Text, "4.8312358558D-09")
  assert.ok(Math.abs(parsed.a0Seconds - 4.8312358558e-9) < 1e-18)
  assert.throws(() => historicalGagp({ mode: "historical-fixture", header: "BAD  ", dtSeconds: 0 }), (error: unknown) => isFoundationError(error) && error.code === "ggto")
  assert.throws(() => refuseInverseByNegation(), (error: unknown) => isFoundationError(error) && error.code === "ggto")
  assert.throws(() => resolveRawBroadcastWeek(12, null), (error: unknown) => isFoundationError(error) && error.code === "ggto")
  const chars = Array.from({ length: 100 }, () => " ")
  const put = (start: number, value: string) => { for (let i = 0; i < value.length; i += 1) chars[start - 1 + i] = value[i] ?? " " }
  put(1, "26"); put(3, "10"); put(5, "22"); put(8, "61075.00"); put(17, "I"); put(19, "0.100000"); put(58, "I"); put(59, "-0.0400000")
  const row = readFinalsLine(chars.join(""))
  assert.equal(row?.ut1MinusUtc.value, -0.04)
  assert.equal(row?.bulletinB.ut1MinusUtc.value, null)
})
