import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import test from "node:test"

const script = fs.readFileSync(path.resolve("scripts/pilot-restore-rehearsal.sh"), "utf8")
test("the complete encrypted restore preserves ACLs and shares the exact catalog/privilege gate", () => {
  assert.doesNotMatch(script, /pg_restore[^\n]*--no-acl/, "Discarding ACLs cannot qualify least-privilege recovery.")
  assert.match(script, /verify-pilot-postgres-restore\.sh[^\n]*--emit-validation-sql/)
  const gate = script.indexOf('"${postgres_validation_sql}"')
  assert.ok(gate > 0 && gate < script.indexOf("object-restore import"), "The shared database gate must pass before any object import.")
  assert.match(script, /pg_restore[^\n]*--username pilot_admin[^\n]*--no-owner/)
  assert.match(script, /OWNER pilot_admin/)
  assert.doesNotMatch(script, /pg_dumpall|--globals-only|--roles-only|ALTER ROLE[^\n]+(?:SUPERUSER|BYPASSRLS)(?:\s|;)/)
  assert.match(script, /scripts\/bind-restore-release\.ts create/)
  const computeReadback = script.indexOf("object-restore verify-compute-results"), componentReceipt = script.indexOf('node --import tsx "${repo_root}/scripts/pilot-recovery-receipt.ts"')
  assert.ok(computeReadback > script.indexOf("object-restore import") && componentReceipt > computeReadback, "Actual compute-result decryption must precede component receipt construction.")
  assert.match(script, /'contractVersion', contract_version, 'payload', payload/)
  assert.match(script, /"\$\{compute_evidence\}" "\$\{compute_bindings\}" > "\$\{component_receipt\}"/)
  assert.match(fs.readFileSync(path.resolve("src/pilot/restore-release-custody.ts"), "utf8"), /databaseValidation: database/)
  const cleanup = script.lastIndexOf("\ncleanup\n"), sourceCheck = script.lastIndexOf("scripts/bind-restore-release.ts assert-source"), publication = script.lastIndexOf("printf '%s")
  assert.ok(cleanup > 0 && sourceCheck > cleanup && publication > sourceCheck, "Source and lock must still match after cleanup before a passing receipt can be printed.")
})

test("the restore runtime packages both authenticated target-read producers", () => {
  const dockerfile = fs.readFileSync(path.resolve("deploy/pilot/workers/Dockerfile.node"), "utf8")
  for (const helper of ["pilot-alert-evidence.ts", "pilot-compute-result-evidence.ts"]) {
    assert.ok(dockerfile.split("\n").some(line => line.includes(` /context/scripts/${helper} `) && line.includes("/app/scripts/")), `Missing recovery runtime script ${helper}`)
  }
})
