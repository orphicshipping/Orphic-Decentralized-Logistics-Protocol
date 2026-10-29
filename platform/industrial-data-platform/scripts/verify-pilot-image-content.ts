import { createHash } from "node:crypto"
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { scalingTransformationCatalog } from "../src/scaling/catalog"
import { RELEASE_IMAGE_NAMES } from "../src/pilot/release-readiness"
import { captureCleanReleaseSource, assertReleaseSourceUnchanged } from "../src/pilot/release-source"
import { publishReleaseEvidence } from "../src/pilot/release-artifacts"
import { runLocalDocker, localDockerEnvironment, assertLocalReleaseImages } from "../src/pilot/local-docker"
import { parseStrictJson } from "../src/pilot/strict-json"
import { readCompleteReleaseLock } from "../src/pilot/release-lock-file"
import { REDIS_SOURCE } from "../src/pilot/release-inventory"


const forbidden = new Set([
  ".docker", ".git", ".github", ".env.example", "AGENTS.md", "docs", "evidence", "tests",
  "SYSTEM-GRAPH.md", "SECURITY.md", "SCALING.md", "README.md", "tsconfig.tsbuildinfo",
])

function main(): void {
  const root = process.cwd()
  const source = captureCleanReleaseSource(root), head = source.commit
  const lockFile = path.join(root, "deploy/pilot/image-lock.json"), originalLock = fs.readFileSync(lockFile, "utf8")
  const { lock } = readCompleteReleaseLock(root)
  if (lock.source.dirty !== false || lock.source.commit !== head) {
    throw new Error("Image content verification requires a clean current-commit image lock.")
  }

  const lockedImages = assertLocalReleaseImages(lock.images)
  const images = RELEASE_IMAGE_NAMES.map((name) => {
    const image = lockedImages[name]
    if (name === "gateway") return { name, image, gateway: verifyGatewayImage(root, image) }
    if (name === "object" || name === "metrics" || name === "postgres") return { name, image, runtime: verifyServiceRuntime(root, name, image) }
    if (name === "redis") {
      const version = runLocalDocker(["run", "--rm", "--network", "none", "--read-only", "--cap-drop", "ALL", "--security-opt", "no-new-privileges:true", "--user", "999:1000", "--entrypoint", "redis-server", image, "--version"]).trim()
      if (!version.includes(`Redis server v=${REDIS_SOURCE.version} `)) throw new Error("Unexpected session-store runtime version.")
      return { name, image, version, sourceReference: REDIS_SOURCE.reference }
    }
    const contentRoot = name === "twin" ? "/usr/share/nginx/html" : "/app"
    const entries = name === "twin" ? lines(runTwin(image, `ls -1A ${contentRoot} | sort`))
      : JSON.parse(runNode(image, `console.log(JSON.stringify(require("node:fs").readdirSync(${JSON.stringify(contentRoot)}).sort()))`)) as string[]
    const leaked = entries.filter((entry) => forbidden.has(entry))
    if (leaked.length) throw new Error(`${name} image contains forbidden development paths: ${leaked.join(", ")}`)
    const required = name === "app" ? appFiles() : name === "twin" ? twinFiles() : workerFiles(name)
    if (name !== "twin") required.push("/usr/local/share/licenses/node/LICENSE")
    if (name === "python") required.push("/usr/local/share/orphic/python-runtime.json", "/usr/local/bin/python3.12", "/usr/local/bin/python3")
    const requiredProbe = `const fs=require("node:fs"); for(const file of ${JSON.stringify(required)}) fs.accessSync(file,fs.constants.R_OK|(fs.statSync(file).isDirectory()?fs.constants.X_OK:0));`
    if (name === "twin") runTwin(image, required.map((file) => `test -r ${shellPath(file)}`).join(" && "))
    else runNode(image, requiredProbe)
    const workerImage = name === "node" || name === "python" || name === "rust" || name === "julia"
    if (workerImage) runNode(image, requiredProbe, "10002:10002")
    const user = runLocalDocker(["image", "inspect", "--format", "{{.Config.User}}", image]).trim()
    if (user !== "app" && user !== "10001:10001" && user !== "10001" && !(name === "twin" && user === "101")) throw new Error(`${name} image has unexpected runtime user ${user || "root"}.`)
    // Runtime execution uses fixed installed providers. Global package-manager
    // payloads are build tools and must not enlarge the deployed attack surface.
    if (name !== "twin") runNode(image, `const fs=require("node:fs");for(const file of ${JSON.stringify([
      "/usr/local/lib/node_modules/npm", "/usr/local/lib/node_modules/corepack", "/usr/local/bin/npm", "/usr/local/bin/npx",
      "/usr/local/bin/corepack", "/usr/local/bin/yarn", "/usr/local/bin/yarnpkg", "/bin/sh", "/bin/bash", "/usr/bin/apt", "/usr/bin/dpkg",
      "/usr/local/bin/pip", "/usr/local/bin/pip3", "/usr/local/bin/pip3.12", "/usr/local/lib/python3.12/ensurepip",
    ])})if(fs.existsSync(file))throw Error("Unexpected runtime build tool: "+file);if(process.versions.node!=="22.23.4")throw Error("Unexpected Node provider version");`)
    const guardian = workerImage
      ? JSON.parse(runNode(image, 'import { processGuardianCommand } from "./src/pilot/process-guardian.ts"; const command=processGuardianCommand(); console.log(JSON.stringify({sourceBound:true,nativeProbe:"passed",file:command.file}));', "10002:10002", true)) as { sourceBound: boolean; nativeProbe: string; file: string }
      : null
    const sourceBindings = name === "twin" ? null : verifyCatalogSources(image,
      scalingTransformationCatalog(root).filter(spec => name === "app" || spec.runtime === name), name === "app")
    const packageInventory = name === "twin" ? null : verifyPackageInventory(image)
    const pythonRuntimeBundle = name === "python" ? verifyPythonRuntimeBundle(image) : null
    return {
      name,
      image,
      user,
      topLevelEntries: entries,
      topLevelDigest: createHash("sha256").update(`${entries.join("\n")}\n`).digest("hex"),
      requiredFiles: required,
      forbiddenPathsAbsent: true,
      runtimePackageManagersAbsent: name === "twin" ? null : true,
      runtimeShellAbsent: name === "twin" ? null : true,
      packageInventory,
      pythonRuntimeBundle,
      kernelUidReadable: workerImage ? 10002 : null,
      processGuardian: guardian,
      sourceBindings,
    }
  })
  const evidence = {
    contract: "pilot.image-content.v1",
    generatedAt: new Date().toISOString(),
    release: lock.release,
    sourceCommit: head,
    referencePattern: {
      repository: "orphicsystems/Notations-State-Ledger",
      commit: "4fef5f488694d0dd526b2a2166f5e5c90f1dd7ec",
      script: "scripts/check-state-kernel-traces.mjs",
      adaptation: "forbidden-path and reverse-required-file checks over final container filesystems",
    },
    images,
    sourceUnchangedAtCompletion: true,
    result: "passed",
  }
  const outputPath = publishReleaseEvidence({ root, release: lock.release, kind: "image-content", evidence, output: process.argv[2], validateSource: () => {
    assertReleaseSourceUnchanged(source)
    if (fs.readFileSync(lockFile, "utf8") !== originalLock) throw new Error("Image lock changed during content qualification.")
  } })
  console.log(JSON.stringify({ contract: evidence.contract, images: images.length, outputPath, result: evidence.result }))
}

function appFiles(): string[] {
  return ["/app/server.js", "/app/package.json", "/app/runtime-bundle.json", "/app/.next/static", "/app/public",
    "/app/src/pilot/operations-compute.ts", "/app/src/platform/control-protocol-systems.ts",
    "/app/src/app/api/pilot/replay/route.ts", "/app/src/app/api/pilot/acquire/route.ts", "/app/python/stac_observation.py",
    "/app/rust/spatial-index/src/main.rs", "/app/julia/corridor_delay.jl",
    "/app/src/pilot/julia-covariance.ts", "/app/src/pilot/julia-covariance-contract.ts", "/app/src/pilot/runtime-output.ts", "/app/julia/covariance/Project.toml", "/app/julia/covariance/Manifest.toml", "/app/julia/covariance/pushforward.jl"]
}

function twinFiles(): string[] {
  return ["/etc/nginx/conf.d/default.conf", "/etc/nginx/instrument-api.inc",
    "/usr/share/nginx/html/index.html", "/usr/share/nginx/html/instrument-workbench.html"]
}

function workerFiles(name: "node" | "python" | "rust" | "julia"): string[] {
  const files = [
    "/app/package.json", "/app/package-lock.json", "/app/tsconfig.json",
    "/app/scripts/run-pilot-worker.ts", "/app/scripts/run-kernel-executor.ts", "/app/scripts/run-node-kernel.ts", "/app/scripts/rehearse-pilot-runtime.ts",
    "/app/src/scaling/catalog.ts", "/app/src/pilot/kernel-executor.ts", "/app/src/pilot/runtime-handlers.ts",
    "/app/src/pilot/process-guardian.ts", "/app/native/process-guardian.c",
    "/app/bin/orphic-process-guardian", "/app/bin/orphic-process-guardian.manifest.json",
    "/app/src/scientific/system-graph.ts", "/app/src/scientific/covariance-propagation.ts",
    "/app/src/scientific/affine-reconciliation.ts", "/app/src/decision/settlement.ts",
    "/app/python/stac_observation.py", "/app/rust/spatial-index/src/main.rs", "/app/julia/corridor_delay.jl",
    "/app/src/pilot/julia-covariance.ts", "/app/src/pilot/julia-covariance-contract.ts", "/app/src/pilot/runtime-output.ts", "/app/julia/covariance/Project.toml", "/app/julia/covariance/Manifest.toml", "/app/julia/covariance/pushforward.jl",
  ]
  if (name === "node") files.push(
    "/app/scripts/run-acquisition-controller.ts",
    "/app/scripts/run-workflow-controller.ts",
    "/app/scripts/run-alert-controller.ts",
    "/app/scripts/initialize-pilot-volumes.mjs",
    "/app/scripts/install-pilot.ts", "/app/scripts/pilot-journal-snapshot.ts", "/app/scripts/pilot-object-snapshot.ts",
    "/app/scripts/pilot-alert-evidence.ts", "/app/scripts/pilot-backup-manifest.ts", "/app/src/pilot/alert-recovery.ts", "/app/src/pilot/alert-evidence-recovery.ts",
    "/app/scripts/run-outbox-publisher.ts", "/app/scripts/verify-r2-storage.ts",
  )
  if (name === "rust") files.push("/app/bin/evidence-spatial-index")
  return files.sort()
}

function verifyServiceRuntime(root: string, role: "object" | "metrics" | "postgres", image: string): unknown {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "pilot-service-runtime-content-")); fs.chmodSync(directory, 0o700)
  const output = path.join(directory, "verification.json")
  try {
    execFileSync(process.execPath, [path.join(root, "deploy/pilot/services/verify-image.mjs"), "--role", role, "--image", image, "--source-dir", path.join(root, "deploy/pilot/services"), "--output", output], { cwd: root, env: localDockerEnvironment(), stdio: ["ignore", "pipe", "inherit"], maxBuffer: 4 * 1024 * 1024 })
    const stat = fs.lstatSync(output)
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4 * 1024 * 1024) throw new Error("Service runtime verifier produced no bounded ordinary receipt.")
    const result = parseStrictJson(fs.readFileSync(output, "utf8")) as Record<string, unknown>
    if (result.result !== "passed" || result.imageId !== image || result.role !== role) throw new Error("Service runtime verification did not bind this exact image and role.")
    return result
  } finally { fs.rmSync(directory, { recursive: true, force: true }) }
}

function verifyGatewayImage(root: string, image: string): unknown {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "pilot-gateway-content-"))
  try {
    const output = path.join(directory, "verification.json")
    execFileSync(process.execPath, [path.join(root, "deploy/pilot/gateway/verify-image.mjs"), "--image", image,
      "--source-dir", path.join(root, "vendor/oauth2-proxy"), "--output", output], { encoding: "utf8", maxBuffer: 4 * 1024 * 1024, env: localDockerEnvironment() })
    const value = JSON.parse(fs.readFileSync(output, "utf8")) as { result?: string; imageId?: string }
    if (value.result !== "passed" || value.imageId !== image) throw new Error("Gateway content proof does not match its locked image.")
    return value
  } finally { fs.rmSync(directory, { recursive: true, force: true }) }
}

function runTwin(image: string, command: string): string {
  return runLocalDocker([
    "run", "--rm", "--network", "none", "--read-only",
    "--security-opt", "no-new-privileges", "--cap-drop", "ALL",
    "--entrypoint", "/bin/sh", image, "-eu", "-c", command,
  ], { maxBuffer: 4 * 1024 * 1024 })
}

function runNode(image: string, program: string, user?: string, modules = false): string {
  return runLocalDocker(["run", "--rm", "--network", "none", "--read-only", "--security-opt", "no-new-privileges", "--cap-drop", "ALL",
    "--env", "TSX_DISABLE_CACHE=1", ...(user ? ["--user", user] : []), "--entrypoint", "/usr/local/bin/node", image,
    ...(modules ? ["--import", "tsx", "--input-type=module"] : []), "-e", program,
  ], { maxBuffer: 4 * 1024 * 1024 })
}

function lines(value: string): string[] {
  return value.split("\n").map((line) => line.trim()).filter(Boolean)
}

function verifyPackageInventory(image: string): unknown {
  const program = `const fs=require("node:fs"),crypto=require("node:crypto");
const directory="/var/lib/dpkg/status.d",entries=fs.readdirSync(directory).filter(file=>!file.endsWith(".md5sums")).sort();
if(entries.length<14||entries.length>128)throw Error("Unexpected Debian package inventory bound.");
const packages=new Map(),hash=crypto.createHash("sha256");
for(const file of entries){const bytes=fs.readFileSync(directory+"/"+file);hash.update(file+"\\0").update(bytes);const text=bytes.toString("utf8");
const name=/^Package: ([a-z0-9][a-z0-9+.-]*)$/m.exec(text)?.[1],version=/^Version: ([^\\r\\n]+)$/m.exec(text)?.[1],architecture=/^Architecture: ([a-z0-9-]+)$/m.exec(text)?.[1];
if(!name||!version||!architecture)throw Error("Invalid retained package status.");const key=name+":"+architecture;if(packages.has(key)&&packages.get(key).version!==version)throw Error("Conflicting retained package versions.");packages.set(key,{name,version,architecture});}
for(const name of ["libc6","libstdc++6","libgcc-s1","ca-certificates"])if(![...packages.values()].some(item=>item.name===name))throw Error("Missing runtime package inventory: "+name);
const forbidden=new Set(["bsdutils","libacl1","libblkid1","liblastlog2-2","libmount1","libsmartcols1","libsystemd0","libtinfo6","libncursesw6","libudev1","libuuid1","login","mount","ncurses-base","ncurses-bin","perl-base","util-linux"]);
for(const item of packages.values())if(forbidden.has(item.name))throw Error("Unexpected runtime utility package: "+item.name);
console.log(JSON.stringify({packages:[...packages.values()].sort((a,b)=>a.name.localeCompare(b.name)),statusFiles:entries.length,statusSha256:hash.digest("hex"),metadataPreserved:true}));`
  return JSON.parse(runNode(image, program))
}

function verifyPythonRuntimeBundle(image: string): unknown {
  const program = `const fs=require("node:fs"),crypto=require("node:crypto");
const manifest=JSON.parse(fs.readFileSync("/usr/local/share/orphic/python-runtime.json","utf8"));
if(manifest.contract!=="pilot.python-runtime-bundle.v1"||manifest.baseInventoryPreserved!==true||manifest.baseLibrariesOverwritten!==false||!Array.isArray(manifest.prefixFiles)||manifest.prefixFiles.length<100||manifest.prefixFiles.length>10000)throw Error("Invalid Python runtime manifest.");
const seen=new Set();for(const row of manifest.prefixFiles){if(typeof row.path!=="string"||!/^\\/(?:usr\\/(?:local|lib)|var\\/lib\\/dpkg\\/status.d)\\/[A-Za-z0-9_.:+/-]+$/.test(row.path)||row.path.split("/").includes("..")||seen.has(row.path))throw Error("Invalid Python runtime path.");seen.add(row.path);const stat=fs.lstatSync(row.path);if(typeof row.symlink==="string"){if(!stat.isSymbolicLink()||fs.readlinkSync(row.path)!==row.symlink)throw Error("Changed Python runtime link.");}else if(!stat.isFile()||crypto.createHash("sha256").update(fs.readFileSync(row.path)).digest("hex")!==row.sha256)throw Error("Changed Python runtime file.");}
if(!Array.isArray(manifest.supplementedPackages))throw Error("Missing Python dependency inventory.");for(const pkg of manifest.supplementedPackages){if(!seen.has(pkg.copyrightRuntimePath)||crypto.createHash("sha256").update(fs.readFileSync(pkg.copyrightRuntimePath)).digest("hex")!==pkg.copyrightSha256)throw Error("Missing copied-library copyright custody.");}
console.log(JSON.stringify({contract:manifest.contract,verifiedFiles:seen.size,supplementedPackages:manifest.supplementedPackages.length,sourceBytesAndNoticesVerified:true,baseInventoryPreserved:true}));`
  return JSON.parse(runNode(image, program, "10002:10002"))
}

function verifyCatalogSources(image: string, sources: Array<{ id: string; version: string; entrypoint: string; sourceDigest: string }>, manifest: boolean): unknown {
  const bindings = sources.map(({ id, version, entrypoint, sourceDigest }) => ({ id, version, entrypoint, sourceDigest }))
  const encoded = Buffer.from(JSON.stringify(bindings)).toString("base64")
  const program = `const fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto");
const expected=JSON.parse(Buffer.from("${encoded}","base64").toString("utf8"));
${manifest ? 'const manifest=JSON.parse(fs.readFileSync("/app/runtime-bundle.json","utf8"));if(manifest.contract!=="pilot.standalone-bundle.v1"||manifest.developmentCorpusIncluded!==false||JSON.stringify(manifest.catalogSources)!==JSON.stringify(expected))throw Error("Runtime manifest differs from current catalog.");' : ""}
for(const source of expected){const actual=crypto.createHash("sha256").update(fs.readFileSync(path.join("/app",source.entrypoint))).digest("hex");if(actual!==source.sourceDigest)throw Error("Runtime source identity differs: "+source.id);}
console.log(JSON.stringify({catalogMethods:expected.length,exactSourceBytes:true,result:"passed"}));`
  return JSON.parse(runNode(image, program, manifest ? undefined : "10002:10002"))
}

function shellPath(value: string): string {
  if (!/^\/[A-Za-z0-9._/-]+$/.test(value)) throw new Error(`Unsafe image path: ${value}`)
  return `'${value}'`
}

try {
  main()
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
}
