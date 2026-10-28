import fs from "node:fs"
import path from "node:path"
import { createHash } from "node:crypto"
import { captureCleanReleaseSource, assertReleaseSourceUnchanged } from "../src/pilot/release-source"
import { BUILT_IMAGE_NAMES, BUILT_IMAGE_TARGETS, immutableReleaseImageIds, RELEASE_IMAGE_NAMES, type ReleaseImageName } from "../src/pilot/release-image-map"
import { createCompleteReleaseLock, REDIS_SOURCE, RELEASE_CONFIGURATION_FILES } from "../src/pilot/release-inventory"
import { publishGeneratedReleaseBundle } from "../src/pilot/release-bundle"
import { runLocalDocker } from "../src/pilot/local-docker"

const [release] = process.argv.slice(2)
if (process.argv.length !== 3 || !release || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(release) || release.includes("..")) throw new Error("Supply one bounded release name.")
const root = process.cwd(), source = captureCleanReleaseSource(root)
if (!process.env.PILOT_BUILD_SOURCE_COMMIT || process.env.PILOT_BUILD_SOURCE_COMMIT !== source.commit) throw new Error("Source identity changed or is missing after image construction.")
const images: Partial<Record<ReleaseImageName, string>> = {}
for (const role of RELEASE_IMAGE_NAMES) {
  const reference = role === "redis" ? REDIS_SOURCE.reference : `${BUILT_IMAGE_TARGETS[role].tag}:${release}`
  const inspected = JSON.parse(runLocalDocker(["image", "inspect", reference])) as { Id: string; Os: string; Architecture: string; RepoDigests?: string[] }[]
  if (inspected.length !== 1 || inspected[0].Os !== "linux" || inspected[0].Architecture !== "amd64") throw new Error(`Image platform differs from the declared release: ${role}.`)
  if (role === "redis" && !inspected[0].RepoDigests?.some(value => value.endsWith(`@${REDIS_SOURCE.registryDigest}`))) throw new Error("Redis registry content identity differs from the reviewed pin.")
  images[role] = inspected[0].Id
}
const ids = immutableReleaseImageIds(images)
const files = Object.fromEntries(RELEASE_CONFIGURATION_FILES.map(file => [file, createHash("sha256").update(fs.readFileSync(path.join(source.root, file))).digest("hex")]))
const lock = createCompleteReleaseLock({ release, commit: source.commit, images: ids, configurationFiles: files })
assertReleaseSourceUnchanged(source)
publishGeneratedReleaseBundle(root, lock, () => assertReleaseSourceUnchanged(source))
console.log(JSON.stringify({ contract: lock.contract, release, internalBuildImages: BUILT_IMAGE_NAMES.length, artifactRoles: RELEASE_IMAGE_NAMES.length, services: Object.keys(lock.services).length, sourceCommit: source.commit, productionAuthorized: false }))
