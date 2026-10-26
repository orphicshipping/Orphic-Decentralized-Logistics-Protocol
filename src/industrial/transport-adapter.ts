import { DOMAIN_CONTRACT, type DomainRecord, type Presence } from "./domain"

/** Transport reading of the same lot payload. It does not import the materials adapter. */

export function readConsignment(bytes: Buffer, workspaceId: string, recordedTime: string): DomainRecord {
  const parsed = JSON.parse(bytes.toString("utf8")) as {
    lotId?: string
    consignmentId?: string
    unit?: string | null
    quantity?: number | null
    presence?: Presence
    mode?: string
  }
  const presence = parsed.presence ?? "unknown"
  return {
    contract: DOMAIN_CONTRACT,
    kind: "consignment",
    id: String(parsed.consignmentId ?? ""),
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
    body: { lotId: parsed.lotId ?? null, mode: parsed.mode ?? null, source: "transport-adapter" },
  }
}
