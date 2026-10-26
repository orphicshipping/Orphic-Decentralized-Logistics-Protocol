export type SourceStatus = "eligible" | "blocked"

export type TrackedSource = {
  id: string
  programRank: number | null
  family: "soda-json" | "official-workbook" | "socrata-json" | "none"
  format: string
  endpoint: string | null
  status: SourceStatus
  redistribution: "NOT_GRANTED" | "ATTRIBUTION_REQUIRED"
  license: string
  blocker: string | null
  inProgramOf21: boolean
  separateFrom: string | null
}

const blocked = (
  partial: Omit<TrackedSource, "status" | "family" | "format" | "endpoint" | "redistribution" | "separateFrom"> & {
    family?: TrackedSource["family"]
    format?: string
    endpoint?: string | null
    redistribution?: TrackedSource["redistribution"]
    separateFrom?: string | null
  },
): TrackedSource => ({
  family: "none",
  format: "unspecified",
  endpoint: null,
  redistribution: "NOT_GRANTED",
  separateFrom: null,
  status: "blocked",
  ...partial,
})

export const INVENTORY: TrackedSource[] = [
  blocked({
    id: "fmcsa-qcmobile",
    programRank: 1,
    inProgramOf21: true,
    separateFrom: "fmcsa-company-census",
    license: "not established",
    blocker: "QCMobile is a different source from the Company Census variant. This row is not converted into a connected feed.",
  }),
  {
    id: "fmcsa-company-census",
    programRank: null,
    family: "soda-json",
    format: "application/json",
    endpoint: "https://data.transportation.gov/resource/az4n-8mr2.json",
    status: "eligible",
    redistribution: "NOT_GRANTED",
    license: "NOT_ESTABLISHED",
    blocker: null,
    inProgramOf21: false,
    separateFrom: "fmcsa-qcmobile",
  },
  blocked({
    id: "maritime-ais",
    programRank: 2,
    inProgramOf21: true,
    license: "not selected",
    blocker: "Provider family, not a connector. No MarineCadastre export is pinned and no live AIS entitlement exists.",
  }),
  blocked({
    id: "opencorporates",
    programRank: 3,
    inProgramOf21: true,
    license: "attribution/share-alike or paid terms",
    blocker: "API key and a compatible license are absent. A similar company name is not identity.",
  }),
  blocked({
    id: "sec-edgar",
    programRank: 4,
    inProgramOf21: true,
    license: "public filings; exhibits vary",
    blocker: "Fair-access use needs a real declared requester contact. No contact is invented here.",
  }),
  {
    id: "eia-weekly-diesel",
    programRank: 5,
    family: "official-workbook",
    format: "application/vnd.ms-excel",
    endpoint: "https://www.eia.gov/petroleum/gasdiesel/xls/psw18vwall.xls",
    status: "eligible",
    redistribution: "ATTRIBUTION_REQUIRED",
    license: "EIA reuse with source and date acknowledgment; protected-material exceptions remain",
    blocker: null,
    inProgramOf21: true,
    separateFrom: null,
  },
  blocked({
    id: "un-comtrade",
    programRank: 6,
    inProgramOf21: true,
    license: "preview is not a paid-feed right",
    blocker: "Use and redistribution conditions for a corpus product are unresolved.",
  }),
  blocked({
    id: "company-filings",
    programRank: 7,
    inProgramOf21: true,
    license: "issuer-specific",
    blocker: "Publisher family. Issuer host, document URLs, and permissions are not pinned.",
  }),
  blocked({
    id: "lme-licensed",
    programRank: 8,
    inProgramOf21: true,
    license: "contract required",
    blocker: "No LME contract or feed entitlement. None will be purchased from this process.",
  }),
  blocked({
    id: "cme-copper-stocks",
    programRank: 9,
    inProgramOf21: true,
    license: "CME information policies",
    blocker: "Public report availability does not establish commercial redistribution. Reuse is not qualified.",
  }),
  blocked({
    id: "shfe-stocks",
    programRank: 10,
    inProgramOf21: true,
    license: "unqualified",
    blocker: "Weekly-stock endpoint and reuse terms are not qualified.",
  }),
  blocked({
    id: "usgs-mcs",
    programRank: 11,
    inProgramOf21: true,
    license: "official release with third-party exceptions",
    blocker: "No tabular copper file is pinned. A PDF chapter is not parsed as a substitute.",
  }),
  blocked({
    id: "cochilco",
    programRank: 12,
    inProgramOf21: true,
    license: "bulletin attribution, not yet bound",
    blocker: "The selected publication's terms are not bound into a retained rights record.",
  }),
  blocked({
    id: "minem-peru",
    programRank: 13,
    inProgramOf21: true,
    license: "this publication's notice, not another MINEM dataset",
    blocker: "Exact attachment, units, and reuse notice are unresolved.",
  }),
  blocked({
    id: "icsg-bulletin",
    programRank: 14,
    inProgramOf21: true,
    license: "subscription",
    blocker: "Bulletin access is not supplied. A free factbook is not the subscribed series.",
  }),
  {
    id: "wb-pink-sheet",
    programRank: 15,
    family: "official-workbook",
    format: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    endpoint:
      "https://thedocs.worldbank.org/en/doc/74e8be41ceb20fa0da750cda2f6b9e4e-0050012026/related/CMO-Historical-Data-Monthly.xlsx",
    status: "eligible",
    redistribution: "ATTRIBUTION_REQUIRED",
    license: "CC BY 4.0 catalog license; third-party exceptions stay in force",
    blocker: null,
    inProgramOf21: true,
    separateFrom: null,
  },
  {
    id: "cftc-cot",
    programRank: 16,
    family: "socrata-json",
    format: "application/json",
    endpoint: "https://publicreporting.cftc.gov/resource/72hh-3qpy.json",
    status: "eligible",
    redistribution: "NOT_GRANTED",
    license: "CFTC public reporting, reasonable tokenless use; not a price forecast",
    blocker: null,
    inProgramOf21: true,
    separateFrom: null,
  },
  blocked({
    id: "news-events",
    programRank: 17,
    inProgramOf21: true,
    license: "publisher-specific",
    blocker: "Provider family. No publisher is selected. Reuters is an example, not an authorized source.",
  }),
  blocked({
    id: "openownership",
    programRank: 18,
    inProgramOf21: true,
    license: "replacement release not selected",
    blocker: "The original Register was retired on 2024-11-29. No replacement release is pinned.",
  }),
  blocked({
    id: "curated-flow-snapshot",
    programRank: 19,
    inProgramOf21: true,
    license: "snapshot-specific",
    blocker: "Local curated snapshot. Provenance and reuse were not inspected, so it is not imported.",
  }),
  blocked({
    id: "westmetall-lme",
    programRank: 20,
    inProgramOf21: true,
    license: "publisher and upstream LME",
    blocker: "Publisher permission and upstream LME rights are unresolved. Not a workaround for the licensed route.",
  }),
  blocked({
    id: "yahoo-hg",
    programRank: 21,
    inProgramOf21: true,
    license: "Yahoo terms restrict automated collection and redistribution",
    blocker: "Permission blocker. A working endpoint is not authorization.",
  }),
  blocked({
    id: "samsara-vehicle-gps",
    programRank: null,
    inProgramOf21: false,
    separateFrom: "the 21-source program",
    license: "customer fleet authorization",
    blocker: "No fleet token, no retained authorization artifact, and no live call. Offline adapter work is not a capture.",
  }),
]

export const PROGRAM_OF_21 = INVENTORY.filter((source) => source.inProgramOf21)

export function sourceById(id: string): TrackedSource {
  const source = INVENTORY.find((item) => item.id === id)
  if (!source) throw new Error(`Source ${id} is not in the tracked inventory.`)
  return source
}

export function eligibleSources(): TrackedSource[] {
  return INVENTORY.filter((source) => source.status === "eligible")
}
