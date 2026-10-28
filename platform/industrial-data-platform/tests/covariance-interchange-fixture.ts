import { hashCanonical } from "../src/foundation/canonical"
import { capabilityCatalog, COVARIANCE_CAPABILITY } from "../src/capabilities/catalog"
import { configuredCapabilityRuntimeCatalog, resolveConfiguredCapabilityImplementation } from "../src/capabilities/runtime-catalog"
import { prepareCapabilitySubmission } from "../src/capabilities/submission"
import { createRetainedObservationEnvelope, verifyRetainedSourceEvidence } from "../src/pilot/governed-compute"
import { ReferenceComputeQueue } from "../src/scaling/queue"
import { TransformationRegistry } from "../src/scaling/contracts"
import type { CovariancePropagationRequest } from "../src/scientific/covariance-propagation"
import { repoRoot } from "./support"

export const NODE_IMPL = "uncertainty.covariance-propagate:node"
export const JULIA_IMPL = "uncertainty.covariance-propagate.julia:julia"
export function covarianceInterchangeFixture(mutate?: (request: CovariancePropagationRequest & { tenantId: string }) => void) {
  const tenantId = "tenant-covariance-interchange"
  const payload: CovariancePropagationRequest & { tenantId: string } = {
    contract: "governed-covariance-propagation.request.v1", tenantId, operationId: "shared-pushforward", operationVersion: "shared-pushforward.v1",
    input: { contract: "governed-covariance-artifact.v1", id: "shared-input", quantityIds: ["x", "y"], units: ["m", "s"], frame: "abstract-input", basis: "xy",
      referenceValues: [1, 2], matrix: [[.25, .125], [.125, .5]], sourceObservationIds: ["source-a", "source-b"],
      coverage: { isPartial: true, absentQuantityIds: ["unobserved-z"], treatment: "excluded-no-contribution", note: "Unobserved covariance contributions remain unknown." },
      assumptions: ["Source conflicts remain unresolved; this is abstract numerical propagation only."] },
    jacobian: [[1.5, -.5], [.25, 2]], output: { id: "shared-output", quantityIds: ["u", "v"], units: ["declared-u", "declared-v"], frame: "abstract-output", basis: "uv", referenceValues: [0, 0] },
    linearizationPoint: [1, 2], modelNodeId: "supplied-jacobian", modelContentDigest: `sha256:${"b".repeat(64)}`,
  }
  mutate?.(payload)
  const pin = `sha256:${"a".repeat(64)}` // Synthetic host-test image declaration, never deployment attestation.
  const env = { PILOT_NODE_IMAGE_DIGEST: pin, PILOT_JULIA_IMAGE_DIGEST: pin }
  const specs = configuredCapabilityRuntimeCatalog(repoRoot, env), catalog = capabilityCatalog(specs)
  const definition = catalog.definitions.find(d => d.id === COVARIANCE_CAPABILITY)!
  const implementations = catalog.implementations.filter(i => i.capabilityId === definition.id)
  const request = createRetainedObservationEnvelope(tenantId, { id: "shared-request", contract: "pilot.capability-request.v1", tenantId, request: payload })
  const sources = ["source-a", "source-b"].map(id => createRetainedObservationEnvelope(tenantId, { id, tenantId, presence: "partial", value: null, conflictsWith: [id === "source-a" ? "source-b" : "source-a"] }))
  const objects = new Map([request, ...sources].map(o => [o.objectKey, o]))
  const reference = ({ observationId, observationDigest, objectKey }: typeof request) => ({ observationId, observationDigest, objectKey })
  const metadata = { purpose: "abstract-numerical-equivalence-only" }
  async function prepare(implementationId: string) {
    const implementation = implementations.find(i => i.id === implementationId)!
    const raw = {
      contract: "capability.job.v1", tenantId,
      capability: { id: definition.id, version: definition.version, definitionDigest: definition.definitionDigest },
      implementation: { id: implementation.id, version: implementation.version, bindingDigest: implementation.bindingDigest, runtime: implementation.runtime, specDigest: implementation.specDigest },
      requestEvidence: reference(request), sourceEvidence: sources.map(reference),
      semantics: { scope: "ABSTRACT_LINEAR_ALGEBRA", inputUnits: [...payload.input.units], outputUnits: [...payload.output.units], inputFrame: payload.input.frame, inputBasis: payload.input.basis,
        outputFrame: payload.output.frame, outputBasis: payload.output.basis, time: "NOT_APPLICABLE_STATIC_JACOBIAN" },
      budget: { cpuMillis: 8_000, memoryMiB: 512, gpuCount: 0, timeoutMs: 60_000 }, deadline: new Date(Date.now() + 300_000).toISOString(),
      idempotencyKey: `interchange-${implementation.runtime}`, metadata, metadataDigest: hashCanonical(metadata),
    }
    const submission = await prepareCapabilitySubmission({ tenantId, raw,
      resolveImplementation: (id, version, implId, implVersion) => resolveConfiguredCapabilityImplementation(repoRoot, id, version, env, { id: implId, version: implVersion }),
      load: async key => objects.get(key) })
    await verifyRetainedSourceEvidence(submission, tenantId, async key => objects.get(key))
    const registry = new TransformationRegistry()
    const sourceSpec = specs.find(s => s.id === implementation.transformationId)!
    const spec = registry.register(sourceSpec).spec
    const queue = new ReferenceComputeQueue({ registry }); queue.setQuota({ tenantId, maxQueued: 10, maxActive: 1, maxPayloadBytes: 64 * 1024 })
    return { raw, submission, spec, job: queue.enqueue({ tenantId, ...submission }).job, queue }
  }
  return { payload, tenantId, env, specs, catalog, definition, implementations, request, sources, objects, prepare }
}
