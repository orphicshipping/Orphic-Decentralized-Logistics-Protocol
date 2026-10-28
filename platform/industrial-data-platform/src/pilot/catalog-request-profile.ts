import { canonical, FoundationError } from "../foundation/canonical"
import type { ComputeJob } from "../scaling/queue"

/** Public adapters for existing kernels: a fixed data envelope, never a plugin or command selector. */
export const CATALOG_INPUT_CONTRACTS = {
  "adapter.stac.pydantic": "1.0.0",
  "spatial.rtree": "spatial.rtree.v1",
  "projection.corridor-delay.julia": "projection.corridor-delay.julia.v1",
  "cost.volume-breakpoint": "cost.volume-breakpoint.v1",
  "registration.rigid-correlated": "registration.rigid-correlated.v1",
  "replay.recorded-multimodal": "replay.recorded-multimodal.v1",
} as const
export const CATALOG_INPUT_SCHEMA = "pilot.catalog-input.v1"
export type CatalogInputId = keyof typeof CATALOG_INPUT_CONTRACTS
export type ComputeRequestProfile = {
  contract: "pilot.compute-request-profile.v1"
  kind: "OPERATIONAL" | "CATALOG_INPUT" | "COVARIANCE" | "AFFINE" | "GRAPH" | "SETTLEMENT"
  payloadContract: string | null
  requiresRequestEvidence: boolean
}

export function isCatalogInputContract(id: string): id is CatalogInputId {
  return Object.hasOwn(CATALOG_INPUT_CONTRACTS, id)
}

export function computeRequestProfile(id: string, inputSchema: string): ComputeRequestProfile {
  const kind = isCatalogInputContract(id) ? "CATALOG_INPUT"
    : id === "uncertainty.covariance-propagate" || id === "uncertainty.covariance-propagate.julia" ? "COVARIANCE"
    : id === "reconciliation.affine-exact" ? "AFFINE"
    : id === "graph.retrieve-bounded" || id === "graph.kernel-eligibility" ? "GRAPH"
    : id === "decision.settlement-capture" ? "SETTLEMENT" : "OPERATIONAL"
  return {
    contract: "pilot.compute-request-profile.v1",
    kind,
    payloadContract: kind === "CATALOG_INPUT" ? CATALOG_INPUT_SCHEMA : kind === "GRAPH" || kind === "SETTLEMENT" ? null : inputSchema,
    requiresRequestEvidence: kind === "OPERATIONAL" || kind === "CATALOG_INPUT",
  }
}

export function prepareCatalogInput(id: CatalogInputId, value: unknown, tenantId: string): Record<string, unknown> {
  const payload = object(value, "catalog input envelope")
  if (Object.keys(payload).some(key => !["contract", "tenantId", "inputObservationIds", "input"].includes(key))
    || payload.contract !== CATALOG_INPUT_SCHEMA || (payload.tenantId !== undefined && payload.tenantId !== tenantId)) {
    fail("tenant", "Catalog input requires the fixed envelope and authenticated tenant.", 403)
  }
  const input = object(payload.input, "catalog kernel input")
  const declared = sourceIds(payload.inputObservationIds, "inputObservationIds")
  const actual = catalogInputLineage(id, input, declared)
  if (canonical([...declared].sort()) !== canonical(actual)) {
    fail("lineage", "Catalog inputObservationIds must exactly match the complete kernel source union.")
  }
  return structuredClone({ ...payload, tenantId })
}

/** A kernel sees only its declared input; the leased wrapper binds tenant and complete source custody. */
export function projectCatalogKernelJob(job: ComputeJob): ComputeJob {
  if (!isCatalogInputContract(job.contractId) || !job.payload || typeof job.payload !== "object" || Array.isArray(job.payload)
    || (job.payload as Record<string, unknown>).contract !== CATALOG_INPUT_SCHEMA) return job
  const payload = prepareCatalogInput(job.contractId, job.payload, job.tenantId)
  if (job.contractVersion !== CATALOG_INPUT_CONTRACTS[job.contractId]
    || canonical([...job.inputObservationIds].sort()) !== canonical([...sourceIds(payload.inputObservationIds, "inputObservationIds")].sort())) {
    fail("lineage", "Catalog kernel input differs from its leased source identities.", 409)
  }
  return { ...job, payload: structuredClone(object(payload.input, "catalog kernel input")) }
}

export function catalogInputLineage(id: CatalogInputId, input: Record<string, unknown>, declared?: string[]): string[] {
  let values: unknown[] = []
  if (id === "adapter.stac.pydantic") {
    // STAC declares a document digest rather than observation IDs. Its one
    // retained document claim is additionally matched to feature/URL/digest.
    if (!declared || declared.length !== 1) fail("lineage", "STAC needs exactly one retained source document claim.")
    return declared
  }
  if (id === "spatial.rtree") {
    values = rows(input.items, "items").flatMap(row => sourceIds(row.sourceIds, "item.sourceIds"))
  } else if (id === "projection.corridor-delay.julia") {
    const sources = sourceIds(input.sourceIds, "sourceIds")
    const represented = rows(input.observations, "observations").map(row => sourceId(row.sourceId, "observation.sourceId"))
    if (canonical([...new Set(represented)].sort()) !== canonical([...sources].sort())) {
      fail("lineage", "Every Julia corridor source must have represented observation support.")
    }
    values = sources
  } else if (id === "cost.volume-breakpoint") {
    values = rows(input.tiers, "tiers").map(row => {
      if (row.coverage !== "complete" && row.coverage !== "partial") fail("shape", "Cost tier coverage must be explicitly complete or partial.")
      return row.sourceObservationId
    })
  } else if (id === "registration.rigid-correlated") {
    values = [...rows(input.fit, "fit"), ...rows(input.heldOut, "heldOut"), object(input.noise, "noise")].map(row => row.sourceObservationId)
  } else {
    values = [...rows(input.clocks, "clocks"), ...rows(input.calibrations, "calibrations"), ...rows(input.poses, "poses")].map(row => row.sourceObservationId)
    values.push(...rows(input.observations, "observations").flatMap(row => {
      const association = object(row.association, "observation.association")
      return association.sourceObservationId === null ? [row.sourceObservationId] : [row.sourceObservationId, association.sourceObservationId]
    }))
  }
  const sources = [...new Set(values.map(value => sourceId(value, "kernel source identity")))].sort()
  if (sources.length < 1 || sources.length > 1_000) fail("lineage", "Catalog kernels require a bounded nonempty source union.")
  return sources
}

function object(value: unknown, name: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    fail("shape", `${name} must be a plain JSON object.`)
  }
  return value as Record<string, unknown>
}
function rows(value: unknown, name: string): Record<string, unknown>[] {
  if (!Array.isArray(value) || value.length > 4_096) fail("shape", `${name} must be a bounded collection.`)
  return value.map(item => object(item, name))
}
function sourceId(value: unknown, name: string): string {
  if (typeof value !== "string" || !/^[a-z0-9][a-z0-9_.:-]{0,255}$/i.test(value)) fail("lineage", `${name} must be a bounded observation identity.`)
  return value
}
function sourceIds(value: unknown, name: string): string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > 1_000) fail("lineage", `${name} must be a bounded nonempty source set.`)
  const sources = value.map(item => sourceId(item, name))
  if (new Set(sources).size !== sources.length) fail("lineage", `${name} cannot repeat source identities.`)
  return sources
}
function fail(code: string, message: string, status = 400): never {
  throw new FoundationError(`compute-catalog-${code}`, message, status)
}
