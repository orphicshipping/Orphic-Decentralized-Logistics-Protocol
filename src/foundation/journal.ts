import fs from "node:fs"
import path from "node:path"

import { FoundationError, canonical, hashCanonical, sha256 } from "./canonical"
import type { JournalEvent } from "./types"

export class Journal {
  private cache: JournalEvent[] | null = null

  constructor(readonly root: string) {
    fs.mkdirSync(this.root, { recursive: true })
    fs.mkdirSync(path.join(this.root, "blobs"), { recursive: true })
  }

  private file(): string {
    return path.join(this.root, "journal.jsonl")
  }

  read(): JournalEvent[] {
    if (this.cache) return this.cache
    const file = this.file()
    if (!fs.existsSync(file)) {
      this.cache = []
      return this.cache
    }
    const text = fs.readFileSync(file, "utf8")
    if (!text.trim()) {
      this.cache = []
      return this.cache
    }
    const events = text
      .trimEnd()
      .split("\n")
      .map((line) => JSON.parse(line) as JournalEvent)
    verifyChain(events)
    this.cache = events
    return events
  }

  append(type: string, body: Record<string, unknown>, at: string): JournalEvent {
    const events = this.read()
    const prev = events.length ? events[events.length - 1].hash : ""
    const seq = events.length + 1
    const snapshot = JSON.parse(canonical(body)) as Record<string, unknown>
    const hash = hashCanonical({ seq, prev, at, type, body: snapshot })
    const event: JournalEvent = { seq, prev, at, type, body: snapshot, hash }
    fs.appendFileSync(this.file(), `${canonical(event)}\n`)
    events.push(event)
    return event
  }

  putBlob(bytes: Buffer): string {
    const hash = sha256(bytes)
    const file = path.join(this.root, "blobs", hash)
    if (!fs.existsSync(file)) fs.writeFileSync(file, bytes)
    const stored = fs.readFileSync(file)
    if (!stored.equals(bytes) || sha256(stored) !== hash) {
      throw new FoundationError(
        "blob-mismatch",
        "Retained bytes do not match the content address.",
      )
    }
    return hash
  }

  getBlob(hash: string): Buffer {
    const file = path.join(this.root, "blobs", hash)
    if (!fs.existsSync(file)) {
      throw new FoundationError("blob-missing", `Blob ${hash} is not retained.`)
    }
    const bytes = fs.readFileSync(file)
    if (sha256(bytes) !== hash) {
      throw new FoundationError(
        "blob-mismatch",
        "Retained bytes do not match the content address.",
      )
    }
    return bytes
  }
}

export function verifyChain(events: JournalEvent[]): void {
  let prev = ""
  for (const event of events) {
    if (event.prev !== prev) {
      throw new FoundationError(
        "journal-torn",
        `Journal prev hash does not match at seq ${event.seq}.`,
      )
    }
    const expected = hashCanonical({
      seq: event.seq,
      prev: event.prev,
      at: event.at,
      type: event.type,
      body: event.body,
    })
    if (expected !== event.hash) {
      throw new FoundationError(
        "journal-hash",
        `Journal hash does not match at seq ${event.seq}.`,
      )
    }
    prev = event.hash
  }
}
