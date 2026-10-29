import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import os from "node:os"
import path from "node:path"
import test from "node:test"

import { nativeSpatialTestRoot } from "./native-spatial-support"

const absentRoot = () => path.join(os.tmpdir(), `orphicsystems-absent-spatial-${randomUUID()}`)

test("an optional missing native case reports an explicit skip", () => {
  const skips: string[] = []
  const root = nativeSpatialTestRoot({ skip: (reason) => { skips.push(reason ?? "") } }, absentRoot(), {}, {})
  assert.equal(root, null)
  assert.equal(skips.length, 1)
  assert.match(skips[0], /SOFA\/PROJ spatial build is absent/)
})

test("required native execution fails when artifacts are absent instead of skipping", () => {
  for (const flag of ["true", "1"]) {
    assert.throws(
      () => nativeSpatialTestRoot({ skip: () => assert.fail("Required qualification must not skip") }, absentRoot(), {}, { ORPHIC_NATIVE_TEST: flag }),
      /requires actual native execution/,
    )
  }
})

test("the configured native root cannot silently fall back to another checkout", () => {
  const skips: string[] = []
  assert.equal(nativeSpatialTestRoot({ skip: (reason) => { skips.push(reason ?? "") } }, process.cwd(), {}, { ORPHIC_SPATIAL_TEST_ROOT: absentRoot() }), null)
  assert.equal(skips.length, 1)
  assert.throws(() => nativeSpatialTestRoot({ skip: () => undefined }, absentRoot(), {}, { ORPHIC_SPATIAL_TEST_ROOT: "relative/build" }), /must be absolute/)
})

test("an invalid native requirement flag fails instead of quietly weakening acceptance", () => {
  assert.throws(() => nativeSpatialTestRoot({ skip: () => undefined }, absentRoot(), {}, { ORPHIC_NATIVE_TEST: "TRUE" }), /must be true\/1 or false\/0/)
})
