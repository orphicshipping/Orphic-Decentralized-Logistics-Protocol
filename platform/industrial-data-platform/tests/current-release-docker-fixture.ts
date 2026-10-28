import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"

const CAPACITY_RESERVE_BYTES = 512 * 1024 * 1024
export function calculateDockerFixtureCapacity(availableBytes: number, peakCopies: readonly { sizeBytes: number; copies: number }[]) {
  assert.ok(Number.isSafeInteger(availableBytes) && availableBytes >= 0, "Docker available capacity must be a nonnegative safe byte count.")
  assert.ok(peakCopies.length > 0, "Docker capacity requires a nonempty peak copy inventory.")
  let estimated = BigInt(0)
  for (const { sizeBytes, copies } of peakCopies) {
    assert.ok(Number.isSafeInteger(sizeBytes) && sizeBytes > 0, "Docker image size must be a positive safe byte count.")
    assert.ok(Number.isSafeInteger(copies) && copies > 0 && copies <= 256, "Docker peak copy counts must be positive bounded integers.")
    estimated += BigInt(sizeBytes) * BigInt(copies)
  }
  const required = (estimated * BigInt(14) + BigInt(9)) / BigInt(10) + BigInt(CAPACITY_RESERVE_BYTES)
  assert.ok(required <= BigInt(Number.MAX_SAFE_INTEGER), "Docker capacity estimate exceeds its safe byte bound.")
  assert.ok(BigInt(availableBytes) >= required, "Insufficient Docker root capacity for peak fixture copies plus 1.4 factor and 512 MiB reserve; fixture creation withheld.")
  return { availableBytes, estimatedContainerCopiesBytes: Number(estimated), requiredBytes: Number(required), safetyFactor: 1.4, reserveBytes: CAPACITY_RESERVE_BYTES }
}

/** Read-only local storage/image inspection precedes every container or network
 * creation. Full image copies conservatively cover VFS and other drivers. */
export function preflightDockerFixtureCapacity(docker: (args: string[]) => string, images: Readonly<Record<string, string>>, peakCopies: Readonly<Record<string, number>>) {
  const storage = JSON.parse(docker(["info", "--format", '{"driver":{{json .Driver}},"root":{{json .DockerRootDir}}}'])) as { driver: string; root: string }
  assert.ok(typeof storage.driver === "string" && /^[a-z0-9][a-z0-9._-]{0,63}$/.test(storage.driver), "Docker storage driver is missing or invalid.")
  assert.ok(typeof storage.root === "string" && path.isAbsolute(storage.root), "Docker root directory must be absolute.")
  const inventory = Object.fromEntries(Object.entries(peakCopies).map(([role, copies]) => {
    const image = images[role]
    assert.ok(typeof image === "string" && /^sha256:[a-f0-9]{64}$/.test(image), "Capacity inspection requires a selected immutable release image.")
    const inspected = JSON.parse(docker(["image", "inspect", image, "--format", '{"id":{{json .Id}},"size":{{json .Size}}}'])) as { id: string; size: number }
    assert.equal(inspected.id, image, "Capacity inspection must use the exact selected release image.")
    return [role, { image, sizeBytes: inspected.size, copies }]
  }))
  const filesystem = fs.statfsSync(storage.root), capacity = calculateDockerFixtureCapacity(filesystem.bavail * filesystem.bsize, Object.values(inventory))
  return { scope: "peak-concurrent-fixture-full-image-copies", driver: storage.driver, ...capacity, images: inventory }
}

/** Host SDKs reach only the owned server's published loopback socket; container
 * clients use their own private network alias instead of a host bridge route. */
export function loopbackObjectEndpoint(bindings: readonly { HostIp: string; HostPort: string }[] | null | undefined): string {
  assert.equal(bindings?.length, 1, "The owned object service must have one published socket.")
  const binding = bindings![0]
  assert.equal(binding.HostIp, "127.0.0.1", "The owned object socket must bind only loopback.")
  assert.match(binding.HostPort, /^[1-9][0-9]{0,4}$/)
  assert.ok(Number(binding.HostPort) <= 65535, "The owned object socket must have a valid ephemeral port.")
  return `http://127.0.0.1:${binding.HostPort}`
}

/** Keep ordinary test discovery independent of generated release artifacts. */
export async function loadCurrentDockerRelease(enabled: boolean, backend = process.cwd()) {
  if (!enabled) return null
  const [{ readCompleteReleaseLock }, { captureCleanReleaseSource, assertReleaseSourceUnchanged }] = await Promise.all([
    import("../src/pilot/release-lock-file"), import("../src/pilot/release-source"),
  ])
  backend = fs.realpathSync(backend)
  const source = captureCleanReleaseSource(backend), release = readCompleteReleaseLock(backend)
  assert.equal(release.lock.source.commit, source.commit, "The harness and complete release lock must name the same clean source commit.")
  const validate = () => {
    assertReleaseSourceUnchanged(source)
    assert.equal(readCompleteReleaseLock(backend).sha256, release.sha256, "The selected complete release lock changed during qualification.")
  }
  return { ...release, source, backend, validate }
}

/** A real detached checkout preserves the selected source identity; no lock is
 * rewritten to bless a synthetic commit, script mirror or Compose dispatcher. */
export function checkoutCurrentDockerRelease(release: NonNullable<Awaited<ReturnType<typeof loadCurrentDockerRelease>>>, destination: string) {
  release.validate()
  const env = { ...process.env }
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES"]) delete env[key]
  const git = (args: string[]) => execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })
  git(["clone", "--local", "--no-hardlinks", "--no-checkout", "--", release.source.root, destination])
  git(["-C", destination, "checkout", "--detach", release.source.commit])
  const result = path.join(destination, path.relative(release.source.root, release.backend))
  fs.symlinkSync(fs.realpathSync(path.join(release.backend, "node_modules")), path.join(result, "node_modules"), "dir")
  release.validate()
  return result
}

/** Read the actual backup producer's SQL rather than maintaining a second
 * checkpoint shape or claiming zero counts for retained database contents. */
export function currentBackupCheckpointSql(script: string): string {
  const match = /^checkpoint_sql="\n([\s\S]*?)"\n\ncapture_checkpoint\(\)/m.exec(script)
  if (!match || /[`$]/.test(match[1])) throw new Error("The backup checkpoint must remain a literal, inspectable SQL assignment.")
  const sql = match[1].replace(/\\(["\\\n])/g, "$1")
  if (!/^WITH\s/.test(sql) || !/FROM job_state[\s\S]*;\s*$/.test(sql)) throw new Error("The current backup checkpoint SQL is missing.")
  return sql
}
