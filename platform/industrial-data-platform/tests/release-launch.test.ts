import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { prepareSealedReleaseInvocation, validateComposeInvocation, verifyExistingProjectImages } from "../src/pilot/release-launch"
import { createCompleteReleaseLock, RELEASE_CONFIGURATION_FILES } from "../src/pilot/release-inventory"
import { RELEASE_IMAGE_ENV, RELEASE_IMAGE_NAMES, RELEASE_SERVICES } from "../src/pilot/release-image-map"
import { renderReleaseImageEnvironment, renderReleaseOverlay } from "../src/pilot/release-readiness"

const hash = (text: string) => createHash("sha256").update(text).digest("hex")
function fixture() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "sealed-release-test-")), repository = path.join(directory, "repo"), backend = path.join(repository, "platform/industrial-data-platform"), deployment = path.join(backend, "deploy/pilot"), bin = path.join(directory, "bin")
  fs.mkdirSync(deployment, { recursive: true }); fs.mkdirSync(bin)
  const environment = { ...process.env }
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES"]) delete environment[key]
  const git = (...args: string[]) => execFileSync("git", ["-C", repository, "-c", "core.hooksPath=/dev/null", "-c", "user.name=Release fixture", "-c", "user.email=fixture@example.invalid", ...args], { env: environment, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim()
  git("init", "--initial-branch=main")
  fs.writeFileSync(path.join(repository, ".gitignore"), "/platform/industrial-data-platform/deploy/pilot/.env.pilot\n/platform/industrial-data-platform/deploy/pilot/.image-digests.env\n/platform/industrial-data-platform/deploy/pilot/compose.images.yml\n/platform/industrial-data-platform/deploy/pilot/image-lock.json\n")
  const files: Record<string, string> = {}
  for (const relative of RELEASE_CONFIGURATION_FILES) {
    const file = path.join(repository, relative), content = `# ${relative}\n`
    fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, content); files[relative] = hash(content)
  }
  git("add", "."); git("commit", "--no-gpg-sign", "-m", "Retain synthetic configuration boundary fixture")
  const images = Object.fromEntries(RELEASE_IMAGE_NAMES.map((role, index) => [role, `sha256:${(index + 1).toString(16).padStart(64, "0")}`]))
  const lock = createCompleteReleaseLock({ release: "fixture", commit: git("rev-parse", "HEAD"), images, configurationFiles: files })
  fs.writeFileSync(path.join(deployment, "image-lock.json"), JSON.stringify(lock), { mode: 0o600 })
  fs.writeFileSync(path.join(deployment, ".image-digests.env"), renderReleaseImageEnvironment(images), { mode: 0o600 })
  fs.writeFileSync(path.join(deployment, "compose.images.yml"), renderReleaseOverlay(images), { mode: 0o600 })
  fs.writeFileSync(path.join(deployment, ".env.pilot"), "SYNTHETIC_PRIVATE=must-not-enter-evidence\n", { mode: 0o600 })
  const resolved = { services: Object.fromEntries(Object.entries(RELEASE_SERVICES).map(([service, role]) => [service, { image: images[role], environment: { SYNTHETIC_PRIVATE: "must-not-enter-evidence" } }])) }, config = path.join(directory, "config.json"), marker = path.join(directory, "calls.jsonl"), containers = path.join(directory, "containers.json")
  fs.writeFileSync(config, JSON.stringify(resolved)); fs.writeFileSync(containers, "[]")
  // The stub records command/inspection boundaries; it never delegates to
  // Docker, mounts a socket, starts containers or supplies runtime evidence.
  fs.writeFileSync(path.join(bin, "docker"), `#!${process.execPath}\nconst fs=require('node:fs'),a=process.argv.slice(2);fs.appendFileSync(process.env.SEALED_MARKER,JSON.stringify({args:a,host:process.env.DOCKER_HOST??null,context:process.env.DOCKER_CONTEXT??null,node:process.env.PILOT_NODE_IMAGE_DIGEST})+'\\n');if(a[0]!=='--host=unix:///var/run/docker.sock')process.exit(91);if(a.includes('config'))process.stdout.write(fs.readFileSync(process.env.SEALED_CONFIG));else if(a[1]==='ps')process.stdout.write(JSON.parse(fs.readFileSync(process.env.SEALED_CONTAINERS)).length?'abcdef123456\\n':'');else if(a[1]==='container')process.stdout.write(fs.readFileSync(process.env.SEALED_CONTAINERS));else process.exit(92);\n`, { mode: 0o700 })
  const original = { ...process.env }
  const activate = () => Object.assign(process.env, { PATH: `${bin}${path.delimiter}${original.PATH}`, SEALED_MARKER: marker, SEALED_CONFIG: config, SEALED_CONTAINERS: containers, DOCKER_HOST: "tcp://foreign.invalid:2376", DOCKER_CONTEXT: "foreign", PILOT_NODE_IMAGE_DIGEST: "node:latest", PILOT_JULIA_GUARDIAN_CONTEXT: "/arbitrary/guardian", PILOT_JULIA_GUARDIAN_SHA256: "f".repeat(64), COMPOSE_PROFILES: "setup,recovery", COMPOSE_FILE: "/tmp/foreign.yml", COMPOSE_ENV_FILES: "/tmp/foreign.env", COMPOSE_PROJECT_NAME: "foreign" })
  const restore = () => { for (const key of Object.keys(process.env)) if (!(key in original)) delete process.env[key]; Object.assign(process.env, original) }
  const calls = () => fs.existsSync(marker) ? fs.readFileSync(marker, "utf8").trim().split("\n").map(line => JSON.parse(line)) as { args: string[]; host: string | null; context: string | null; node: string }[] : []
  return { directory, backend, deployment, lock, config, resolved, containers, activate, restore, calls, close: () => { restore(); fs.rmSync(directory, { recursive: true, force: true }) } }
}

test("sealed launch checks every inactive service and overrides inherited image/context selectors without exposing operator values", () => {
  const f = fixture()
  try {
    f.activate()
    const prepared = prepareSealedReleaseInvocation(f.backend, "orphic-test", ["local-object-storage"], ["up", "-d"])
    assert.equal(prepared.evidence.serviceCount, Object.keys(RELEASE_SERVICES).length)
    assert.equal(JSON.stringify(prepared.evidence).includes("must-not-enter-evidence"), false)
    for (const role of RELEASE_IMAGE_NAMES) assert.equal(prepared.environment[RELEASE_IMAGE_ENV[role]], f.lock.images[role])
    assert.equal(prepared.environment.COMPOSE_PROFILES, "")
    assert.equal(prepared.environment.PILOT_JULIA_GUARDIAN_CONTEXT, f.deployment)
    assert.equal(prepared.environment.PILOT_JULIA_GUARDIAN_SHA256, "unprepared")
    for (const key of ["COMPOSE_FILE", "COMPOSE_ENV_FILES", "COMPOSE_PROJECT_NAME"]) assert.equal(prepared.environment[key], undefined)
    assert.deepEqual(prepared.args.slice(-6), ["local-object-storage", "up", "--no-build", "--pull", "never", "-d"])
    assert.equal(f.calls().length, 1)
    const call = f.calls()[0]
    assert.equal(call.host, null); assert.equal(call.context, null); assert.equal(call.node, f.lock.images.node)
    assert.deepEqual(call.args.slice(-5), ["--profile", "*", "config", "--format", "json"])
    prepared.validate()
    fs.appendFileSync(path.join(f.deployment, ".env.pilot"), "OTHER=changed\n")
    assert.throws(prepared.validate, /changed during preflight/)
  } finally { f.close() }
})

test("all service images and build:null overlays are required in effective configuration", () => {
  const f = fixture()
  try {
    f.activate()
    for (const service of Object.keys(RELEASE_SERVICES)) {
      const malformed = structuredClone(f.resolved)
      malformed.services[service].image = "unreviewed:latest"
      fs.writeFileSync(f.config, JSON.stringify(malformed))
      assert.throws(() => prepareSealedReleaseInvocation(f.backend, "orphic-test", [], ["ps"]), /Unsealed image/)
    }
    fs.writeFileSync(f.config, JSON.stringify({ ...f.resolved, services: { ...f.resolved.services, app: { ...f.resolved.services.app, build: { context: "/arbitrary" } } } }))
    assert.throws(() => prepareSealedReleaseInvocation(f.backend, "orphic-test", [], ["ps"]), /Unsealed image/)
  } finally { f.close() }
})

test("historical default projects, profile/configuration/build overrides and unsafe generated files refuse before Docker", () => {
  for (const [project, profiles, command] of [
    ["industrial-data-platform-pilot", [], ["up"]], ["../other", [], ["ps"]], ["safe", ["unknown"], ["up"]],
    ["safe", [], ["build"]], ["safe", [], ["up", "--build"]], ["safe", [], ["up", "--file=/tmp/override"]], ["safe", [], ["run", "-pother", "app"]],
  ] as [string, string[], string[]][]) assert.throws(() => validateComposeInvocation(project, profiles, command))
  const f = fixture()
  try {
    f.activate()
    const generated = path.join(f.deployment, ".image-digests.env"), moved = path.join(f.directory, "external.env")
    fs.renameSync(generated, moved); fs.symlinkSync(moved, generated)
    assert.throws(() => prepareSealedReleaseInvocation(f.backend, "orphic-test", [], ["ps"]), /linked/)
    assert.deepEqual(f.calls(), [])
  } finally { f.close() }
})

test("maintenance verifies the existing project's physical container images rather than trusting Compose text", () => {
  const f = fixture()
  try {
    f.activate()
    verifyExistingProjectImages("orphic-test", f.lock)
    const container = { Image: f.lock.images.postgres, Config: { Labels: { "com.docker.compose.project": "orphic-test", "com.docker.compose.service": "postgres" } } }
    fs.writeFileSync(f.containers, JSON.stringify([container])); verifyExistingProjectImages("orphic-test", f.lock)
    fs.writeFileSync(f.containers, JSON.stringify([{ ...container, Image: f.lock.images.node }]))
    assert.throws(() => verifyExistingProjectImages("orphic-test", f.lock), /differ from the sealed release/)
    fs.writeFileSync(f.containers, JSON.stringify([{ ...container, Config: { Labels: { ...container.Config.Labels, "com.docker.compose.project": "another" } } }]))
    assert.throws(() => verifyExistingProjectImages("orphic-test", f.lock), /differ from the sealed release/)
  } finally { f.close() }
})
