import type { ImageryQualificationRequest } from "../logistics/imagery-qualification"
import type { GnssSolutionRequest } from "../scientific/gnss-solution"
import { geofenceGeometryDigest, type GeofenceEvidenceRequest, type RetainedGeofence } from "../scientific/geofence-evidence"
import type { CrsProjectionRequest } from "../scientific/crs-projection"
import type { PilotRehearsalCase } from "./rehearsal"

const tenantId = "pilot-huron-south"
const at = "2026-10-27T12:00:00.000Z"

/** Small deterministic synthetic claims exercise the actual toolkit boundaries, never field fitness. */
export function geospatialToolkitRehearsalCases(): PilotRehearsalCase[] {
  return [
    { transformationId: "imagery.qualify-candidates", outputKind: "artifact", payload: imageryPayload() },
    { transformationId: "sensing.gnss-solution", outputKind: "artifact", payload: gnssPayload() },
    { transformationId: "spatial.geofence-evidence", outputKind: "artifact", payload: geofencePayload() },
    { transformationId: "spatial.crs-project", outputKind: "artifact", payload: projectionPayload() },
  ]
}

function imageryPayload(): ImageryQualificationRequest {
  const interval = { start: "2026-10-26T00:00:00.000Z", end: "2026-10-27T00:00:00.000Z" }
  return {
    contract: "imagery.qualification.request.v1", tenantId, assessmentId: "pilot-imagery-qualification", asOf: at,
    inputObservationIds: ["obs-pilot-imagery-need", "obs-pilot-imagery-catalogue", "obs-pilot-imagery-metadata"],
    requirement: {
      modality: "optical", maximumGroundSampleDistanceM: 5, requestedBbox: [0, 0, 1, 1], requestedInterval: interval,
      maximumCloudFraction: 0.2, use: { operation: "DERIVE", audience: "INTERNAL" }, sourceObservationIds: ["obs-pilot-imagery-need"],
    },
    candidates: [{
      id: "pilot-imagery-source", sourceId: null, discoveryUrl: "https://imagery.example.test/catalogue",
      catalogue: { artifactDigest: `sha256:${"a".repeat(64)}`, label: "Synthetic imagery discovery candidate", sourceObservationIds: ["obs-pilot-imagery-catalogue"] },
      modalities: ["optical"], groundSampleDistanceM: { lower: 1, upper: 2 }, bbox: [-1, -1, 2, 2], interval,
      cloudFraction: null, partial: true, sourceObservationIds: ["obs-pilot-imagery-metadata"],
      rights: { claimStatus: "UNRESOLVED", termsDigest: null, permittedOperations: [], permittedAudiences: [], expiresAt: null, sourceObservationIds: [] },
    }],
  }
}

function gnssPayload(): GnssSolutionRequest {
  return {
    contract: "sensing.gnss-solution.request.v1", tenantId, assessmentId: "pilot-gnss-export",
    inputObservationIds: ["obs-pilot-gnss-export"],
    documents: [{
      id: "pilot-solution-document", coordinateFormat: "llh-degrees", timeScale: "GPST", heightReference: "ellipsoidal",
      partial: false, conflictsWith: [], sourceObservationIds: ["obs-pilot-gnss-export"],
      text: [
        "% (lat/lon/height=WGS84/ellipsoidal,Q=1:fix,2:float)",
        "%  GPST latitude(deg) longitude(deg) height(m) Q ns sdn(m) sde(m) sdu(m) sdne(m) sdeu(m) sdun(m) age(s) ratio",
        "2026/10/27 12:00:00.000 45 9 100 1 10 2 3 4 -1 0.5 0 0.1 4",
        "2026/10/27 12:00:01.000 45 9 - 2 7 - - - - - - - 2",
      ].join("\n"),
    }],
    policy: { allowedQualities: [1], minimumSatellites: 8, maximumCorrectionAgeSeconds: 1, minimumRatio: 3, maximumAxisStdM: 5 },
  }
}

function geofencePayload(): GeofenceEvidenceRequest {
  const body: Omit<RetainedGeofence, "contentDigest"> = {
    id: "pilot-yard-geofence", geometry: { type: "Polygon", coordinates: [
      [[0, 0], [4, 0], [4, 4], [0, 4], [0, 0]],
      [[1, 1], [1, 3], [3, 3], [3, 1], [1, 1]],
    ] },
    validFrom: "2026-10-01T00:00:00.000Z", validUntil: "2026-11-01T00:00:00.000Z", partial: false,
    sourceObservationIds: ["obs-pilot-geofence"],
  }
  const sample = (id: string, coordinates: [number, number] | null): GeofenceEvidenceRequest["samples"][number] => ({
    id, coordinates, observedAt: coordinates === null ? null : at, horizontalUncertaintyM: null,
    partial: coordinates === null, conflictsWith: [], sourceObservationIds: ["obs-pilot-geofence-point"],
  })
  return {
    contract: "spatial.geofence-evidence.request.v1", tenantId, assessmentId: "pilot-geofence-membership", asOf: at, frame: "OGC:CRS84",
    inputObservationIds: ["obs-pilot-geofence", "obs-pilot-geofence-point"], geofence: { ...body, contentDigest: geofenceGeometryDigest(body) },
    samples: [sample("pilot-inside", [0.5, 0.5]), sample("pilot-hole", [2, 2]), sample("pilot-boundary", [0, 2]), sample("pilot-missing", null)],
    policy: { maxObservationAgeSeconds: 60 },
  }
}

function projectionPayload(): CrsProjectionRequest {
  const sample = (id: string, coordinates: (number | null)[]): CrsProjectionRequest["samples"][number] => ({
    id, coordinates, partial: coordinates.some((value) => value === null), conflictsWith: [], sourceObservationIds: ["obs-pilot-crs-point"],
  })
  return {
    contract: "spatial.crs-project.request.v1", tenantId, projectionId: "pilot-crs-projection", sourceCrs: "OGC:CRS84", targetCrs: "EPSG:3857",
    inputObservationIds: ["obs-pilot-crs-point"],
    samples: [sample("pilot-map-origin", [0, 0]), sample("pilot-map-reference", [10, 45]), sample("pilot-map-missing", [null, 45])],
  }
}
