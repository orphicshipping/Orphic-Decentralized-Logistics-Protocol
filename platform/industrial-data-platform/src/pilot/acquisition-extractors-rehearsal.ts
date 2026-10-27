import type { PilotRehearsalCase } from "./rehearsal"
import type { NoaaExtractionRequest, UsgsExtractionRequest } from "../scientific/acquisition-extractors"

/** Synthetic retained-source payloads. No provider or physical measurement is contacted. */
export function acquisitionExtractorRehearsalCases(): PilotRehearsalCase[] {
  const tenantId = "pilot-huron-south", retrievedAt = "2026-10-27T12:30:00.000Z"
  const usgs: UsgsExtractionRequest = {
    contract: "acquisition.extract-usgs.request.v1", tenantId, extractionId: "pilot-usgs-extraction", inputObservationIds: ["obs-pilot-usgs-raw-document"], sourceObservationIds: ["obs-pilot-usgs-raw-document"], conflictsWith: [], partial: false, documentLocator: "synthetic-event-1", retrievedAt,
    rawDocumentJson: JSON.stringify({ type: "Feature", id: "synthetic-event-1", properties: { mag: 4.1, magType: "mb", place: "Synthetic test location", time: 1793102400000, updated: 1793102460000, status: "reviewed" }, geometry: { type: "Point", coordinates: [-100.0001, 10.0001, 12.3] } }),
  }
  const noaa: NoaaExtractionRequest = {
    contract: "acquisition.extract-noaa.request.v1", tenantId, extractionId: "pilot-noaa-extraction", inputObservationIds: ["obs-pilot-noaa-raw-document"], sourceObservationIds: ["obs-pilot-noaa-raw-document"], conflictsWith: [], partial: false, documentLocator: "synthetic-station:water_level:MLLW:metric:20261027:20261027", retrievedAt,
    requestContext: { stationId: "8454000", datum: "MLLW", units: "metric", timeZone: "gmt", product: "water_level", window: { start: "2026-10-27 12:00", end: "2026-10-27 12:12" } },
    rawDocumentJson: JSON.stringify({ metadata: { id: "8454000", name: "Synthetic station", lat: "41.8072", lon: "-71.4007" }, data: [{ t: "2026-10-27 12:00", v: "0.136", s: "0.006", f: "0,0,0,0", q: "v" }, { t: "2026-10-27 12:06", v: "0.132", s: "", f: "0,0,0,0", q: "p" }] }),
  }
  return [{ transformationId: "acquisition.extract-usgs", outputKind: "artifact", payload: structuredClone(usgs) }, { transformationId: "acquisition.extract-noaa", outputKind: "artifact", payload: structuredClone(noaa) }]
}
