import { FoundationError, hashCanonical } from "../foundation/canonical"
import { registerTransformation, type RegisteredTransformation, type TransformationSpec } from "../scaling/contracts"
import { capabilityProfile, nativeCapabilityCore } from "./profiles"

export const CAPABILITY_DEFINITION_VERSION = "capability.definition.v1" as const
export const CAPABILITY_JOB_CONTRACT = "capability.job.v1" as const
export const COVARIANCE_CAPABILITY = "uncertainty.covariance-propagate"

/** Logical ownership views over existing source, never separate deployment authorities. */
export const CAPABILITY_BUNDLES = [
  { id: "acquisition", adapters: ["src/pilot/acquisition-broker.ts", "python/stac_observation.py"], referenceFixtures: ["tests/acquisition-capture.test.ts", "tests/capability-native.test.ts"], runtimeBuild: ["python/requirements.txt", "package-lock.json"] },
  { id: "spatial-foundation", adapters: ["src/decision/native-bridge.ts", "src/pilot/catalog-request-profile.ts"], referenceFixtures: ["tests/spatial.test.ts", "tests/capability-native.test.ts"], runtimeBuild: ["rust/spatial-index/Cargo.lock", "package-lock.json"] },
  { id: "analysis", adapters: ["src/capabilities/submission.ts", "src/pilot/operations-compute.ts"], referenceFixtures: ["tests/covariance-scale.test.ts", "tests/capability-platform.test.ts"], runtimeBuild: ["package-lock.json"] },
  { id: "simulation-design", adapters: ["src/pilot/operations-compute.ts"], referenceFixtures: ["tests/governed-runtime-integration.test.ts", "tests/capability-native.test.ts"], runtimeBuild: ["julia/Project.toml", "julia/Manifest.toml", "package-lock.json"] },
  { id: "logistics", adapters: ["src/pilot/operations-compute.ts"], referenceFixtures: ["tests/vehicle-routing.test.ts"], runtimeBuild: ["package-lock.json"] },
  { id: "presentation", adapters: ["src/pilot/surface-read.ts", "src/components/workbench-shell.tsx"], referenceFixtures: ["tests/workbench-coverage.test.ts"], runtimeBuild: ["package-lock.json"] },
  { id: "shared-infrastructure", adapters: ["src/pilot/governed-write.ts", "src/scaling/worker.ts"], referenceFixtures: ["tests/scaling.test.ts"], runtimeBuild: ["package-lock.json", "deploy/pilot/compose.yml"] },
] as const
export type CapabilityBundleId = typeof CAPABILITY_BUNDLES[number]["id"]

const OWNERS: Readonly<Record<string, CapabilityBundleId>> = {
  "src/scientific/acquisition-extractors.ts": "acquisition", "src/pilot/acquisition-plans.ts": "acquisition",
  "src/scientific/acquisition-bridge.ts": "acquisition", "python/stac_observation.py": "acquisition",
  "src/scientific/frame-transform.ts": "spatial-foundation", "src/scientific/geodetic-coordinates.ts": "spatial-foundation",
  "src/scientific/crs-projection.ts": "spatial-foundation", "src/scientific/geofence-evidence.ts": "spatial-foundation",
  "src/scientific/geometry-instrumentation.ts": "spatial-foundation", "src/scientific/manifold-geometry.ts": "spatial-foundation",
  "src/scientific/twin-spatial-index.ts": "spatial-foundation", "rust/spatial-index/src/main.rs": "spatial-foundation",
  "src/scientific/dynamics-reference.ts": "simulation-design", "src/scientific/domain-instrumentation.ts": "simulation-design",
  "src/pilot/instrument-workflows.ts": "simulation-design", "src/scientific/ship-replay.ts": "simulation-design",
  "julia/corridor_delay.jl": "simulation-design", "src/logistics/truck-replay.ts": "simulation-design",
  "src/logistics/terminal-event-simulation.ts": "simulation-design",
  "src/scientific/facility-render.ts": "presentation", "src/scientific/decision-explanation.ts": "presentation",
  "src/scientific/instrument-exchange.ts": "shared-infrastructure", "src/pilot/instrument-replay.ts": "shared-infrastructure",
  "src/pilot/instrumentation-investigation.ts": "shared-infrastructure", "src/scientific/system-graph.ts": "shared-infrastructure",
  "src/scientific/evidence-table.ts": "shared-infrastructure", "src/scientific/physical-ai-custody.ts": "shared-infrastructure",
  "src/decision/settlement.ts": "shared-infrastructure", "src/decision/nonlinear-cost.ts": "logistics",
}

export function capabilityDefinition(input: TransformationSpec) {
  // Catalog callers hold source declarations while workers hold registered
  // declarations. Hash the registry's canonical form at both boundaries.
  const spec = registeredCapabilitySpec(input)
  const profile = capabilityProfile(spec.id)
  const core = nativeCapabilityCore(spec.id)
  const supported = profile !== null
  const definition = {
    contract: CAPABILITY_DEFINITION_VERSION,
    id: core?.id ?? spec.id, version: core?.version ?? spec.version,
    bundle: core?.bundle ?? OWNERS[spec.entrypoint] ?? (spec.entrypoint.startsWith("src/logistics/") ? "logistics" : "analysis"),
    inputSchema: core?.inputSchema ?? spec.inputSchema, outputSchema: core?.outputSchema ?? spec.outputSchema,
    executionPolicy: { boundedInputsRequired: true, runtimeBudgetRequired: true, networkAuthorization: "NONE", gpuAuthorization: "NONE" },
    sourceRights: "UNRESOLVED",
    semantics: profile?.semantics ?? {
      status: "UNRESOLVED",
      units: "UNRESOLVED: consult the versioned schema and qualify an adapter explicitly.",
      coordinates: "UNRESOLVED: no frame, datum, axis, dimensionality or transform inferred from identity.",
      time: "UNRESOLVED: no clock, scale, epoch, interval or dynamics inferred from identity.",
    },
    validity: { acceptsPartial: core?.acceptsPartial ?? spec.acceptsPartial, invalidWhen: [...(core?.invalidWhen ?? spec.invalidWhen)], preserves: [...(core?.preserves ?? spec.preserves)],
      limits: profile?.limits ?? ["Existing implementation checks apply; capability semantic qualification is unresolved and capability submission rejects."],
    },
    uncertainty: profile?.uncertainty ?? "UNRESOLVED: implementation-specific declarations are not independent uncertainty qualification.",
    qualification: { engineering: supported ? "BOUNDED_SCHEMA_ADAPTER" : "LEGACY_IMPLEMENTATION_ONLY", domain: "UNRESOLVED", field: "UNRESOLVED" },
    validators: { runtimeContract: "src/pilot/runtime-handlers.ts", independence: "NOT_ESTABLISHED", independentValidatorId: null, independentEvidenceDigest: null },
    capabilitySubmission: profile?.submission ?? "REJECT_UNRESOLVED_PROFILE",
    outputAdmission: "UNADMITTED", physicalActionAuthorized: false,
  } as const
  return { ...definition, definitionDigest: hashCanonical(definition) }
}

/** One real implementation per existing transformation. No alternate-runtime equivalence is claimed. */
export function capabilityImplementation(input: TransformationSpec | RegisteredTransformation) {
  const spec = registeredCapabilitySpec(input)
  const definition = capabilityDefinition(spec)
  const binding = {
    contract: "capability.implementation.v1", id: `${spec.id}:${spec.runtime}`, version: spec.version,
    capabilityId: definition.id, capabilityVersion: definition.version, capabilityDefinitionDigest: definition.definitionDigest,
    transformationId: spec.id, transformationVersion: spec.version,
    runtime: spec.runtime, specDigest: spec.specDigest, sourceDigest: spec.sourceDigest,
    imageDigest: spec.imageDigest, deployment: spec.deployment, entrypoint: spec.entrypoint,
    libraries: spec.libraries, resources: spec.resources, network: spec.network,
    availability: spec.productionReady ? "PINNED_IMAGE_DECLARATION_NOT_DEPLOYMENT_ATTESTATION" : "LOCAL_REHEARSAL_ONLY",
    qualification: "EXISTING_RUNTIME_CONTRACT_ONLY", independentValidation: "NOT_ESTABLISHED",
    acceleration: "NONE", gpuAuthorized: false,
    interchange: { encoding: "BOUNDED_JSON_V1", arrowIpc: "ARTIFACT_DESCRIPTOR_ONLY_NO_RUNTIME_DECODER", cDataInterface: "IN_PROCESS_ONLY_NOT_IMPLEMENTED",
      typedArrayLayout: "NOT_ACCEPTED_WITHOUT_DTYPE_ENDIAN_SHAPE_STRIDES_LENGTH_AND_ARTIFACT_DIGEST" },
  } as const
  return { ...binding, bindingDigest: hashCanonical(binding) }
}

export function registeredCapabilitySpec(input: TransformationSpec | RegisteredTransformation): RegisteredTransformation {
  const { specDigest, productionReady, ...definition } = input as RegisteredTransformation
  void specDigest; void productionReady
  return registerTransformation(definition)
}

export function capabilityCatalog(specs: readonly TransformationSpec[]) {
  const uniqueDefinitions = new Map<string, ReturnType<typeof capabilityDefinition>>()
  for (const spec of specs) {
    const definition = capabilityDefinition(spec), key = `${definition.id}@${definition.version}`
    const prior = uniqueDefinitions.get(key)
    if (prior && prior.definitionDigest !== definition.definitionDigest) throw new FoundationError("capability-definition-conflict", "A capability version cannot declare different core contracts.", 409)
    uniqueDefinitions.set(key, definition)
  }
  const definitions = [...uniqueDefinitions.values()]
  const implementations = specs.map(capabilityImplementation)
  return {
    contract: "capability.catalog.v1", authority: "DESCRIPTIVE_EXISTING_PLATFORM_VIEW", executionAuthorized: false,
    bundles: CAPABILITY_BUNDLES.map(bundle => ({ ...bundle, contract: "capability.bundle.v1", version: "1.0.0",
      contracts: definitions.filter(d => d.bundle === bundle.id).map(d => ({ id: d.id, version: d.version, definitionDigest: d.definitionDigest })),
      implementations: implementations.filter(i => definitions.some(d => d.id === i.capabilityId && d.bundle === bundle.id)).map(i => ({ id: i.id, version: i.version, bindingDigest: i.bindingDigest })),
      validators: { contractBoundary: "src/pilot/runtime-handlers.ts", independent: "NOT_ESTABLISHED" },
    })),
    definitions, implementations,
    executionSurface: "/api/pilot/compute", resultSurface: "/api/pilot/compute?jobId=...&include=result",
    limitations: ["Catalog presence and source tests do not establish source rights, deployed runtime availability, independent validation, domain qualification or admission.",
      "Four explicit profiles accept capability.job.v1: abstract covariance, STAC metadata retention, abstract 2D AABB and sampled 1D corridor. Other 95 semantic adapters remain unresolved; existing legacy submissions remain supported."],
  }
}
