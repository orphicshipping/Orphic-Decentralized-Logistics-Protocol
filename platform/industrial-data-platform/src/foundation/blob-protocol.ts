import fs from "node:fs"
import path from "node:path"

import { FoundationError } from "./canonical"
import type { Journal } from "./journal"

/**
 * Blob and journal protocol on the existing ledger.
 * PostgreSQL is not involved. Acknowledgement happens only after the journal append.
 */

type Reference = {
  idempotencyKey: string
  hash: string
  outbox: "unpublished" | "published"
}

export class BlobProtocol {
  constructor(private readonly journal: Journal, private readonly at: string) {}

  stage(bytes: Buffer): { hash: string; referenced: false } {
    return { hash: this.journal.putBlob(bytes), referenced: false }
  }

  commit(hash: string, idempotencyKey: string): { duplicate: boolean; reference: Reference } {
    const prior = this.reference(idempotencyKey)
    if (prior) {
      if (prior.hash !== hash) throw new FoundationError("idempotency", "The same key names different bytes.")
      return { duplicate: true, reference: prior }
    }
    try {
      this.journal.getBlob(hash)
    } catch {
      throw new FoundationError("blob-missing", "A reference requires the retained blob. The missing blob is not invented.")
    }
    this.journal.append("blob.referenced", { idempotencyKey, hash, outbox: "unpublished" }, this.at)
    return { duplicate: false, reference: { idempotencyKey, hash, outbox: "unpublished" } }
  }

  acknowledge(idempotencyKey: string): Reference {
    const reference = this.reference(idempotencyKey)
    if (!reference) throw new FoundationError("blob-missing", "Nothing is acknowledged before the journal records the reference.")
    return reference
  }

  publish(idempotencyKey: string): { duplicate: boolean; reference: Reference } {
    const reference = this.acknowledge(idempotencyKey)
    if (reference.outbox === "published") return { duplicate: true, reference }
    this.journal.append("blob.published", { idempotencyKey, hash: reference.hash, outbox: "published" }, this.at)
    return { duplicate: false, reference: { ...reference, outbox: "published" } }
  }

  orphans(): string[] {
    const referenced = new Set(this.references().map((item) => item.hash))
    const directory = path.join(this.journal.root, "blobs")
    if (!fs.existsSync(directory)) return []
    return fs.readdirSync(directory).filter((hash) => !referenced.has(hash))
  }

  missingReferences(): string[] {
    return this.references().filter((item) => {
      const file = path.join(this.journal.root, "blobs", item.hash)
      return !fs.existsSync(file)
    }).map((item) => item.hash)
  }

  private references(): Reference[] {
    const latest = new Map<string, Reference>()
    for (const event of this.journal.read()) {
      if (event.type !== "blob.referenced" && event.type !== "blob.published") continue
      const body = event.body as { idempotencyKey?: string; hash?: string; outbox?: "unpublished" | "published" }
      if (!body.idempotencyKey || !body.hash || !body.outbox) continue
      latest.set(body.idempotencyKey, { idempotencyKey: body.idempotencyKey, hash: body.hash, outbox: body.outbox })
    }
    return [...latest.values()]
  }

  private reference(idempotencyKey: string): Reference | null {
    return this.references().find((item) => item.idempotencyKey === idempotencyKey) ?? null
  }
}
