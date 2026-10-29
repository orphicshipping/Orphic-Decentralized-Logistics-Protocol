import { FoundationError } from "../foundation/canonical"
import type { ComputeJob } from "../scaling/queue"
import { verifyRetainedSourceEvidence } from "./governed-compute"
import { validateComputeSubmissionCustody } from "./instrument-replay"

/** Historical read, not permission to run the original attempt again. Preserve
 * full durable custody while recovering the exact independently retained kernel
 * request. Capability/workflow deadlines therefore do not govern this read. */
export async function loadReplayOriginalInput(job: ComputeJob, custody: unknown, load: (key: string) => Promise<unknown>) {
  const submission = validateComputeSubmissionCustody(custody, job)
  const verified = await verifyRetainedSourceEvidence(submission, job.tenantId, load)
  const originalRequest = submission.parameters.requestEvidence
  const retained = originalRequest && verified.find(item => item.observationId === originalRequest.observationId
    && item.observationDigest === originalRequest.observationDigest && item.objectKey === originalRequest.objectKey)
  const originalPayload = retained?.observation.request
  if (!originalRequest || !retained || !originalPayload || typeof originalPayload !== "object" || Array.isArray(originalPayload)) {
    throw new FoundationError("instrument-replay-custody-missing", "The original local operation has no separately verified exact request claim.", 409)
  }
  return { submission, originalRequest, originalPayload: structuredClone(originalPayload) as Record<string, unknown> }
}
