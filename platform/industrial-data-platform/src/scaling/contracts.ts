import { FoundationError, hashCanonical } from "../foundation/canonical"

export const SCALE_CONTRACT_VERSION = "scale.compute.v1" as const

export type RuntimeKind = "node" | "python" | "rust" | "julia"

export type TransformationSpec = {
  contract: "scale.transformation"
  contractVersion: typeof SCALE_CONTRACT_VERSION
  id: string
  version: string
  runtime: RuntimeKind
  entrypoint: string
  sourceDigest: string
  /** Immutable execution-kernel image, independent of the credentialed supervisor image. */
  imageDigest: string | null
  deployment: "local-rehearsal" | "immutable-image"
  inputSchema: string
  outputSchema: string
  acceptsPartial: boolean
  preserves: string[]
  invalidWhen: string[]
  libraries: Record<string, string>
  deterministic: boolean
  cacheable: boolean
  network: "none" | "egress-allowlist"
  resources: {
    cpuMillis: number
    memoryMiB: number
    gpuCount: number
    timeoutMs: number
    maxConcurrency: number
  }
  outputAdmission: "UNADMITTED"
}

export type RegisteredTransformation = TransformationSpec & {
  specDigest: string
  productionReady: boolean
}

export class TransformationRegistry {
  private readonly specs = new Map<string, RegisteredTransformation>()

  register(input: TransformationSpec): { duplicate: boolean; spec: RegisteredTransformation } {
    const spec = registerTransformation(input)
    const key = transformationKey(spec.id, spec.version)
    const prior = this.specs.get(key)
    if (prior) {
      if (prior.specDigest !== spec.specDigest) {
        throw new FoundationError("transformation-version-conflict", "One transformation version cannot name different specifications.")
      }
      return { duplicate: true, spec: structuredClone(prior) }
    }
    this.specs.set(key, spec)
    return { duplicate: false, spec: structuredClone(spec) }
  }

  resolve(id: string, version: string): RegisteredTransformation {
    const spec = this.specs.get(transformationKey(id, version))
    if (!spec) throw new FoundationError("transformation-missing", `Transformation ${id}@${version} is not registered.`)
    return structuredClone(spec)
  }

  list(): RegisteredTransformation[] {
    return [...this.specs.values()].map((item) => structuredClone(item)).sort((left, right) => transformationKey(left.id, left.version).localeCompare(transformationKey(right.id, right.version)))
  }
}

export function registerTransformation(input: TransformationSpec): RegisteredTransformation {
  if (
    input.contract !== "scale.transformation"
    || input.contractVersion !== SCALE_CONTRACT_VERSION
    || !input.id
    || !input.version
    || !input.entrypoint
    || !input.inputSchema
    || !input.outputSchema
  ) {
    throw new FoundationError("transformation", "A transformation needs a versioned identity, entrypoint, and input/output schemas.")
  }
  if (!/^[a-f0-9]{64}$/i.test(input.sourceDigest) || (input.imageDigest != null && !/^sha256:[a-f0-9]{64}$/i.test(input.imageDigest))) {
    throw new FoundationError("transformation-digest", "Transformation source and image digests must be explicit SHA-256 values.")
  }
  if (input.deployment === "immutable-image" && input.imageDigest == null) {
    throw new FoundationError("transformation-image", "An immutable-image deployment needs an image digest.")
  }
  if (input.preserves.length === 0 || input.invalidWhen.length === 0 || Object.keys(input.libraries).length === 0) {
    throw new FoundationError("transformation-contract", "A transformation declares preserved properties, invalidation conditions, and library versions.")
  }
  const resources = input.resources
  if (
    !Number.isInteger(resources.cpuMillis) || resources.cpuMillis < 100
    || !Number.isInteger(resources.memoryMiB) || resources.memoryMiB < 64
    || !Number.isInteger(resources.gpuCount) || resources.gpuCount < 0
    || !Number.isInteger(resources.timeoutMs) || resources.timeoutMs < 100
    || !Number.isInteger(resources.maxConcurrency) || resources.maxConcurrency < 1
  ) {
    throw new FoundationError("transformation-resources", "Transformation resources need positive integer CPU, memory, timeout, concurrency, and a non-negative GPU count.")
  }
  if (input.cacheable && !input.deterministic) {
    throw new FoundationError("transformation-cache", "Only deterministic transformations may use the result cache.")
  }
  if (input.outputAdmission !== "UNADMITTED") {
    throw new FoundationError("ncp-cannot-admit", "A transformation cannot admit its own output.")
  }
  const normalized: TransformationSpec = {
    ...input,
    preserves: [...new Set(input.preserves)].sort(),
    invalidWhen: [...new Set(input.invalidWhen)].sort(),
    libraries: Object.fromEntries(Object.entries(input.libraries).sort(([left], [right]) => left.localeCompare(right))),
    resources: { ...input.resources },
  }
  return {
    ...normalized,
    specDigest: hashCanonical(normalized),
    productionReady: normalized.deployment === "immutable-image" && normalized.imageDigest != null,
  }
}

export function transformationKey(id: string, version: string): string {
  return `${id}@${version}`
}
