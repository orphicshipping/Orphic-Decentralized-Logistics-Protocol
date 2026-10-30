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
const scanner = "aquasec/trivy:0.76.1@sha256:790fd66d1697395d8693d1acaa1ea702406a20f109b6fc7bac8db623eca6c06c"
const scannerId = `sha256:${"f".repeat(64)}`

function fixture() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "scanner-launch-boundary-"))
  const repository = path.join(directory, "repo"), root = path.join(repository, "platform/industrial-data-platform")
  const bin = path.join(directory, "bin"), temporary = path.join(directory, "temporary"), config = path.join(directory, "docker-config")
  for (const name of [root, bin, temporary, config]) fs.mkdirSync(name, { recursive: true, mode: 0o700 })
  const env = { ...process.env }
  for (const key of ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "PILOT_TRIVY_IMAGE", "NODE_OPTIONS"]) delete env[key]
  const git = (...args: string[]) => execFileSync("git", ["-C", repository, "-c", "core.hooksPath=/dev/null", "-c", "user.name=Scanner boundary", "-c", "user.email=fixture@example.invalid", ...args], { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim()
  git("init", "--initial-branch=main")
  fs.writeFileSync(path.join(repository, ".gitignore"), "/platform/industrial-data-platform/deploy/pilot/image-lock.json\n/platform/industrial-data-platform/deploy/pilot/reports/\n")
  for (const relative of ["package.json", "tsconfig.json", "scripts/scan-pilot-images.ts", "src/pilot/release-readiness.ts", "src/pilot/release-source.ts", "src/pilot/release-artifacts.ts", "src/pilot/local-docker.ts", "src/pilot/strict-json.ts", "src/pilot/image-scan-report.ts", "src/pilot/release-lock-file.ts", "src/pilot/release-image-map.ts", "src/pilot/release-inventory.ts", "src/foundation/canonical.ts"]) {
    const target = path.join(root, relative); fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.copyFileSync(path.join(sourceRoot, relative), target)
  }
  git("add", "."); git("commit", "--no-gpg-sign", "-m", "Retain actual scanner CLI and boundary owners")
  const images = Object.fromEntries(RELEASE_IMAGE_NAMES.map((name, i) => [name, `sha256:${(i + 1).toString(16).padStart(64, "0")}`]))
  const lock = createCompleteReleaseLock({ release: "scanner-boundary", commit: git("rev-parse", "HEAD"), images, configurationFiles: Object.fromEntries(RELEASE_CONFIGURATION_FILES.map(file => [file, "d".repeat(64)])) })
  fs.mkdirSync(path.join(root, "deploy/pilot"), { recursive: true })
  fs.writeFileSync(path.join(root, "deploy/pilot/image-lock.json"), `${JSON.stringify(lock)}\n`, { mode: 0o600 })
  const configFile = path.join(config, "config.json"), ca = path.join(directory, "enterprise-ca.pem"), marker = path.join(directory, "calls.jsonl")
  fs.writeFileSync(configFile, JSON.stringify({ proxies: { default: { httpProxy: "http://container-proxy.invalid:8080", httpsProxy: "http://container-proxy.invalid:8080", noProxy: "container.internal" } } }), { mode: 0o600 })
  fs.writeFileSync(ca, "synthetic CA fixture\n", { mode: 0o600 })
  const preload = path.join(directory, "socket-metadata.cjs")
  // Only socket metadata is simulated. No socket is opened and the recording
  // executable below has no path that delegates to Docker or creates services.
  fs.writeFileSync(preload, `const fs=require("node:fs");const stat=fs.statSync;fs.statSync=(file,...args)=>file==="/var/run/docker.sock"?{isSocket:()=>true,uid:process.getuid(),gid:process.getgid(),mode:0o660}:stat(file,...args);`)
  fs.writeFileSync(path.join(bin, "docker"), `#!${process.execPath}\nconst fs=require("node:fs"),path=require("node:path");const args=process.argv.slice(2);
fs.appendFileSync(process.env.SCANNER_MARKER,JSON.stringify({args,host:process.env.DOCKER_HOST??null,context:process.env.DOCKER_CONTEXT??null,config:process.env.DOCKER_CONFIG,configBytes:fs.readFileSync(path.join(process.env.DOCKER_CONFIG,"config.json"),"utf8")})+"\\n",{mode:0o600});
if(args[0]!=="--host=unix:///var/run/docker.sock")process.exit(90);
if(args[1]==="image"&&args[2]==="inspect"){console.log(args.at(-1)===${JSON.stringify(scanner)}?${JSON.stringify(scannerId)}:args.at(-1));process.exit(0)}
if(args.includes("--version")){console.log("Version: 0.76.1");process.exit(0)}
if(args.includes("--download-db-only")){const cache=args.find(x=>x.endsWith(":/cache")).slice(0,-7);fs.mkdirSync(path.join(cache,"db"),{recursive:true});fs.writeFileSync(path.join(cache,"db/metadata.json"),JSON.stringify({Version:2,UpdatedAt:new Date().toISOString(),NextUpdate:new Date(Date.now()+3600000).toISOString()}));fs.writeFileSync(path.join(cache,"db/trivy.db"),"synthetic database");process.exit(0)}
console.error("SCANNER_BOUNDARY_RECORDED_OFFLINE_SCAN");process.exit(86);
`, { mode: 0o700 })
  const run = () => spawnSync(process.execPath, ["--require", preload, "--import", loader, path.join(root, "scripts/scan-pilot-images.ts"), path.join(directory, "receipt.json")], {
    cwd: root, env: { ...env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, TMPDIR: temporary, SCANNER_MARKER: marker, DOCKER_CONFIG: config,
      DOCKER_HOST: "tcp://foreign.invalid:2376", DOCKER_CONTEXT: "foreign", PILOT_SCAN_CA_FILE: ca,
      HTTP_PROXY: "http://host-only.invalid:1", HTTPS_PROXY: "http://host-only.invalid:2", NO_PROXY: "host-only.invalid", http_proxy: "http://host-only.invalid:3", https_proxy: "http://host-only.invalid:4", no_proxy: "host-only.invalid" },
    encoding: "utf8", timeout: 30_000,
  })
  const calls = (): Array<{ args: string[]; host: string | null; context: string | null; config: string; configBytes: string }> => fs.existsSync(marker) ? fs.readFileSync(marker, "utf8").trim().split("\n").map(line => JSON.parse(line)) : []
  return { directory, root, temporary, config, configFile, ca, lock, run, calls, close: () => fs.rmSync(directory, { recursive: true, force: true }) }
}

test("actual scanner CLI preserves Docker client proxies, enterprise CA and isolated online/offline launch boundaries", () => {
  const f = fixture()
  try {
    const configuration = fs.readFileSync(f.configFile, "utf8"), result = f.run()
    assert.equal(result.error, undefined)
    assert.notEqual(result.status, 0, "The recorder intentionally stops at the first offline scan; no passing scan receipt is fabricated.")
    assert.match(result.stderr, /SCANNER_BOUNDARY_RECORDED_OFFLINE_SCAN/)
    assert.equal(fs.existsSync(path.join(f.directory, "receipt.json")), false)
    const calls = f.calls(), runs = calls.filter(call => call.args[1] === "run" && call.args.includes("--cache-dir"))
    assert.equal(runs.length, 2, "Exercise actual database bootstrap and offline image-scan arguments.")
    for (const call of calls) {
      assert.equal(call.args[0], "--host=unix:///var/run/docker.sock")
      assert.equal(call.host, null); assert.equal(call.context, null)
      assert.equal(call.config, f.config); assert.equal(call.configBytes, configuration)
      assert.equal(call.args.some(arg => /^(?:HTTP_PROXY|HTTPS_PROXY|NO_PROXY|http_proxy|https_proxy|no_proxy)(?:=|$)/.test(arg)), false, "Host aliases must not override Docker's configured container proxies.")
    }
    for (const { args } of runs) {
      const value = (flag: string) => args[args.indexOf(flag) + 1]
      assert.ok(args.includes(scanner)); assert.equal(value("--user"), `${process.getuid!()}:${process.getgid!()}`)
      assert.ok(args.includes("--read-only")); assert.equal(value("--tmpfs"), "/tmp:size=4294967296")
      assert.equal(value("--cap-drop"), "ALL"); assert.equal(value("--security-opt"), "no-new-privileges:true")
      assert.ok(args.includes("/var/run/docker.sock:/var/run/docker.sock"))
      assert.ok(args.includes(`${f.ca}:/run/pilot-scanner-ca.pem:ro`)); assert.ok(args.includes("SSL_CERT_FILE=/run/pilot-scanner-ca.pem"))
      assert.ok(args.includes("HOME=/tmp")); assert.equal(value("--cache-dir"), "/cache")
      for (const target of ["/cache", "/reports"]) {
        const mount = args.find(arg => arg.endsWith(`:${target}`))!
        const stat = fs.lstatSync(mount.slice(0, -target.length - 1))
        assert.equal(stat.mode & 0o7777, 0o700); assert.equal(stat.uid, process.getuid!())
      }
    }
    assert.ok(runs[0].args.includes("--download-db-only")); assert.equal(runs[0].args.includes("--network"), false)
    assert.equal(runs[1].args[runs[1].args.indexOf("--network") + 1], "none")
    for (const flag of ["--skip-db-update", "--skip-java-db-update", "--offline-scan", "--ignore-unfixed=false"]) assert.ok(runs[1].args.includes(flag))
    assert.equal(runs[1].args.at(-1), f.lock.images.app)
    assert.equal(fs.readFileSync(f.configFile, "utf8"), configuration)
  } finally { f.close() }
})

test("actual scanner CLI refuses a nonprivate cache before starting the database download", () => {
  const f = fixture()
  try {
    const cache = path.join(f.temporary, "idp-pilot-trivy-cache")
    fs.mkdirSync(cache, { mode: 0o700 }); fs.chmodSync(cache, 0o755)
    const result = f.run()
    assert.equal(result.error, undefined); assert.notEqual(result.status, 0)
    assert.match(result.stderr, /caller-owned private directories with mode 0700/)
    assert.equal(f.calls().some(call => call.args.includes("--download-db-only")), false)
    assert.equal(fs.existsSync(path.join(f.directory, "receipt.json")), false)
  } finally { f.close() }
})
