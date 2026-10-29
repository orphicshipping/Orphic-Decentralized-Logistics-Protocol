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
import { basicC2t06a } from "../src/platform/spatial-build"
import { nativeSpatialTestRoot } from "./native-spatial-support"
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

test("native basic C2t06a matches the pinned SOFA reference separately from profile refusal", (context) => {
  const nativeRoot = nativeSpatialTestRoot(context, repoRoot, { c2t: true })
  if (!nativeRoot) return
  // SOFA 20231011 t_sofa_c.c:t_c2t06a; polar motion is radians in that reference.
  const radiansToArcseconds = (180 * 3600) / Math.PI
  const matrix = basicC2t06a(nativeRoot, {
    profile: "basic",
    frame: "GCRS",
    ttJd1: 2400000.5,
    ttJd2: 53736,
    ut1Jd1: 2400000.5,
    ut1Jd2: 53736,
    xpArcsec: 2.55060238e-7 * radiansToArcseconds,
    ypArcsec: 1.860359247e-6 * radiansToArcseconds,
    dxMas: null,
    dyMas: null,
  })
  assert.equal(matrix.qualified, false)
  assert.equal(matrix.teme, false)
  assert.equal(matrix.matrix.length, 3)
  const reference = [
    -0.1810332128305897282, 0.9834769806938592296, 0.6555550962998436505e-4,
    -0.9834768134136214897, -0.1810332203649130832, 0.574980084490559411e-3,
    0.5773474024748545878e-3, 0.3961816829632690581e-4, 0.9999998325501747785,
  ]
  matrix.matrix.flat().forEach((value, index) => assert.ok(Math.abs(value - reference[index]) <= 1e-12))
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
