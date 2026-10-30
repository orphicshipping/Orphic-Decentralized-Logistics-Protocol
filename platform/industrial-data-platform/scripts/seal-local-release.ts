import path from "node:path"
import { generateLocalReleaseKey, readLocalReleaseJson, sealLocalRelease, verifyLocalRelease, type LocalReleaseInputs, type LocalReleaseEnvelope } from "../src/pilot/local-release-attestation"
import assert from "node:assert/strict"
import { deriveLocalEngineeringProfile, localCatalogQualifierRoot, type LocalEngineeringProfileV2 } from "../src/pilot/local-release-catalog"
import { captureCleanReleaseSource, assertReleaseSourceUnchanged } from "../src/pilot/release-source"
import { publishReleaseEvidence } from "../src/pilot/release-artifacts"

const [command, ...args] = process.argv.slice(2)
if (command === "profile" && args.length === 3) {
  const application = captureCleanReleaseSource(path.resolve(args[0])), attester = captureCleanReleaseSource(localCatalogQualifierRoot)
  assert.equal(application.commonDirectory, attester.commonDirectory)
  const { profile } = deriveLocalEngineeringProfile(application.root, args[1] as LocalEngineeringProfileV2["recoveryScope"])
  const output = publishReleaseEvidence({ root: attester.root, release: application.commit, kind: "engineering-requirements", output: path.resolve(args[2]), evidence: profile,
    validateSource: () => { assertReleaseSourceUnchanged(application); assertReleaseSourceUnchanged(attester) } })
  console.log(JSON.stringify({ output, contract: profile.contract, catalogBindings: profile.catalog.length, catalogDefinitions: profile.catalogDefinitions, recoveryScope: profile.recoveryScope }))
} else if (command === "keygen" && args.length === 2) {
  console.log(JSON.stringify(generateLocalReleaseKey(path.resolve(args[1]), path.resolve(args[0]))))
} else if ((command === "seal" || command === "verify") && args.length === 8) {
  const [evidenceRoot, applicationRoot, attesterRoot, producerRoot, document, key, fingerprint, output] = args
  const roots = { evidenceRoot: path.resolve(evidenceRoot), applicationRoot: path.resolve(applicationRoot), attesterRoot: path.resolve(attesterRoot), producerRoot: path.resolve(producerRoot) }
  if (command === "seal") {
    const file = sealLocalRelease(roots, readLocalReleaseJson(document) as LocalReleaseInputs, key, fingerprint, output)
    const envelope = readLocalReleaseJson(file) as LocalReleaseEnvelope
    console.log(JSON.stringify({ output: file, status: envelope.manifest.status, authority: "local-engineering-only", productionAuthorized: false, admission: "UNADMITTED", physicalActionAuthorized: false }))
  } else {
    if (output !== "-") throw new Error("Verification's final argument must be '-' (no output file).")
    const manifest = verifyLocalRelease(roots, document, key, fingerprint)
    console.log(JSON.stringify({ result: "verified", status: manifest.status, release: manifest.release, recoveryScope: manifest.profile.recoveryScope, authority: manifest.authority, productionAuthorized: false, admission: "UNADMITTED", physicalActionAuthorized: false }))
  }
} else {
  throw new Error("Usage: seal-local-release.ts profile <application-root> <actual-locked-workers|synthetic-seed> <fresh-profile.json> | keygen <repository-root> <fresh-ignored-key-directory> | seal|verify <evidence-root> <application-root> <attester-root> <producer-root> <inputs.json|envelope.json> <private.pem|trusted-public.pem> <expected-public-key-sha256> <fresh-output|->")
}
