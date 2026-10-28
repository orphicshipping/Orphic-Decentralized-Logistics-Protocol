import snapshot from "./public-intelligence-sources.json"

/** Descriptive source selection through the existing instrument read surface.
 * Endpoint access, reuse terms, observation support and admission are separate. */
export function publicIntelligenceSourceCatalog() {
  return {
    ...structuredClone(snapshot),
    authority: "DESCRIPTIVE_MANIFEST" as const,
    sourceRightsAdmitted: false, executionAuthorized: false, physicalActionAuthorized: false,
    accountCreationAuthorized: false, scheduledAcquisitionEnabled: false,
    retainedObservationSurface: "/api/pilot/observations",
    assessmentSurface: "/api/pilot/compute",
    corroborationContract: "evidence.source-corroboration.v1",
    observationRules: [
      "Retain original bytes, retrieval time, product time/support, revisions and immutable source references separately.",
      "Source/mirror names do not establish independence. Shared upstream ancestry or retained artifacts form one dependency component; unknown ancestry withholds support credit.",
      "Compare direct readings only on matching quantity, unit, asset, frame and spatial/temporal support. Preserve contradictions; never average them away.",
      "Counts, rates, wait times and detections are different quantities. Retain context without manufacturing direct agreement or conflict.",
      "Absent, stale, off-season, no-data and failed downloads are unknown support, never observed zero.",
    ],
    crossChecks: [
      { id: "border-flow", sources: ["bts-border-counts", "statcan-border-vehicles", "ontario-traffic-counts", "satellite-truck-detections"], rule: "Retain direction, vehicle class, geography, period and statistical lineage; monthly provincial counts and live waits are contextual proxies, not interchangeable measurements." },
      { id: "port-activity", sources: ["soo-locks", "sentinel-1-sar", "public-ais"], rule: "Lock transits, radar detections and AIS require explicit time, coverage and asset association; no complete port throughput or vessel wrongdoing is inferred." },
      { id: "position-integrity", sources: ["noaa-cors", "nrcan-cacs", "noaa.swpc.planetary-kp", "uscg-gps-notices", "ised-spectrum-sites"], rule: "Reference stations, space weather and notices inform hypotheses. No combination alone diagnoses a local jammer, spoofing or satellite fault; licensed sites are not live emissions." },
      { id: "ice", sources: ["canadian-ice-service-charts", "noaa-glerl-great-lakes-ice", "sentinel-1-sar", "eccc-weather-data"], rule: "GLERL can derive from CIS/USNIC, and CIS can include SAR; scene/product lineage must establish independence. Retain ice-year, no-data and grid-support semantics." },
    ],
    deliverablePolicy: {
      preferredCanadianRoadSource: "canada-national-road-network",
      automaticReplacementOfExistingMaps: false,
      requirements: ["Bind the actual NRN edition, selected geometry and OGL attribution to each deliverable; verify coverage and exact CRS.", "A road centreline is not a truck-routing graph, clearance survey, turn restriction, live closure or travel-time model.", "Clearance needs overhead geometry and qualified horizontal/vertical datums; DTM, DSM and point clouds are distinct. Terrain alone does not establish flood depth or urban signal obstruction."],
    },
    privacy: { carrierScope: "COMPANY_LEVEL_ONLY", maritimeScope: "VESSEL_ASSET_ONLY", crewScoringAllowed: false, personScoringAllowed: false },
    limitations: ["Most entries identify sources and terms; they do not install downloaders or decoders. Only SWPC has a bounded one-shot draft capture CLI, with authenticated retention remaining separate.", "Account-held sources stay disabled even where alternate public mirrors exist. No account creation or requester-pays operation is authorized.", "HTTP 200 may be an HTML application or error document. Product type, metadata, content, time and support must be validated before use.", "Official licence references support reuse assessment, not sensor accuracy, source admission, calibrated confidence, physical safety or operational authority."],
  }
}
