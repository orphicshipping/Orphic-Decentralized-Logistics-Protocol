import { FoundationError } from "../foundation/canonical"
import type { RuntimeKind } from "../scaling/contracts"

export function pilotRehearsalPayload(runtime: RuntimeKind): unknown {
  if (runtime === "node") {
    return {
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
    }
  }
  if (runtime === "python") {
    return {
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
    }
  }
  if (runtime === "rust") {
    return {
      frame: "OGC:CRS84",
      items: [{
        id: "huron-south-yard",
        frame: "OGC:CRS84",
        bounds: { minX: -82.45, minY: 42.94, maxX: -82.35, maxY: 43.04 },
        sourceIds: ["obs-huron-south-yard"],
      }],
      query: {
        frame: "OGC:CRS84",
        bounds: { minX: -83, minY: 42, maxX: -82, maxY: 44 },
      },
    }
  }
  return {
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
    parameters: {
      threshold: 0.75,
      feedback: 3,
      exponent: 2,
      baseDelayHours: 1.5,
      ensembleSize: 128,
      randomSeed: 1701,
    },
  }
}

export function verifyPilotRehearsalOutput(runtime: RuntimeKind, value: unknown): void {
  if (!value || typeof value !== "object") throw new FoundationError("pilot-rehearsal", `${runtime} emitted no result object.`)
  const output = value as Record<string, unknown>
  if (runtime === "node") {
    requireBoundary(output.contract === "cost.volume-breakpoint" && output.admission === "UNADMITTED" && output.authoritative === false, runtime)
    return
  }
  if (runtime === "python") {
    const observation = output.observation as Record<string, unknown> | undefined
    requireBoundary(observation?.contract === "decision.observation" && observation.review === "unreviewed", runtime)
    return
  }
  if (runtime === "rust") {
    requireBoundary(output.contract === "spatial.rtree" && output.authoritative === false, runtime)
    return
  }
  requireBoundary(output.contract === "projection.corridor-delay.julia" && output.admission === "UNADMITTED" && output.authoritative === false, runtime)
}

function requireBoundary(valid: boolean, runtime: RuntimeKind): void {
  if (!valid) throw new FoundationError("pilot-rehearsal", `${runtime} output crossed or omitted its non-authoritative boundary.`)
}
