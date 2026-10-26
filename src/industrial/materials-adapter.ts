import { DOMAIN_CONTRACT, type DomainRecord, type Presence } from "./domain"

/** Materials reading of a shared lot payload. Independent of the transport adapter. */

export function readMaterialLot(bytes: Buffer, workspaceId: string, recordedTime: string): DomainRecord {
  const parsed = JSON.parse(bytes.toString("utf8")) as {
    lotId?: string
    unit?: string | null
    quantity?: number | null
    presence?: Presence
  }
  const presence = parsed.presence ?? "unknown"
  return {
    contract: DOMAIN_CONTRACT,
    kind: "lot",
    id: String(parsed.lotId ?? ""),
    workspaceId,
    validTime: null,
    recordedTime,
    presence,
    unit: parsed.unit ?? null,
    quantity: presence === "observed" ? parsed.quantity ?? null : null,
    provenance: { inputDigests: [], parentIds: [] },
    admission: "UNADMITTED",
    synthetic: true,
    scientificAuthority: false,
    body: { source: "materials-adapter" },
  }
}
