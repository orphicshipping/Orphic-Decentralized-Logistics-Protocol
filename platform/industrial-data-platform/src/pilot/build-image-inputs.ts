import fs from "node:fs"
import path from "node:path"

/** Build inputs may be mirrored, but a mirror cannot change content identity.
 * Defaults remain in their source-controlled Dockerfiles. Local aliases need
 * an actual inspected RepoDigest matching that same reviewed content pin.
 */
const INPUTS = [
  ["PILOT_NODE_BASE_IMAGE", "Dockerfile", "NODE_IMAGE"],
  ["PILOT_PYTHON_BASE_IMAGE", "deploy/pilot/workers/Dockerfile.python", "PYTHON_IMAGE"],
  ["PILOT_RUST_BASE_IMAGE", "deploy/pilot/workers/Dockerfile.rust", "RUST_IMAGE"],
  ["PILOT_JULIA_BASE_IMAGE", "deploy/pilot/workers/Dockerfile.julia", "JULIA_IMAGE"],
  ["PILOT_RUNTIME_BASE_IMAGE", "Dockerfile", "RUNTIME_IMAGE"],
  ["PILOT_GATEWAY_GO_IMAGE", "deploy/pilot/gateway/Dockerfile", "GO_IMAGE"],
  ["TWIN_NODE_BASE_IMAGE", "../../deploy/twin/Dockerfile", "NODE_IMAGE"],
  ["TWIN_NGINX_BASE_IMAGE", "../../deploy/twin/Dockerfile", "NGINX_IMAGE"],
] as const
const REFERENCE = /^[A-Za-z0-9][A-Za-z0-9._:/-]*@sha256:([a-f0-9]{64})$/
const IMAGE_ID = /^sha256:[a-f0-9]{64}$/

export function validateBuildImageInputs(root: string, environment: Record<string, string | undefined>, inspectLocal: (image: string) => { id: string; repoDigests: string[]; os: string; architecture: string }) {
  const references: Record<string, { reference: string; contentDigest: string; dockerfile: string }> = {}
  for (const [variable, relative, argument] of INPUTS) {
    const definitions = fs.readFileSync(path.resolve(root, relative), "utf8").split("\n").filter(line => line.startsWith(`ARG ${argument}=`))
    if (definitions.length !== 1) throw new Error("Build input has no unique source-controlled content pin.")
    const fallback = definitions[0].slice(`ARG ${argument}=`.length), pin = REFERENCE.exec(fallback)
    if (!pin) throw new Error("Build input default is not a complete immutable registry reference.")
    const selected = environment[variable] ?? fallback
    if (selected === fallback) { /* Canonical immutable source. */ }
    else if (IMAGE_ID.test(selected)) {
      const inspected = inspectLocal(selected)
      if (inspected.id !== selected || inspected.os !== "linux" || inspected.architecture !== "amd64" || !inspected.repoDigests.some(reference => REFERENCE.exec(reference)?.[1] === pin[1])) throw new Error("Local build alias has no matching reviewed repository content identity and platform.")
    } else if (REFERENCE.exec(selected)?.[1] !== pin[1]) throw new Error("Build override changes the reviewed content digest or is mutable.")
    references[variable] = { reference: selected, contentDigest: `sha256:${pin[1]}`, dockerfile: relative }
  }
  return { contract: "pilot.build-image-inputs.v1" as const, references, productionAuthorized: false }
}
