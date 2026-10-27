import fs from "node:fs"
import path from "node:path"

import { FoundationError, canonical, hashCanonical } from "../foundation/canonical"

export const READ_SURFACES = ["api", "ui", "export", "dossier", "graph", "object", "mcp"] as const
export type ReadSurface = (typeof READ_SURFACES)[number]

export type ReadGrant = {
  id: string
  tenantId: string
  subject: string
  surfaces: ReadSurface[]
  purposes: string[]
  resourcePrefixes: string[]
  issuedAt: string
  expiresAt: string
  revokedAt: string | null
  evidenceDigest: string
}

export type ReadRequest = {
  tenantId: string
  subject: string
  surface: ReadSurface
  purpose: string
  resource: string
  at: string
}

export type ReadDecision = {
  contract: "governance.read-decision.v1"
  decision: "ALLOWED" | "DENIED"
  code: "GRANT_MATCHED" | "TENANT_MISMATCH" | "GRANT_MISSING" | "REQUEST_INVALID"
  grantId: string | null
  requestDigest: string
}

export type ReadReceipt = ReadRequest & {
  contract: "governance.read-receipt.v1"
  seq: number
  previousHash: string
  decision: ReadDecision["decision"]
  decisionCode: ReadDecision["code"]
  grantId: string | null
  resultDigest: string | null
  resultCount: number | null
  receiptHash: string
}

export function decideRead(request: ReadRequest, sessionTenantId: string, grants: ReadGrant[]): ReadDecision {
  const requestDigest = hashCanonical(request)
  if (!validRequest(request)) return { contract: "governance.read-decision.v1", decision: "DENIED", code: "REQUEST_INVALID", grantId: null, requestDigest }
  if (request.tenantId !== sessionTenantId) return { contract: "governance.read-decision.v1", decision: "DENIED", code: "TENANT_MISMATCH", grantId: null, requestDigest }
  const at = Date.parse(request.at)
  const matching = grants
    .filter((grant) => validGrant(grant))
    .filter((grant) => grant.tenantId === request.tenantId && grant.subject === request.subject)
    .filter((grant) => grant.surfaces.includes(request.surface) && grant.purposes.includes(request.purpose))
    .filter((grant) => grant.resourcePrefixes.some((prefix) => request.resource === prefix || request.resource.startsWith(`${prefix}/`)))
    .filter((grant) => Date.parse(grant.issuedAt) <= at && Date.parse(grant.expiresAt) > at)
    .filter((grant) => grant.revokedAt == null || Date.parse(grant.revokedAt) > at)
    .sort((a, b) => a.id.localeCompare(b.id))
  const grant = matching[0]
  return grant
    ? { contract: "governance.read-decision.v1", decision: "ALLOWED", code: "GRANT_MATCHED", grantId: grant.id, requestDigest }
    : { contract: "governance.read-decision.v1", decision: "DENIED", code: "GRANT_MISSING", grantId: null, requestDigest }
}

export class ReadReceiptStore {
  constructor(readonly root: string) {
    fs.mkdirSync(root, { recursive: true })
  }

  read(): ReadReceipt[] {
    const file = this.file()
    if (!fs.existsSync(file)) return []
    const source = fs.readFileSync(file, "utf8")
    if (!source.trim()) return []
    const receipts = source.trimEnd().split("\n").map((line) => JSON.parse(line) as ReadReceipt)
    let previousHash = "0".repeat(64)
    for (let index = 0; index < receipts.length; index += 1) {
      const receipt = receipts[index]
      if (receipt.seq !== index + 1 || receipt.previousHash !== previousHash || receipt.receiptHash !== receiptDigest(receipt)) {
        throw new FoundationError("read-receipt-chain", `Read receipt chain is invalid at sequence ${index + 1}.`, 409)
      }
      previousHash = receipt.receiptHash
    }
    return receipts
  }

  append(input: { request: ReadRequest; decision: ReadDecision; result: unknown | null; resultCount: number | null }): ReadReceipt {
    const prior = this.read()
    const base = {
      contract: "governance.read-receipt.v1" as const,
      seq: prior.length + 1,
      previousHash: prior.at(-1)?.receiptHash ?? "0".repeat(64),
      ...input.request,
      decision: input.decision.decision,
      decisionCode: input.decision.code,
      grantId: input.decision.grantId,
      resultDigest: input.result == null ? null : hashCanonical(input.result),
      resultCount: input.resultCount,
    }
    const receipt = { ...base, receiptHash: hashCanonical(base) }
    fs.appendFileSync(this.file(), `${canonical(receipt)}\n`, { encoding: "utf8", flag: "a" })
    return receipt
  }

  private file(): string {
    return path.join(this.root, "read-receipts.jsonl")
  }
}

function receiptDigest(receipt: ReadReceipt): string {
  return hashCanonical({
    contract: receipt.contract,
    seq: receipt.seq,
    previousHash: receipt.previousHash,
    tenantId: receipt.tenantId,
    subject: receipt.subject,
    surface: receipt.surface,
    purpose: receipt.purpose,
    resource: receipt.resource,
    at: receipt.at,
    decision: receipt.decision,
    decisionCode: receipt.decisionCode,
    grantId: receipt.grantId,
    resultDigest: receipt.resultDigest,
    resultCount: receipt.resultCount,
  })
}

function validRequest(request: ReadRequest): boolean {
  return bounded(request.tenantId, 128) && bounded(request.subject, 256) && READ_SURFACES.includes(request.surface)
    && bounded(request.purpose, 256) && bounded(request.resource, 1024) && Number.isFinite(Date.parse(request.at))
}

function validGrant(grant: ReadGrant): boolean {
  return bounded(grant.id, 256) && bounded(grant.tenantId, 128) && bounded(grant.subject, 256)
    && grant.surfaces.length > 0 && grant.surfaces.every((surface) => READ_SURFACES.includes(surface))
    && grant.purposes.length > 0 && grant.purposes.every((purpose) => bounded(purpose, 256))
    && grant.resourcePrefixes.length > 0 && grant.resourcePrefixes.every((resource) => bounded(resource, 1024))
    && Number.isFinite(Date.parse(grant.issuedAt)) && Number.isFinite(Date.parse(grant.expiresAt))
    && Date.parse(grant.issuedAt) < Date.parse(grant.expiresAt)
    && (grant.revokedAt == null || Number.isFinite(Date.parse(grant.revokedAt)))
    && /^[a-f0-9]{64}$/i.test(grant.evidenceDigest)
}

function bounded(value: string, maximum: number): boolean {
  return typeof value === "string" && value.trim() === value && value.length > 0 && value.length <= maximum
}
