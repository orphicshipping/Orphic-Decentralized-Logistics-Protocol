import { FoundationError } from "../foundation/canonical"
import type { Observation } from "./observation"
import type { SpatialIndexItem, SpatialView } from "./spatial-index"

export type StacAdapterResult = {
  adapter: {
    id: "adapter.stac.pydantic"
    version: string
    library: "pydantic"
    libraryVersion: string
    preserves: string[]
    invalidWhen: string[]
  }
  observation: Observation
  spatialIndexItem: SpatialIndexItem | null
}

export type RustSpatialView = SpatialView & {
  kernel: {
    name: "rstar"
    version: string
  }
}

export type JuliaCorridorDelayProjection = {
  contract: "projection.corridor-delay.julia"
  contractVersion: "projection.corridor-delay.julia.v1"
  id: string
  corridor: string
  frame: string
  authoritative: false
  admission: "UNADMITTED"
  sourceIds: string[]
  missingSourceIds: string[]
  results: Array<{
    position: number
    status: "projected" | "missing"
    reason: string | null
    meanUtilization: number | null
    delayMeanHours: number | null
    delayP10Hours: number | null
    delayP90Hours: number | null
  }>
  coverage: {
    status: "complete" | "partial"
    observedTargets: number[]
    missingTargets: number[]
    note: string
  }
  model: {
    language: "Julia"
    languageVersion: string
    library: "Interpolations"
    libraryVersion: string
    method: "gridded-linear+threshold-monte-carlo.v1"
    randomSeed: number
    ensembleSize: number
  }
  summaryObservation: Observation
}

export function acceptStacAdapterResult(value: unknown): StacAdapterResult {
  const result = record(value, "The STAC adapter result is not an object.")
  const adapter = record(result.adapter, "The STAC adapter did not identify itself.")
  const observation = record(result.observation, "The STAC adapter did not return an observation.")
  if (
    adapter.id !== "adapter.stac.pydantic"
    || adapter.library !== "pydantic"
    || typeof adapter.version !== "string"
    || typeof adapter.libraryVersion !== "string"
    || observation.contract !== "decision.observation"
    || observation.contractVersion !== "decision.observation.v2"
    || observation.kind !== "observation"
    || typeof observation.id !== "string"
    || typeof observation.digest !== "string"
    || !/^[a-f0-9]{64}$/i.test(observation.digest)
  ) {
    throw new FoundationError("native-contract", "The STAC adapter result does not match the observation v2 boundary.")
  }
  const producer = record(observation.producer, "The STAC observation did not retain producer metadata.")
  const coverage = record(observation.coverage, "The STAC observation did not retain coverage metadata.")
  if (
    producer.tool !== adapter.id
    || producer.version !== adapter.version
    || producer.library !== adapter.library
    || !Array.isArray(coverage.observed)
    || !Array.isArray(coverage.missing)
  ) {
    throw new FoundationError("native-contract", "The STAC observation producer or coverage metadata is inconsistent.")
  }

  if (result.spatialIndexItem != null) {
    const item = record(result.spatialIndexItem, "The STAC spatial index item is not an object.")
    const sourceIds = stringArray(item.sourceIds, "The STAC spatial item needs observation lineage.")
    if (!sourceIds.includes(observation.id as string) || item.frame !== observation.frame) {
      throw new FoundationError("native-contract", "The STAC spatial item must cite its observation in the same frame.")
    }
    validateBounds(item.bounds)
  }
  return clone(result) as StacAdapterResult
}

export function acceptRustSpatialView(value: unknown): RustSpatialView {
  const view = record(value, "The Rust spatial result is not an object.")
  const kernel = record(view.kernel, "The Rust spatial result did not identify its kernel.")
  if (
    view.contract !== "spatial.rtree"
    || view.contractVersion !== "spatial.rtree.v1"
    || view.authoritative !== false
    || kernel.name !== "rstar"
    || typeof kernel.version !== "string"
    || typeof view.frame !== "string"
    || !Array.isArray(view.items)
  ) {
    throw new FoundationError("native-contract", "The Rust result does not match the spatial.rtree.v1 boundary.")
  }
  const sourceIds = stringArray(view.sourceIds, "The Rust spatial result needs source lineage.")
  validateBounds(view.query)
  for (const rawItem of view.items) {
    const item = record(rawItem, "A Rust spatial result item is not an object.")
    const itemSources = stringArray(item.sourceIds, "A Rust spatial result item needs source lineage.")
    if (item.frame !== view.frame || itemSources.some((id) => !sourceIds.includes(id))) {
      throw new FoundationError("native-contract", "A Rust spatial result item crossed a frame or lost lineage.")
    }
    validateBounds(item.bounds)
  }
  return clone(view) as RustSpatialView
}

export function acceptJuliaCorridorDelay(value: unknown): JuliaCorridorDelayProjection {
  const projection = record(value, "The Julia corridor projection is not an object.")
  const model = record(projection.model, "The Julia corridor projection did not identify its model.")
  if (
    projection.contract !== "projection.corridor-delay.julia"
    || projection.contractVersion !== "projection.corridor-delay.julia.v1"
    || projection.authoritative !== false
    || projection.admission !== "UNADMITTED"
    || typeof projection.id !== "string"
    || typeof projection.corridor !== "string"
    || typeof projection.frame !== "string"
    || !projection.frame.startsWith("LINEAR-REFERENCE:")
    || model.language !== "Julia"
    || model.library !== "Interpolations"
    || model.method !== "gridded-linear+threshold-monte-carlo.v1"
    || typeof model.languageVersion !== "string"
    || typeof model.libraryVersion !== "string"
    || !Number.isInteger(model.randomSeed)
    || !Number.isInteger(model.ensembleSize)
    || (model.ensembleSize as number) < 10
  ) {
    throw new FoundationError("native-contract", "The Julia result does not match the corridor-delay v1 boundary.")
  }

  const sourceIds = stringArray(projection.sourceIds, "The Julia projection needs source lineage.")
  const missingSourceIds = optionalStringArray(projection.missingSourceIds, "The Julia projection has invalid missing-source lineage.")
  if (missingSourceIds.some((id) => !sourceIds.includes(id)) || !Array.isArray(projection.results) || projection.results.length === 0) {
    throw new FoundationError("native-contract", "The Julia projection crossed its declared source lineage.")
  }
  for (const rawResult of projection.results) {
    const result = record(rawResult, "A Julia corridor result is not an object.")
    if (typeof result.position !== "number" || !Number.isFinite(result.position)) {
      throw new FoundationError("native-contract", "Julia corridor positions must be finite.")
    }
    if (result.status === "missing") {
      if (typeof result.reason !== "string" || result.meanUtilization != null || result.delayMeanHours != null || result.delayP10Hours != null || result.delayP90Hours != null) {
        throw new FoundationError("native-contract", "A missing Julia result cannot manufacture a numeric value.")
      }
      continue
    }
    const estimates = [result.meanUtilization, result.delayMeanHours, result.delayP10Hours, result.delayP90Hours]
    if (
      result.status !== "projected"
      || result.reason != null
      || !estimates.every((estimate) => typeof estimate === "number" && Number.isFinite(estimate))
      || (result.delayP10Hours as number) > (result.delayP90Hours as number)
    ) {
      throw new FoundationError("native-contract", "A projected Julia result needs finite ordered uncertainty estimates.")
    }
  }

  const summary = record(projection.summaryObservation, "The Julia projection needs a summary observation.")
  const producer = record(summary.producer, "The Julia summary did not retain producer metadata.")
  const summarySources = stringArray(summary.sourceIds, "The Julia summary needs source lineage.")
  if (
    summary.contract !== "decision.observation"
    || summary.contractVersion !== "decision.observation.v2"
    || summary.kind !== "estimate"
    || summary.frame !== projection.frame
    || producer.tool !== projection.contract
    || producer.version !== projection.contractVersion
    || producer.library !== model.library
    || sourceIds.some((id) => !summarySources.includes(id))
  ) {
    throw new FoundationError("native-contract", "The Julia summary observation lost its contract, frame, producer, or lineage.")
  }
  return clone(projection) as JuliaCorridorDelayProjection
}

function record(value: unknown, message: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new FoundationError("native-contract", message)
  }
  return value as Record<string, unknown>
}

function stringArray(value: unknown, message: string): string[] {
  if (!Array.isArray(value) || value.length === 0 || !value.every((item) => typeof item === "string" && item.length > 0)) {
    throw new FoundationError("native-contract", message)
  }
  return value
}

function optionalStringArray(value: unknown, message: string): string[] {
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string" && item.length > 0)) {
    throw new FoundationError("native-contract", message)
  }
  return value
}

function validateBounds(value: unknown) {
  const bounds = record(value, "Spatial bounds are not an object.")
  const numbers = [bounds.minX, bounds.minY, bounds.maxX, bounds.maxY]
  if (
    !numbers.every((item) => typeof item === "number" && Number.isFinite(item))
    || (bounds.minX as number) > (bounds.maxX as number)
    || (bounds.minY as number) > (bounds.maxY as number)
  ) {
    throw new FoundationError("native-contract", "Spatial bounds must be finite and ordered.")
  }
}

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}
