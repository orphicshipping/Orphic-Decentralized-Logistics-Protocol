import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { capabilityCatalog } from "../src/capabilities/catalog"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { RELEASE_IMAGE_NAMES, RELEASE_SERVICES } from "../src/pilot/release-image-map"
import { SCALE_SCHEMA_VERSION } from "../src/scaling/postgres"
import { hashCanonical, sha256 } from "../src/foundation/canonical"

// Deterministic source census. No image, field, rights or execution qualification
// follows from a declaration. A changed catalogue must regenerate this artifact.
const backend = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const root = path.resolve(backend, "../..")
const output = path.join(root, "docs/CURRENT-CAPABILITY-INVENTORY.json")
const args = process.argv.slice(2)
if (args.length !== 1 || !["--write", "--check"].includes(args[0])) throw new Error("Use --write or --check.")
const catalog = capabilityCatalog(scalingTransformationCatalog(backend))
const definitions = catalog.definitions.map(d => ({ id: d.id, version: d.version, bundle: d.bundle,
  inputSchema: d.inputSchema, outputSchema: d.outputSchema, definitionDigest: d.definitionDigest,
  submission: d.capabilitySubmission, qualification: d.qualification,
})).sort((a, b) => a.id.localeCompare(b.id, "en"))
const implementations = catalog.implementations.map(i => ({ id: i.id, version: i.version,
  capabilityId: i.capabilityId, runtime: i.runtime, entrypoint: i.entrypoint, sourceDigest: i.sourceDigest,
})).sort((a, b) => a.id.localeCompare(b.id, "en"))
const ownerFiles = ["src/capabilities/catalog.ts", "src/capabilities/profiles.ts", "src/capabilities/documented-profiles.ts",
  "src/scaling/catalog.ts", "src/scaling/economic-source.ts",
  "src/pilot/operations-compute.ts", "src/pilot/release-image-map.ts", "src/scaling/postgres.ts"]
const body = {
  contract: "orphic.source-capability-inventory.v1", scope: "SOURCE_DECLARATIONS_NOT_EXECUTION_OR_RELEASE_QUALIFICATION",
  authority: false, sourceOwners: ownerFiles.map(file => ({ path: `platform/industrial-data-platform/${file}`,
    sha256: sha256(fs.readFileSync(path.join(backend, file))) })),
  counts: { definitions: definitions.length, implementationBindings: implementations.length,
    semanticProfiles: definitions.filter(d => d.submission !== "REJECT_UNRESOLVED_PROFILE").length,
    unresolvedSemanticProfiles: definitions.filter(d => d.submission === "REJECT_UNRESOLVED_PROFILE").length,
    byRuntime: Object.fromEntries(["node", "python", "rust", "julia"].map(runtime => [runtime, implementations.filter(i => i.runtime === runtime).length])),
    byBundle: Object.fromEntries(catalog.bundles.map(bundle => [bundle.id, bundle.contracts.length])),
  },
  releaseRequirements: { schemaVersion: SCALE_SCHEMA_VERSION, imageRoles: [...RELEASE_IMAGE_NAMES],
    serviceBindings: RELEASE_SERVICES, qualification: "SEPARATE_EXECUTION_EVIDENCE_REQUIRED" },
  definitions, implementations,
  limits: ["Legacy method support is distinct from a qualified capability.job.v1 semantic adapter.",
    "Source digests retain their declared entrypoint/dependency scope; this inventory is not a full build SBOM.",
    "Admission, independent validation, commercial rights, field performance and physical action remain separate decisions."],
}
const text = `${JSON.stringify({ ...body, inventoryDigest: hashCanonical(body) }, null, 2)}\n`
if (args[0] === "--check") {
  if (!fs.existsSync(output) || fs.readFileSync(output, "utf8") !== text) throw new Error("Current capability inventory is stale; regenerate with --write and review the source change.")
} else fs.writeFileSync(output, text)
console.log(JSON.stringify({ mode: args[0], inventoryDigest: hashCanonical(body), ...body.counts }))
