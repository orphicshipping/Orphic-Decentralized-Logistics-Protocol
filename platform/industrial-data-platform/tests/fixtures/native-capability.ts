import type { CapabilitySemantics, NativeTransformationId } from "../../src/capabilities/profiles"

export function nativeCapabilityExample(id: NativeTransformationId): { input: Record<string, unknown>; semantics: CapabilitySemantics; sources: string[] } {
  const unknown = { datum: "UNKNOWN", height: "UNKNOWN", epoch: "UNKNOWN" } as const
  if (id === "adapter.stac.pydantic") return {
    input: { acquisitionId: "metadata-capture-a", receivedAt: "2026-10-28T09:00:00.000Z", sourceDigest: "c".repeat(64), sourceUrl: "https://metadata.example.invalid/stac/claim-only",
      feature: { type: "Feature", stac_version: "1.1.0", id: "metadata-only-a", bbox: [0, 0, 2, 2], geometry: null, properties: {}, assets: {}, links: [] }, conflictsWith: [] },
    semantics: { scope: "STAC_METADATA_RETENTION", units: "NO_MEASUREMENT_UNIT", coordinates: "SOURCE_METADATA_ONLY", axes: "UNKNOWN", ...unknown, time: "RETAIN_DECLARED_UTC_METADATA" },
    sources: ["source-stac-document"],
  }
  if (id === "spatial.rtree") return {
    input: { frame: "ABSTRACT-2D:EXAMPLE", items: [
      { id: "box-a", frame: "ABSTRACT-2D:EXAMPLE", bounds: { minX: 0, minY: 0, maxX: 2, maxY: 2 }, sourceIds: ["source-box-a"] },
      { id: "box-b", frame: "ABSTRACT-2D:EXAMPLE", bounds: { minX: 4, minY: 4, maxX: 6, maxY: 6 }, sourceIds: ["source-box-b"] },
    ], query: { frame: "ABSTRACT-2D:EXAMPLE", bounds: { minX: 1, minY: 1, maxX: 3, maxY: 3 } } },
    semantics: { scope: "ABSTRACT_2D_AABB", axisUnits: ["abstract-coordinate", "abstract-coordinate"], axes: ["x", "y"], frame: "ABSTRACT-2D:EXAMPLE", ...unknown,
      time: "NOT_APPLICABLE_STATIC_BOUNDS", universeCoverage: "UNKNOWN" },
    sources: ["source-box-a", "source-box-b"],
  }
  return {
    input: { id: "sampled-corridor-a", corridor: "declared-sample-set", frame: "LINEAR-REFERENCE:ABSTRACT:EXAMPLE", sourceIds: ["source-left", "source-gap", "source-right"],
      observations: [{ sourceId: "source-left", position: 0, utilization: .5, uncertainty: 0 }, { sourceId: "source-gap", position: 5, utilization: null, uncertainty: null }, { sourceId: "source-right", position: 10, utilization: 1, uncertainty: 0 }],
      targets: [0, 5, 10, 12], parameters: { threshold: .5, feedback: 2, exponent: 2, baseDelayHours: 1, ensembleSize: 16, randomSeed: 7 } },
    semantics: { scope: "SAMPLED_CORRIDOR_1D", positionUnit: "abstract-corridor-coordinate", utilizationUnit: "1", uncertaintyUnit: "1", delayUnit: "h", frame: "LINEAR-REFERENCE:ABSTRACT:EXAMPLE", ...unknown,
      axes: "ONE_DECLARED_LINEAR_REFERENCE", time: "STATIC_SCENARIO_NO_EPOCH", support: "INTERPOLATE_ONLY_WITHIN_OBSERVED_SUPPORT" },
    sources: ["source-gap", "source-left", "source-right"],
  }
}
