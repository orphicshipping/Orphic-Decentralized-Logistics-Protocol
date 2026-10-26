import fs from "node:fs"
import path from "node:path"

import { FoundationError, hashCanonical } from "./canonical"

export const DIVERGED_OWNER_FILES = [
  "owners/ncp/runtime-catalog.json",
  "owners/ncp/method-allowlist.json",
  "owners/retrieval/semantic-dependency.json",
  "owners/backbone/publisher-adapter.json",
] as const

export const MATCHING_OWNER_FILES = [
  "owners/ncp/qualification-method.json",
  "owners/ncp/qualification-runtime.json",
] as const

export const BLOCKED_PROFILES = {
  "profile.unpinned-scientific-runtime": {
    ownerFiles: [
      "owners/ncp/runtime-catalog.json",
      "owners/ncp/method-allowlist.json",
    ],
    reason:
      "The scientific runtime catalog and method allowlist changed after their approval pins. The pins were not refreshed.",
  },
  "profile.publisher-execution": {
    ownerFiles: ["owners/backbone/publisher-adapter.json"],
    reason:
      "Publisher execution stays blocked. The backbone refuses publisher records pending an adapter.",
  },
  "profile.semantic-retrieval": {
    ownerFiles: ["owners/retrieval/semantic-dependency.json"],
    reason:
      "Semantic retrieval stays off the critical path. Its owner pin was not refreshed.",
  },
} as const

export const ENABLED_PROFILE = {
  id: "profile.pinned-spec-extract",
  methodFile: "owners/ncp/qualification-method.json",
  runtimeFile: "owners/ncp/qualification-runtime.json",
} as const

export type OwnerFile = {
  id: string
  approvalPin: { algorithm: "sha256"; hash: string; pinnedAt: string }
  body: Record<string, unknown>
}

export function readOwner(repoRoot: string, relativePath: string): OwnerFile {
  const file = path.join(repoRoot, relativePath)
  if (!fs.existsSync(file)) {
    throw new FoundationError(
      "owner-missing",
      `Owner file ${relativePath} is not in the delivery.`,
    )
  }
  return JSON.parse(fs.readFileSync(file, "utf8")) as OwnerFile
}

export function ownerBodyHash(owner: OwnerFile): string {
  return hashCanonical(owner.body)
}

export type OwnerReview = {
  path: string
  id: string
  pinHash: string
  bodyHash: string
  pinMatchesBody: boolean
  pinRefreshed: false
  hold: boolean
}

export function reviewOwnerFiles(repoRoot: string): OwnerReview[] {
  return DIVERGED_OWNER_FILES.map((relativePath) => {
    const owner = readOwner(repoRoot, relativePath)
    const bodyHash = ownerBodyHash(owner)
    const pinMatchesBody = owner.approvalPin.hash === bodyHash
    return {
      path: relativePath,
      id: owner.id,
      pinHash: owner.approvalPin.hash,
      bodyHash,
      pinMatchesBody,
      pinRefreshed: false,
      hold: !pinMatchesBody,
    }
  })
}

export function matchingPin(repoRoot: string, relativePath: string): OwnerFile {
  const owner = readOwner(repoRoot, relativePath)
  if (owner.approvalPin.hash !== ownerBodyHash(owner)) {
    throw new FoundationError(
      "hold",
      `${relativePath} approval pin does not match the current body. It will not be refreshed automatically.`,
      409,
    )
  }
  return owner
}

export function semanticRetrieve(): never {
  throw new FoundationError(
    "hold",
    "Semantic retrieval is not a critical dependency and is not on this path.",
    409,
  )
}
