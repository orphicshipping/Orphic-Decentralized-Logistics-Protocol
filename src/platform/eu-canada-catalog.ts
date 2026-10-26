/**
 * Cited EU and Canada interfaces. None is added to the 23-source acquisition inventory.
 * A metadata probe is not a connector, and a mirrored feed is not a second sensor.
 */

export type CatalogAccess = "anonymous-metadata" | "anonymous-file" | "registration" | "outage" | "not-established"

export type EuCanadaSource = {
  id: string
  provider: string
  access: CatalogAccess
  fetchAuthorized: false
  connector: false
  independentOf: string | null
  note: string
}

export const EU_CANADA_CATALOG: readonly EuCanadaSource[] = [
  { id: "nrcan-cacs", provider: "NRCan CACS", access: "anonymous-file", fetchAuthorized: false, connector: false, independentOf: null, note: "Public station files. ACHT header time is GPS, not UTC. CSRS-PPP was on an outage notice." },
  { id: "nrcan-passive", provider: "NRCan passive control", access: "not-established", fetchAuthorized: false, connector: false, independentOf: null, note: "No verified export URL. A network label is not a coordinate solution." },
  { id: "bc-mascot", provider: "British Columbia MASCOT", access: "not-established", fetchAuthorized: false, connector: false, independentOf: null, note: "WMS and CKAN probes did not return usable monument measurements." },
  { id: "bkg-euref-obs", provider: "BKG EUREF archive", access: "anonymous-file", fetchAuthorized: false, connector: false, independentOf: null, note: "Recorded ACOR observations. Hatanaka decoding is still required." },
  { id: "epn-etrf2020", provider: "EPN", access: "anonymous-file", fetchAuthorized: false, connector: false, independentOf: null, note: "ETRF2020 SSC and discontinuities. Component sigmas are not a full covariance." },
  { id: "rob-epn-api", provider: "ROB GNSS portal", access: "outage", fetchAuthorized: false, connector: false, independentOf: null, note: "Documented JSON routes returned HTTP 503 in the cited probe." },
  { id: "cdse-stac", provider: "Copernicus Data Space", access: "anonymous-metadata", fetchAuthorized: false, connector: false, independentOf: "sentinel", note: "Metadata is anonymous. Asset download needs a token. Not a live scene." },
  { id: "eumetsat-browse", provider: "EUMETSAT", access: "anonymous-metadata", fetchAuthorized: false, connector: false, independentOf: null, note: "Collection discovery only. NRT download needs a licence. EUMETCast was not provisioned." },
  { id: "eccc-geomet-goes", provider: "ECCC GeoMet", access: "anonymous-metadata", fetchAuthorized: false, connector: false, independentOf: "goes", note: "GOES is a NOAA sensor. Canadian hosting is not an independent observation." },
  { id: "nrcan-eodms", provider: "NRCan EODMS", access: "registration", fetchAuthorized: false, connector: false, independentOf: "sentinel", note: "RCM download needs registration. Sentinel copies here are not independent of CDSE." },
  { id: "bkg-igs-brdc", provider: "BKG/DLR IGS navigation", access: "anonymous-file", fetchAuthorized: false, connector: false, independentOf: null, note: "E27 and the 2024 GAGP header are archived records, not a current correction." },
] as const

export function catalogIsOutsideInventory(inventoryIds: readonly string[]): boolean {
  return EU_CANADA_CATALOG.every((item) => !inventoryIds.includes(item.id) && item.fetchAuthorized === false && item.connector === false)
}
