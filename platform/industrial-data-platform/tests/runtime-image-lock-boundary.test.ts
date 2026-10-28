import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { createCompleteReleaseLock, RELEASE_CONFIGURATION_FILES } from "../src/pilot/release-inventory"
import { RELEASE_IMAGE_NAMES } from "../src/pilot/release-image-map"

const sourceRoot = fileURLToPath(new URL("../", import.meta.url))
const loader = fs.realpathSync(path.join(sourceRoot, "node_modules/tsx/dist/loader.mjs"))
const retainedInputs = [
  "package.json", "tsconfig.json", "scripts/rehearse-pilot-images.ts",
  "src/pilot/release-readiness.ts", "src/pilot/release-source.ts", "src/pilot/release-artifacts.ts",
  "src/pilot/local-docker.ts", "src/pilot/strict-json.ts", "src/scaling/contracts.ts",
  "src/pilot/release-lock-file.ts", "src/pilot/release-image-map.ts", "src/pilot/release-inventory.ts", "src/foundation/canonical.ts",
]

function fixture() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "runtime-lock-boundary-"))
  const repository = path.join(directory, "repo"), root = path.join(repository, "platform/industrial-data-platform"), bin = path.join(directory, "bin")
  fs.mkdirSync(root, { recursive: true }); fs.mkdirSync(bin)
  const env = { ...process.env }
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES"]) delete env[key]
  const git = (...args: string[]) => execFileSync("git", ["-C", repository, "-c", "core.hooksPath=/dev/null", "-c", "user.name=Local runtime boundary", "-c", "user.email=fixture@example.invalid", ...args], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim()
  git("init", "--initial-branch=main")
  fs.writeFileSync(path.join(repository, ".gitignore"), "/platform/industrial-data-platform/deploy/pilot/image-lock.json\n/platform/industrial-data-platform/deploy/pilot/reports/\n")
  for (const relative of retainedInputs) {
    const target = path.join(root, relative); fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.copyFileSync(path.join(sourceRoot, relative), target)
  }
  git("add", "."); git("commit", "--no-gpg-sign", "-m", "Retain actual runtime qualification CLI and host helpers")
  const images = Object.fromEntries(RELEASE_IMAGE_NAMES.map((name, index) => [name, `sha256:${(index + 1).toString(16).padStart(64, "0")}`]))
  const lock = createCompleteReleaseLock({ release: "local-boundary", commit: git("rev-parse", "HEAD"), images, configurationFiles: Object.fromEntries(RELEASE_CONFIGURATION_FILES.map(file => [file, "d".repeat(64)])) })
  const lockFile = path.join(root, "deploy/pilot/image-lock.json"); fs.mkdirSync(path.dirname(lockFile), { recursive: true })
  const marker = path.join(directory, "docker-calls.jsonl"), output = path.join(directory, "receipt.json")
  // This executable only records arguments and synthetic inspection replies.
  // No branch delegates to Docker or creates any container or external service.
  fs.writeFileSync(path.join(bin, "docker"), `#!${process.execPath}\nconst fs=require("node:fs");
const args=process.argv.slice(2);
fs.appendFileSync(process.env.RUNTIME_LOCK_MARKER,JSON.stringify({args,host:process.env.DOCKER_HOST??null,context:process.env.DOCKER_CONTEXT??null})+"\\n",{mode:0o600});
if(args[0]!=="--host=unix:///var/run/docker.sock")process.exit(90);
if(args[1]!=="image"||args[2]!=="inspect")process.exit(91);
const image=args[args.length-1];console.log(image===process.env.RUNTIME_LOCK_MISMATCH_ID?"sha256:"+"f".repeat(64):image);
`, { mode: 0o700 })
  const run = (mismatch = "") => {
    fs.writeFileSync(lockFile, `${JSON.stringify(lock)}\n`, { mode: 0o600 })
    assert.equal(git("status", "--porcelain"), "", "The real CLI must receive a clean source-bound fixture.")
    return spawnSync(process.execPath, ["--import", loader, path.join(root, "scripts/rehearse-pilot-images.ts"), output], {
      cwd: root, env: { ...env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, RUNTIME_LOCK_MARKER: marker, RUNTIME_LOCK_MISMATCH_ID: mismatch, DOCKER_HOST: "tcp://foreign.invalid:2376", DOCKER_CONTEXT: "foreign" },
      encoding: "utf8", timeout: 30_000,
    })
  }
  const calls = (): Array<{ args: string[]; host: string | null; context: string | null }> => fs.existsSync(marker) ? fs.readFileSync(marker, "utf8").trim().split("\n").map(line => JSON.parse(line)) : []
  return { directory, root, lock, marker, output, run, calls, close: () => fs.rmSync(directory, { recursive: true, force: true }) }
}

test("the actual runtime CLI rejects mutable, option and incomplete infrastructure IDs before any Docker invocation", () => {
  const cases: Array<[string, (images: Record<string, string>) => void]> = [
    ["mutable worker", images => { images.node = "node:latest" }],
    ["Docker option injection", images => { images.node = "--privileged" }],
    ["mutable gateway", images => { images.gateway = "gateway:latest" }],
    ["missing gateway", images => { delete images.gateway }],
    ["zero gateway", images => { images.gateway = `sha256:${"0".repeat(64)}` }],
    ["missing object store", images => { delete images.object }],
    ["mutable postgres", images => { images.postgres = "postgres:latest" }],
  ]
  for (const [name, mutate] of cases) {
    const f = fixture()
    try {
      mutate(f.lock.images)
      const result = f.run()
      assert.equal(result.error, undefined, name)
      assert.notEqual(result.status, 0, name)
      assert.match(result.stderr, /Invalid immutable release image ID:|Unexpected or missing release image role/, name)
      assert.deepEqual(f.calls(), [], `${name} must be refused before inspection or execution.`)
      assert.equal(fs.existsSync(f.output), false, "Invalid locks must not produce passed runtime receipts.")
    } finally { f.close() }
  }
})

test("all physical IDs are inspected locally before any runtime run, and an infrastructure mismatch blocks publication", () => {
  const f = fixture()
  try {
    const result = f.run(f.lock.images.redis)
    assert.equal(result.error, undefined)
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /mismatched physical release image: redis/)
    const calls = f.calls()
    assert.equal(calls.length, 11, "The valid-syntax control must reach every real CLI inspection boundary.")
    assert.deepEqual(calls.map(call => call.args.at(-1)), Object.values(f.lock.images))
    for (const call of calls) {
      assert.deepEqual(call.args.slice(0, 5), ["--host=unix:///var/run/docker.sock", "image", "inspect", "--format", "{{.Id}}"])
      assert.equal(call.host, null); assert.equal(call.context, null)
      assert.equal(call.args.includes("run"), false)
    }
    assert.equal(fs.existsSync(f.output), false)
  } finally { f.close() }
})
