import type { RuntimeKind, TransformationSpec } from "./contracts"

export type ComputeAttemptEvent = {
  eventId: string
  attemptId: string
  generation: number
  phase: "started" | "terminal"
  leaseTokenHash: string
  inputDigest: string
  parameterDigest: string
  selection: {
    contractId: string
    contractVersion: string
    specDigest: string
    runtime: RuntimeKind
    sourceDigest: string
    /** Selected execution-kernel image; supervisor image is bound by release/service evidence. */
    imageDigest: string | null
    resources: TransformationSpec["resources"]
  }
  recordedAt: string
  outcome: "succeeded" | "failed" | "timeout" | "lease-expired" | "cancelled" | null
  errorCode: string | null
  outputDigest: string | null
  outputObservationIds: string[]
  outputArtifactIds: string[]
  resultKey: string | null
  partialResult: "none-retained"
  admission: "UNADMITTED"
  authoritative: false
}

export type ComputeAttemptHistory = {
  contract: "scale.compute-attempt-history.v1"
  unrecordedThroughGeneration: number
  latestGenerationsLimit: 50
  truncated: boolean
  events: ComputeAttemptEvent[]
}
