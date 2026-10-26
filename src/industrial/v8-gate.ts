/**
 * NAD83(CSRS) v8 stays unpinned. The official entry point served an outage notice.
 * No guessed download URL is recorded here.
 */

export const V8_GATE = {
  contract: "spatial.v8-gate.v1" as const,
  artifactObtained: false as const,
  hashVerified: false as const,
  licenceVerified: false as const,
  operationSelected: false as const,
  implementationInvoked: false as const,
  checkpointsPassed: false as const,
  operationApproved: false as const,
  nationalDatumExecuted: false as const,
  binarySha256: null,
  probe: {
    entry: "https://webapp.csrs-scrs.nrcan-rncan.gc.ca/geod/tools-outils/nad83-docs.php",
    observed: "2026-10-25",
    finalUrl: "https://webapp.csrs-scrs.nrcan-rncan.gc.ca/geod/index_en.html",
    httpStatus: 200,
    title: "CGS website outages",
    noticeMentions: "2026-10-22",
    projCdn: "https://cdn.proj.org/",
    projCdnHasV6: true,
    projCdnHasV70: true,
    projCdnHasV8: false,
  },
  next: "Retrieve the provider-published v8 package when the NRCan entry is restored, or accept a user-supplied official package. Do not rename a v7 grid.",
} as const
