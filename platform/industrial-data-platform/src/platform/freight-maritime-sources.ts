/** Descriptive uploaded-source custody. No provider loading or execution authority. */
export const FREIGHT_MARITIME_SOURCE_INVENTORY = {
  contract: "freight-maritime-source-inventory.v1", integrationDate: "2026-10-27",
  uploadedArchives: 5, availableArchives: 5, unavailableArchives: 0,
  sourceExecution: "NOT_EXECUTED", authority: "DESCRIPTIVE_MANIFEST",
} as const

export const FREIGHT_MARITIME_SOURCES = [
  {
    "id": "FREIGHT-ETA",
    "title": "Freight ETA and geofence transitions",
    "group": "freight-maritime-facility",
    "status": "BUILT_IN_BOUNDED",
    "archive": "freight-eta-toolkit-main.zip",
    "archiveDigest": "sha256:22caa435ac084c138b976f54148845ae7947e6f2ed9c944ed192b6846c2a021a",
    "archiveFileCount": 10,
    "sourceEvidence": "UPLOADED_ARCHIVE",
    "sourceRevision": null,
    "localPaths": [
      "src/logistics/freight-eta.ts"
    ],
    "transformationIds": [
      "logistics.eta-window",
      "logistics.geofence-transitions"
    ],
    "implementedScope": "Declared distance/speed/dwell intervals and uncertainty-aware temporal geofence transitions.",
    "remainingGaps": [
      "No telematics polling, SMS delivery or automatic EDI status conversion.",
      "Partial or stale evidence cannot grant dispatch or delivery confirmation."
    ],
    "sourceExecution": "NOT_EXECUTED",
    "authority": "EXISTING_ORPHIC_BOUNDARIES"
  },
  {
    "id": "FACILITY-RENDER",
    "title": "Facility geometry and rendering profiles",
    "group": "freight-maritime-facility",
    "status": "BUILT_IN_BOUNDED",
    "archive": "arch-render-ai-toolkit-main.zip",
    "archiveDigest": "sha256:d536710f4f270901ba1108dccc8a33be488b8adf2699fefa8fa85118545b1d41",
    "archiveFileCount": 6,
    "sourceEvidence": "UPLOADED_ARCHIVE",
    "sourceRevision": null,
    "localPaths": [
      "src/scientific/facility-render.ts"
    ],
    "transformationIds": [
      "facility.obj-profile",
      "facility.render-brief"
    ],
    "implementedScope": "Real bounded retained OBJ geometry and explicit orthographic views/declared rendering briefs.",
    "remainingGaps": [
      "No IFC parser, generative model or measurement reconstructed from an image.",
      "Views and styling remain derived projections, not accepted BIM state."
    ],
    "sourceExecution": "NOT_EXECUTED",
    "authority": "EXISTING_ORPHIC_BOUNDARIES"
  },
  {
    "id": "MARITIME-DOMAINS",
    "title": "Maritime ship domains and encounters",
    "group": "freight-maritime-facility",
    "status": "BUILT_IN_BOUNDED",
    "archive": "MultiVessel_Simulation-main.zip",
    "archiveDigest": "sha256:180d446b6f0f58f266fcbf3c76f5a1d62736ecb81fdfb8dcdb55564651f234c4",
    "archiveFileCount": 55,
    "sourceEvidence": "UPLOADED_ARCHIVE",
    "sourceRevision": null,
    "localPaths": [
      "src/logistics/vessel-domain.ts"
    ],
    "transformationIds": [
      "maritime.ship-domain",
      "maritime.domain-encounters"
    ],
    "implementedScope": "Explicit asymmetric vessel domains and bounded relative encounter intervals.",
    "remainingGaps": [
      "No ROS/Gazebo installation, vessel control, COLREG certification or validated maneuvering model.",
      "The supplied tree has no root license; no donor implementation is copied."
    ],
    "sourceExecution": "NOT_EXECUTED",
    "authority": "EXISTING_ORPHIC_BOUNDARIES"
  },
  {
    "id": "CARRIER-SAFER",
    "title": "Retained DOT SAFER snapshots",
    "group": "freight-maritime-facility",
    "status": "BUILT_IN_BOUNDED",
    "archive": "API-written-in-Python-to-fetch-data-from-the-Department-of-Transportation-s-master.zip",
    "archiveDigest": "sha256:b37a191c1621a3f24167628514248817e9ee9af42236879c801bd845e28c88ab",
    "archiveFileCount": 15,
    "sourceEvidence": "UPLOADED_ARCHIVE",
    "sourceRevision": null,
    "localPaths": [
      "src/logistics/carrier-safer.ts"
    ],
    "transformationIds": [
      "carrier.safer-extract"
    ],
    "implementedScope": "Actual bounded retained HTML extraction with source spans, explicit USDOT binding and missing/conflicting fields.",
    "remainingGaps": [
      "No live DOT fetch or independent verification of current carrier status.",
      "ACTIVE or a favorable snapshot is not operating authority, insurance validation or approval."
    ],
    "sourceExecution": "NOT_EXECUTED",
    "authority": "EXISTING_ORPHIC_BOUNDARIES"
  },
  {
    "id": "SHIP-REPLAY",
    "title": "Vessel replay and supplied simulation steps",
    "group": "freight-maritime-facility",
    "status": "BUILT_IN_BOUNDED",
    "archive": "ShipNaviSim-main.zip",
    "archiveDigest": "sha256:700b0359189cb1cd9e077d229814cc437ad48eb6e994bb1d15b52765433cfc6e",
    "archiveFileCount": 13,
    "sourceEvidence": "UPLOADED_ARCHIVE",
    "sourceRevision": null,
    "localPaths": [
      "src/scientific/ship-replay.ts"
    ],
    "transformationIds": [
      "maritime.replay-window",
      "simulation.ship-step"
    ],
    "implementedScope": "Explicit masked histories and bounded supplied-action/model step and reward projections.",
    "remainingGaps": [
      "No trained policy, inferred observation padding, hardware commands or autonomy qualification.",
      "Simulated states and rewards are derived artifacts, not physical observations."
    ],
    "sourceExecution": "NOT_EXECUTED",
    "authority": "EXISTING_ORPHIC_BOUNDARIES"
  }
] as const
