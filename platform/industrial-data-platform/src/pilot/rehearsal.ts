import { COPPER_CANDIDATE } from "../decision/example"
import { observe } from "../decision/observation"
import { openCase } from "../decision/workflow"
import { FoundationError } from "../foundation/canonical"
import type { RuntimeKind } from "../scaling/contracts"
import { kernelDeclarationDigest, type SystemGraph } from "../scientific/system-graph"
import { createRetainedDecisionEnvelope } from "./governed-compute"
import { operationsRehearsalCases } from "./operations-rehearsal"
import { isOperationsTransformation, OPERATIONS_TRANSFORMATIONS } from "./operations-compute"

export type PilotRehearsalCase = {
  transformationId: string
  payload: unknown
  outputKind: "observation" | "artifact"
}

const NODE_TRANSFORMATIONS = [
  "cost.volume-breakpoint",
  "registration.rigid-correlated",
  "replay.recorded-multimodal",
  "uncertainty.covariance-propagate",
  "reconciliation.affine-exact",
  "graph.retrieve-bounded",
  "graph.kernel-eligibility",
  "decision.settlement-capture",
] as const

/**
 * Produces deterministic synthetic fixtures for every transformation shipped in
 * a runtime image. They prove dispatch and authority boundaries, not field fitness.
 */
export function pilotRehearsalCases(runtime: RuntimeKind): PilotRehearsalCase[] {
  if (runtime === "node") return nodeRehearsalCases()
  if (runtime === "python") return [{
    transformationId: "adapter.stac.pydantic",
    outputKind: "observation",
    payload: {
      acquisitionId: "pilot-stac-rehearsal",
      receivedAt: "2026-10-26T12:00:00.000Z",
      sourceDigest: "c".repeat(64),
      sourceUrl: "https://catalog.example.test/items/huron-south-thermal",
      feature: {
        type: "Feature",
        stac_version: "1.1.0",
        id: "huron-south-thermal",
        collection: "synthetic-yard-thermal",
        bbox: [-82.45, 42.94, -82.35, 43.04],
        geometry: null,
        properties: {
          start_datetime: "2026-10-26T11:45:00.000Z",
          end_datetime: "2026-10-26T11:55:00.000Z",
          "eo:cloud_cover": 35,
        },
        assets: {},
        links: [],
      },
      conflictsWith: [],
    },
  }]
  if (runtime === "rust") return [{
    transformationId: "spatial.rtree",
    outputKind: "artifact",
    payload: {
      frame: "OGC:CRS84",
      items: [{
        id: "huron-south-yard",
        frame: "OGC:CRS84",
        bounds: { minX: -82.45, minY: 42.94, maxX: -82.35, maxY: 43.04 },
        sourceIds: ["obs-huron-south-yard"],
      }],
      query: { frame: "OGC:CRS84", bounds: { minX: -83, minY: 42, maxX: -82, maxY: 44 } },
    },
  }]
  return [{
    transformationId: "projection.corridor-delay.julia",
    outputKind: "observation",
    payload: {
      id: "pilot-corridor-delay-rehearsal",
      corridor: "huron-south",
      frame: "LINEAR-REFERENCE:HURON-SOUTH",
      sourceIds: ["obs-corridor-0", "obs-corridor-gap", "obs-corridor-10"],
      observations: [
        { sourceId: "obs-corridor-0", position: 0, utilization: 0.6, uncertainty: 0.03 },
        { sourceId: "obs-corridor-gap", position: 5, utilization: null, uncertainty: null },
        { sourceId: "obs-corridor-10", position: 10, utilization: 0.95, uncertainty: 0.08 },
      ],
      targets: [0, 5, 10, 12],
      parameters: { threshold: 0.75, feedback: 3, exponent: 2, baseDelayHours: 1.5, ensembleSize: 128, randomSeed: 1701 },
    },
  }, {
    transformationId: "uncertainty.covariance-propagate.julia", outputKind: "artifact",
    payload: nodeRehearsalCases().find(item => item.transformationId === "uncertainty.covariance-propagate")!.payload,
  }]
}

/** Kept for callers that need the legacy first fixture for a runtime. */
export function pilotRehearsalPayload(runtime: RuntimeKind): unknown {
  return pilotRehearsalCases(runtime)[0]!.payload
}

export function verifyPilotRehearsalOutput(
  runtime: RuntimeKind,
  value: unknown,
  transformationId = pilotRehearsalCases(runtime)[0]!.transformationId,
): void {
  if (!value || typeof value !== "object") throw new FoundationError("pilot-rehearsal", `${transformationId} emitted no result object.`)
  const output = value as Record<string, unknown>
  if (runtime === "node") {
    if (isOperationsTransformation(transformationId)) {
      requireBoundary(output.contract === OPERATIONS_TRANSFORMATIONS[transformationId].outputSchema && unadmitted(output, "standing"), transformationId)
      return
    }
    const valid = transformationId === "cost.volume-breakpoint"
      ? output.contract === "cost.volume-breakpoint" && unadmitted(output, "admission")
      : transformationId === "registration.rigid-correlated"
        ? output.contract === "registration.rigid-correlated" && unadmitted(output, "admission")
        : transformationId === "replay.recorded-multimodal"
          ? output.contract === "replay.recorded-multimodal" && unadmitted(output, "admission")
          : transformationId === "uncertainty.covariance-propagate"
            ? output.contract === "governed-covariance-propagation.receipt.v1" && unadmitted(output, "standing")
            : transformationId === "reconciliation.affine-exact"
              ? output.contract === "governed-affine-reconciliation.receipt.v1" && unadmitted(output, "standing")
              : transformationId === "graph.retrieve-bounded"
                ? output.contract === "governed-system-graph.retrieval.v1" && unadmitted(output, "standing")
                : transformationId === "graph.kernel-eligibility"
                  ? output.contract === "governed-kernel-eligibility.v1" && output.executionAuthorized === false && output.admissionGranted === false && unadmitted(output, "standing")
                  : transformationId === "decision.settlement-capture"
                    ? output.contract === "decision.operational-settlement.v1" && unadmitted(output, "standing")
                    : false
    requireBoundary(valid, transformationId)
    return
  }
  if (runtime === "python") {
    const observation = output.observation as Record<string, unknown> | undefined
    requireBoundary(observation?.contract === "decision.observation" && observation.review === "unreviewed", transformationId)
    return
  }
  if (runtime === "rust") {
    requireBoundary(output.contract === "spatial.rtree" && output.authoritative === false, transformationId)
    return
  }
  requireBoundary(transformationId === "uncertainty.covariance-propagate.julia"
    ? output.contract === "governed-covariance-propagation.receipt.v1" && unadmitted(output, "standing")
    : output.contract === "projection.corridor-delay.julia" && unadmitted(output, "admission"), transformationId)
}

export function verifyPilotRehearsalIdentifiers(
  rehearsal: PilotRehearsalCase,
  output: { observationIds: readonly string[]; artifactIds: readonly string[] },
): void {
  const observationsValid = validIdentifiers(output.observationIds)
  const artifactsValid = validIdentifiers(output.artifactIds)
  const valid = rehearsal.outputKind === "observation"
    ? observationsValid && output.observationIds.length > 0 && output.artifactIds.length === 0
    : artifactsValid && output.artifactIds.length > 0 && output.observationIds.length === 0
  if (!valid) {
    throw new FoundationError("pilot-rehearsal-lineage", `${rehearsal.transformationId} did not emit the declared ${rehearsal.outputKind} identifiers.`)
  }
}

function nodeRehearsalCases(): PilotRehearsalCase[] {
  const graph = rehearsalGraph()
  const covariance = {
    contract: "governed-covariance-artifact.v1",
    id: "cov-pilot-readings",
    quantityIds: ["transit-hours", "dwell-hours"],
    units: ["hour", "hour"],
    frame: "pilot-operational-clock",
    basis: "shared-clock-plus-independent-readings",
    referenceValues: [24, 2],
    matrix: [[1, 0.2], [0.2, 0.25]],
    sourceObservationIds: ["obs-transit", "obs-dwell", "obs-clock"],
    coverage: { isPartial: false, absentQuantityIds: [], treatment: "none", note: null },
    assumptions: ["Synthetic rehearsal covariance only."],
  }
  const decision = rehearsalDecision()
  const observed = <T>(value: T) => ({ presence: "observed" as const, value, sourceIds: ["obs-pilot-settlement-source"], uncertainty: "Synthetic rehearsal input only." })
  const cases: Record<(typeof NODE_TRANSFORMATIONS)[number], PilotRehearsalCase> = {
    "cost.volume-breakpoint": {
      transformationId: "cost.volume-breakpoint",
      outputKind: "artifact",
      payload: {
        id: "pilot-volume-cost-rehearsal",
        volume: 24,
        volumeUnit: "t",
        currency: "USD",
        tiers: [
          { upTo: 10, rate: 120, sourceObservationId: "obs-rate-base", coverage: "complete" },
          { upTo: null, rate: 108, sourceObservationId: "obs-rate-break", coverage: "partial" },
        ],
        assumptions: ["Synthetic rehearsal inputs only."],
        applicability: "Huron South / PE-HD-4360 synthetic shadow rehearsal",
      },
    },
    "registration.rigid-correlated": { transformationId: "registration.rigid-correlated", outputKind: "artifact", payload: registrationPayload() },
    "replay.recorded-multimodal": { transformationId: "replay.recorded-multimodal", outputKind: "artifact", payload: replayPayload() },
    "uncertainty.covariance-propagate": {
      transformationId: "uncertainty.covariance-propagate",
      outputKind: "artifact",
      payload: {
        contract: "governed-covariance-propagation.request.v1",
        operationId: "pilot.total-time-covariance",
        operationVersion: "pilot.total-time-covariance.v1",
        input: covariance,
        jacobian: [[1, 1]],
        output: { id: "cov-pilot-total-hours", quantityIds: ["total-hours"], units: ["hour"], frame: "pilot-operational-clock", basis: "sum-transit-and-dwell", referenceValues: [26] },
        linearizationPoint: [24, 2],
        modelNodeId: "model-pilot-total-time",
        modelContentDigest: digest("4"),
      },
    },
    "reconciliation.affine-exact": {
      transformationId: "reconciliation.affine-exact",
      outputKind: "artifact",
      payload: {
        contract: "governed-affine-reconciliation.request.v1",
        operationId: "pilot.time-balance-reconcile",
        operationVersion: "pilot.time-balance-reconcile.v1",
        candidateId: "candidate-pilot-time-balance",
        estimate: [24, 2],
        covariance,
        constraints: [{ id: "pilot-total-time", coefficients: [1, 1], rightHandSide: 26, unit: "hour", exact: true, sourceObservationIds: ["obs-pilot-total-time"] }],
        normalizedResidualHoldAbove: 2,
        outputCovarianceId: "cov-pilot-time-reconciled",
      },
    },
    "graph.retrieve-bounded": {
      transformationId: "graph.retrieve-bounded",
      outputKind: "artifact",
      payload: { tenantId: graph.tenantId, graph, query: { seedNodeIds: ["model-pilot-margin"], direction: "both", maxDepth: 1, maxNodes: 8 } },
    },
    "graph.kernel-eligibility": {
      transformationId: "graph.kernel-eligibility",
      outputKind: "artifact",
      payload: {
        tenantId: graph.tenantId,
        graph,
        binding: {
          contract: "governed-kernel-binding.v1",
          operationId: "pilot.margin-project",
          operationVersion: "pilot.margin-project.v1",
          targetNodeId: "model-pilot-margin",
          declarationDigest: kernelDeclarationDigest(graph, "model-pilot-margin", ["obs-pilot-rate"]),
          orderedInputNodeIds: ["obs-pilot-rate"],
          orderedInputDigests: [digest("1")],
          sourceObservationIds: ["obs-pilot-settlement-source"],
          runtimeDigest: digest("5"),
        },
      },
    },
    "decision.settlement-capture": {
      transformationId: "decision.settlement-capture",
      outputKind: "observation",
      payload: {
        tenantId: graph.tenantId,
        decisionEnvelope: createRetainedDecisionEnvelope(graph.tenantId, decision),
        settlement: {
          settlementId: "pilot-settlement-rehearsal",
          knownAt: "2026-10-26T12:00:00.000Z",
          timeScale: "UTC",
          pickupAt: observed("2026-10-25T08:00:00.000Z"),
          deliveredAt: observed("2026-10-26T08:00:00.000Z"),
          originArrivedAt: observed("2026-10-25T07:30:00.000Z"),
          originDepartedAt: observed("2026-10-25T08:00:00.000Z"),
          destinationArrivedAt: observed("2026-10-26T07:30:00.000Z"),
          destinationDepartedAt: observed("2026-10-26T08:15:00.000Z"),
          carrierInvoice: observed({ amount: 1_500, currency: "USD" }),
          accessorialCost: observed({ amount: 75, currency: "USD" }),
          shipperRevenue: observed({ amount: 2_000, currency: "USD" }),
          damageCost: observed({ amount: 0, currency: "USD" }),
          rejected: observed(0),
        },
      },
    },
  }
  return [...NODE_TRANSFORMATIONS.map((id) => cases[id]), ...operationsRehearsalCases()]
}

function rehearsalGraph(): SystemGraph {
  return {
    contract: "governed-system-graph.v1",
    tenantId: "pilot-huron-south",
    nodes: [
      { id: "obs-pilot-rate", tenantId: "pilot-huron-south", kind: "observation", contentDigest: digest("1"), sourceObservationIds: ["obs-pilot-settlement-source"], partial: true, attributes: { amount: 120, currency: "USD", capacity: null } },
      { id: "model-pilot-margin", tenantId: "pilot-huron-south", kind: "model", contentDigest: digest("2"), sourceObservationIds: ["obs-pilot-settlement-source"], partial: true, attributes: { contract: "pilot.margin-project.v1" } },
    ],
    edges: [{ id: "edge-pilot-rate-input", tenantId: "pilot-huron-south", kind: "input-to", from: "obs-pilot-rate", to: "model-pilot-margin", sourceObservationIds: ["obs-pilot-settlement-source"], attributes: {} }],
  }
}

function rehearsalDecision() {
  const source = observe({
    id: "obs-pilot-settlement-source",
    subject: "pilot-shipment",
    predicate: "operations-record",
    value: "retained-synthetic-fixture",
    presence: "present",
    unit: null,
    acquisitionId: "pilot-settlement-rehearsal",
    distributors: ["pilot-rehearsal"],
    digest: "3".repeat(64),
    observationTime: "2026-10-26T08:15:00.000Z",
    observationScale: "UTC",
    receiptTime: "2026-10-26T12:00:00.000Z",
    frame: null,
    uncertainty: "Synthetic rehearsal input only.",
  })
  return openCase("pilot-settlement-decision", COPPER_CANDIDATE, [source])
}

function registrationPayload() {
  const points = [[0, 0, 0], [2, 0, 0], [0, 3, 0], [0, 0, 2]]
  const fit = points.map((point, index) => ({ id: `pilot-control-${index}`, sourceM: point, observedReferenceM: point, sourceObservationId: `obs-pilot-control-${index}` }))
  return {
    id: "pilot-registration-rehearsal",
    sourceFrameId: "pilot-sensor-frame",
    referenceFrameId: "pilot-yard-frame",
    classification: "SYNTHETIC",
    sourceTreatment: "FIXED_CONDITIONAL",
    initial: identityTransform(),
    fit,
    heldOut: [],
    noise: {
      convention: "REFERENCE_XYZ_RESIDUAL_M2",
      controlOrder: fit.map((control) => control.id),
      covariance: Array.from({ length: 12 }, (_, row) => Array.from({ length: 12 }, (_, column) => row === column ? 0.0001 : 0)),
      sourceObservationId: "obs-pilot-registration-covariance",
    },
    heldOutIndependence: "SYNTHETIC",
  }
}

function replayPayload() {
  return {
    id: "pilot-recorded-replay-rehearsal",
    classification: "SYNTHETIC",
    worldFrameId: "pilot-yard-frame",
    referenceClockId: "pilot-clock",
    sensors: [{ id: "pilot-lidar", modality: "LIDAR", calibrationId: "pilot-lidar-calibration" }],
    clocks: [{ id: "pilot-clock", basis: "UNIX_UTC", offsetToReferenceNs: "0", uncertaintyNs: "1000", validFromNs: "0", validUntilNs: "2000", sourceObservationId: "obs-pilot-clock" }],
    calibrations: [{ id: "pilot-lidar-calibration", sensorId: "pilot-lidar", version: "1", validFromReferenceNs: "0", validUntilReferenceNs: "2000", sensorToBody: identityTransform(), covariance: null, intrinsics: null, sourceObservationId: "obs-pilot-lidar-calibration" }],
    poses: [{ id: "pilot-pose", sessionId: "pilot-session", referenceTimeNs: "1000", bodyToWorld: identityTransform(), covariance: null, velocityWorldMps: [0, 0, 0], sourceObservationId: "obs-pilot-pose" }],
    observations: [{ id: "pilot-lidar-point", sessionId: "pilot-session", sensorId: "pilot-lidar", clockId: "pilot-clock", captureTimeNs: "1000", poseId: "pilot-pose", sourceObservationId: "obs-pilot-lidar-point", measurement: { kind: "POINT3D", pointM: [0, 0, 10] }, association: { objectId: "pilot-target", status: "ASSUMED_STATIC", sourceObservationId: "obs-pilot-association" }, gnss: null }],
    comparisons: [],
  }
}

function identityTransform() {
  return { rotation: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], translationM: [0, 0, 0] }
}

function unadmitted(output: Record<string, unknown>, field: "admission" | "standing"): boolean {
  return output[field] === "UNADMITTED" && output.authoritative === false
}

function validIdentifiers(values: readonly string[]): boolean {
  return Array.isArray(values) && values.length === new Set(values).size
    && values.every((value) => typeof value === "string" && value.length > 0 && value.length <= 256 && value.trim() === value)
}

function requireBoundary(valid: boolean, transformationId: string): void {
  if (!valid) throw new FoundationError("pilot-rehearsal", `${transformationId} output crossed or omitted its non-authoritative boundary.`)
}

function digest(character: string): string {
  return `sha256:${character.repeat(64)}`
}
