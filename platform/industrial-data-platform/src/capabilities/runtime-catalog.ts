import { FoundationError } from "../foundation/canonical"
import { scalingTransformationCatalog } from "../scaling/catalog"
import type { RegisteredTransformation, RuntimeKind, TransformationSpec } from "../scaling/contracts"
import { registeredCapabilitySpec } from "./catalog"

/** Uses the worker's existing deployment variable names. Missing pins stay visibly local and cannot authorize API execution. */
export function configuredCapabilityRuntimeCatalog(repoRoot: string, env: Readonly<Record<string, string | undefined>> = process.env): TransformationSpec[] {
  return scalingTransformationCatalog(repoRoot).map(spec => {
    const imageDigest = configuredImage(spec.runtime, env)
    return imageDigest ? { ...spec, imageDigest, deployment: "immutable-image" as const } : spec
  })
}

export function resolveConfiguredCapabilityImplementation(repoRoot: string, id: string, version: string, env: Readonly<Record<string, string | undefined>> = process.env): RegisteredTransformation {
  const selected = configuredCapabilityRuntimeCatalog(repoRoot, env).find(spec => spec.id === id && spec.version === version)
  if (!selected) throw new FoundationError("capability-implementation", "Capability/implementation selection is not in the approved existing catalog.", 409)
  if (selected.imageDigest === null) throw new FoundationError("capability-runtime-unconfigured", "Capability submission requires the existing pinned runtime image configuration; local source presence does not establish availability.", 503)
  return registeredCapabilitySpec(selected)
}

function configuredImage(runtime: RuntimeKind, env: Readonly<Record<string, string | undefined>>): string | null {
  const value = env[`PILOT_${runtime.toUpperCase()}_IMAGE_DIGEST`]
  if (value === undefined) return null
  if (!/^sha256:[a-f0-9]{64}$/i.test(value)) throw new FoundationError("capability-runtime-unconfigured", "Configured runtime image digest is malformed.", 503)
  return value.toLowerCase()
}
