import fs from "node:fs"
import path from "node:path"

import { sha256 } from "../foundation/canonical"
import { SCALE_CONTRACT_VERSION, type RuntimeKind, type TransformationSpec } from "./contracts"
import { OPERATIONS_PACKAGE_LIBRARIES, OPERATIONS_TRANSFORMATIONS } from "../pilot/operations-compute"
import { JULIA_COVARIANCE_FILES, JULIA_COVARIANCE_ID, JULIA_COVARIANCE_VERSION } from "../pilot/julia-covariance-contract"
import { economicCalculationDigest } from "./economic-source"

export function scalingTransformationCatalog(repoRoot: string): TransformationSpec[] {
  return [
    ...Object.entries(OPERATIONS_TRANSFORMATIONS).map(([id, declaration]) => spec(repoRoot, {
      id,
      ...declaration,
      runtime: "node",
      acceptsPartial: true,
      preserves: ["tenant-boundary", "source-lineage", "partiality", "explicit-assumptions", "non-authority", "deterministic-receipt"],
      invalidWhen: ["request-malformed", "tenant-mismatch", "lineage-mismatch", "non-finite-input", "unsupported-contract"],
      libraries: { node: "22.23.4", typescript: "5.9.3", ...(OPERATIONS_PACKAGE_LIBRARIES[id] ?? {}) },
      resources: id === "instrumentation.investigate"
        ? { cpuMillis: 8_000, memoryMiB: 512, gpuCount: 0, timeoutMs: 15_000, maxConcurrency: 2 }
        : { cpuMillis: 1_000, memoryMiB: 256, gpuCount: 0, timeoutMs: 10_000, maxConcurrency: 4 },
    })),
    spec(repoRoot, {
      id: "adapter.stac.pydantic",
      version: "1.0.0",
      runtime: "python",
      entrypoint: "python/stac_observation.py",
      inputSchema: "stac.feature.v1",
      outputSchema: "decision.observation.v2",
      acceptsPartial: true,
      preserves: ["source-digest", "partial-coverage", "quality-flags", "time-interval", "lineage"],
      invalidWhen: ["invalid-stac-feature", "invalid-source-digest", "invalid-bbox"],
      libraries: { pydantic: "2.13.4", python: "3.12" },
      resources: { cpuMillis: 500, memoryMiB: 256, gpuCount: 0, timeoutMs: 10_000, maxConcurrency: 8 },
    }),
    spec(repoRoot, {
      id: "spatial.rtree",
      version: "spatial.rtree.v1",
      runtime: "rust",
      entrypoint: "rust/spatial-index/src/main.rs",
      inputSchema: "spatial.rtree.request.v1",
      outputSchema: "spatial.rtree.v1",
      acceptsPartial: false,
      preserves: ["source-lineage", "coordinate-frame", "bounded-view"],
      invalidWhen: ["invalid-bounds", "mixed-frame", "lineage-missing"],
      libraries: { rstar: "0.12.2", rust: "1.99.1" },
      resources: { cpuMillis: 1000, memoryMiB: 512, gpuCount: 0, timeoutMs: 15_000, maxConcurrency: 8 },
    }),
    spec(repoRoot, {
      id: "projection.corridor-delay.julia",
      version: "projection.corridor-delay.julia.v1",
      runtime: "julia",
      entrypoint: "julia/corridor_delay.jl",
      inputSchema: "corridor-delay.request.v1",
      outputSchema: "decision.observation.v2",
      acceptsPartial: true,
      preserves: ["source-lineage", "partiality", "linear-reference-frame", "uncertainty-ensemble"],
      invalidWhen: ["insufficient-observed-support", "duplicate-position", "frame-missing", "lineage-missing"],
      libraries: { Interpolations: "0.16.3", JSON: "1.12.2", Julia: "1.13.2" },
      resources: { cpuMillis: 2000, memoryMiB: 1024, gpuCount: 0, timeoutMs: 60_000, maxConcurrency: 4 },
    }),
    spec(repoRoot, {
      id: "cost.volume-breakpoint",
      version: "cost.volume-breakpoint.v1",
      runtime: "node",
      entrypoint: "src/decision/nonlinear-cost.ts",
      inputSchema: "cost.volume-breakpoint.request.v1",
      outputSchema: "cost.volume-breakpoint.v1",
      acceptsPartial: true,
      preserves: ["source-lineage", "source-partiality", "currency", "volume-unit"],
      invalidWhen: ["volume-negative", "tier-order-invalid", "tier-rate-invalid", "tier-source-missing"],
      libraries: { node: "22.23.4", typescript: "5.9.3" },
      resources: { cpuMillis: 250, memoryMiB: 128, gpuCount: 0, timeoutMs: 5_000, maxConcurrency: 16 },
    }),
    spec(repoRoot, {
      id: "registration.rigid-correlated",
      version: "registration.rigid-correlated.v1",
      runtime: "node",
      entrypoint: "src/scientific/correlated-registration.ts",
      inputSchema: "registration.rigid-correlated.request.v1",
      outputSchema: "registration.rigid-correlated.v1",
      acceptsPartial: false,
      preserves: ["source-lineage", "source-and-reference-frames", "dense-residual-covariance", "held-out-controls", "numerical-conventions"],
      invalidWhen: ["covariance-not-positive-definite", "controls-insufficient", "frames-equal", "geometry-unobservable", "lineage-missing"],
      libraries: { node: "22.23.4", typescript: "5.9.3" },
      resources: { cpuMillis: 2_000, memoryMiB: 512, gpuCount: 0, timeoutMs: 30_000, maxConcurrency: 4 },
    }),
    spec(repoRoot, {
      id: "replay.recorded-multimodal",
      version: "replay.recorded-multimodal.v1",
      runtime: "node",
      entrypoint: "src/scientific/recorded-replay.ts",
      inputSchema: "replay.recorded-multimodal.request.v1",
      outputSchema: "replay.recorded-multimodal.v1",
      acceptsPartial: true,
      preserves: ["source-lineage", "modality", "integer-nanosecond-time", "calibration-validity", "pose-time-binding", "unknown-uncertainty"],
      invalidWhen: ["frame-invalid", "lineage-missing", "sensor-binding-invalid", "timestamp-invalid", "transform-invalid"],
      libraries: { node: "22.23.4", typescript: "5.9.3" },
      resources: { cpuMillis: 1_000, memoryMiB: 512, gpuCount: 0, timeoutMs: 15_000, maxConcurrency: 8 },
    }),
    spec(repoRoot, {
      id: "uncertainty.covariance-propagate",
      version: "uncertainty.covariance-propagate.v1",
      runtime: "node",
      entrypoint: "src/scientific/covariance-propagation.ts",
      inputSchema: "governed-covariance-propagation.request.v1",
      outputSchema: "governed-covariance-propagation.receipt.v1",
      acceptsPartial: true,
      preserves: ["ordered-quantities", "units", "frame", "basis", "source-lineage", "partial-coverage", "full-cross-covariance"],
      invalidWhen: ["covariance-not-symmetric", "covariance-not-positive-semidefinite", "jacobian-shape-invalid", "model-digest-missing", "lineage-invalid"],
      libraries: { node: "22.23.4", typescript: "5.9.3" },
      resources: { cpuMillis: 1_000, memoryMiB: 256, gpuCount: 0, timeoutMs: 10_000, maxConcurrency: 8 },
    }),
    spec(repoRoot, {
      id: JULIA_COVARIANCE_ID, version: JULIA_COVARIANCE_VERSION, runtime: "julia",
      entrypoint: "julia/covariance/pushforward.jl",
      inputSchema: "governed-covariance-propagation.request.v1", outputSchema: "governed-covariance-propagation.receipt.v1",
      acceptsPartial: true,
      preserves: ["ordered-quantities", "units", "frame", "basis", "source-lineage", "partial-coverage", "full-cross-covariance"],
      invalidWhen: ["covariance-not-symmetric", "covariance-not-positive-semidefinite", "jacobian-shape-invalid", "model-digest-missing", "lineage-invalid"],
      libraries: { Julia: "1.13.2", JSON: "1.12.2", LinearAlgebra: "1.13.0",
        "project-sha256": sha256(fs.readFileSync(path.join(repoRoot, JULIA_COVARIANCE_FILES.project))),
        "manifest-sha256": sha256(fs.readFileSync(path.join(repoRoot, JULIA_COVARIANCE_FILES.manifest))),
        "reference-source-sha256": sha256(fs.readFileSync(path.join(repoRoot, JULIA_COVARIANCE_FILES.reference))),
        "validator-source-sha256": sha256(fs.readFileSync(path.join(repoRoot, JULIA_COVARIANCE_FILES.validator))),
        "executor-source-sha256": sha256(fs.readFileSync(path.join(repoRoot, JULIA_COVARIANCE_FILES.executor))) },
      resources: { cpuMillis: 8_000, memoryMiB: 512, gpuCount: 0, timeoutMs: 60_000, maxConcurrency: 2 },
    }),
    spec(repoRoot, {
      id: "reconciliation.affine-exact",
      version: "reconciliation.affine-exact.v1",
      runtime: "node",
      entrypoint: "src/scientific/affine-reconciliation.ts",
      inputSchema: "governed-affine-reconciliation.request.v1",
      outputSchema: "governed-affine-reconciliation.receipt.v1",
      acceptsPartial: true,
      preserves: ["candidate-state", "full-covariance", "source-lineage", "partial-coverage", "constraint-units", "hold-policy"],
      invalidWhen: ["constraint-shape-invalid", "constraint-covariance-singular", "covariance-invalid", "lineage-invalid"],
      libraries: { node: "22.23.4", typescript: "5.9.3" },
      resources: { cpuMillis: 1_000, memoryMiB: 256, gpuCount: 0, timeoutMs: 10_000, maxConcurrency: 8 },
    }),
    spec(repoRoot, {
      id: "graph.retrieve-bounded",
      version: "graph.retrieve-bounded.v1",
      runtime: "node",
      entrypoint: "src/scientific/system-graph.ts",
      inputSchema: "governed-system-graph.retrieval-request.v1",
      outputSchema: "governed-system-graph.retrieval.v1",
      acceptsPartial: true,
      preserves: ["tenant-boundary", "content-digests", "source-lineage", "partiality", "edge-semantics", "bounded-view"],
      invalidWhen: ["tenant-mismatch", "graph-malformed", "query-malformed", "seed-missing", "serialized-bound-exceeded"],
      libraries: { node: "22.23.4", typescript: "5.9.3" },
      resources: { cpuMillis: 2_000, memoryMiB: 512, gpuCount: 0, timeoutMs: 15_000, maxConcurrency: 4 },
    }),
    spec(repoRoot, {
      id: "graph.kernel-eligibility",
      version: "graph.kernel-eligibility.v1",
      runtime: "node",
      entrypoint: "src/scientific/system-graph.ts",
      inputSchema: "governed-kernel-eligibility.request.v1",
      outputSchema: "governed-kernel-eligibility.v1",
      acceptsPartial: true,
      preserves: ["tenant-boundary", "ordered-inputs", "content-digests", "source-lineage", "non-authority"],
      invalidWhen: ["tenant-mismatch", "graph-malformed", "binding-malformed", "input-digest-stale", "declaration-digest-stale"],
      libraries: { node: "22.23.4", typescript: "5.9.3" },
      resources: { cpuMillis: 2_000, memoryMiB: 512, gpuCount: 0, timeoutMs: 15_000, maxConcurrency: 4 },
    }),
    spec(repoRoot, {
      id: "decision.settlement-capture",
      version: "decision.settlement-capture.v1",
      runtime: "node",
      entrypoint: "src/decision/settlement.ts",
      inputSchema: "decision.operational-settlement.capture-request.v1",
      outputSchema: "decision.operational-settlement.v1",
      acceptsPartial: true,
      preserves: ["decision-history", "source-lineage", "missingness", "uncertainty", "currency", "time-scale", "non-authority"],
      invalidWhen: ["decision-malformed", "lineage-missing", "time-invalid", "currency-mixed", "field-malformed"],
      libraries: { node: "22.23.4", typescript: "5.9.3" },
      resources: { cpuMillis: 1_000, memoryMiB: 256, gpuCount: 0, timeoutMs: 10_000, maxConcurrency: 8 },
    }),
  ]
}

export function pilotTransformationCatalog(repoRoot: string, imageDigests: Record<RuntimeKind, string>): TransformationSpec[] {
  return scalingTransformationCatalog(repoRoot).map((item) => ({
    ...item,
    imageDigest: imageDigests[item.runtime],
    deployment: "immutable-image",
  }))
}

type CatalogInput = Omit<TransformationSpec, "contract" | "contractVersion" | "sourceDigest" | "imageDigest" | "deployment" | "deterministic" | "cacheable" | "network" | "outputAdmission">

function spec(repoRoot: string, input: CatalogInput): TransformationSpec {
  const absolute = path.join(repoRoot, input.entrypoint)
  if (!fs.existsSync(absolute)) throw new Error(`Transformation entrypoint is missing: ${input.entrypoint}`)
  return {
    contract: "scale.transformation",
    contractVersion: SCALE_CONTRACT_VERSION,
    ...input,
    sourceDigest: economicCalculationDigest(repoRoot, input.id) ?? sha256(fs.readFileSync(absolute)),
    imageDigest: null,
    deployment: "local-rehearsal",
    deterministic: true,
    cacheable: true,
    network: "none",
    outputAdmission: "UNADMITTED",
  }
}
