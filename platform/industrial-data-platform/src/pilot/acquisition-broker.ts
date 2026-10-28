import { randomBytes, randomUUID } from "node:crypto"
import { canonical, FoundationError } from "../foundation/canonical"
import { PostgresComputeStore } from "../scaling/postgres"
import type { PilotPrincipal } from "./auth"
import type { PilotConfig } from "./config"
import { acquisitionPlanBindingDigest } from "./acquisition-plans"
import { ACQUISITION_ADAPTER, acquisitionControlDigest, acquisitionDigest, acquisitionExact, acquisitionId, acquisitionReference, prepareAcquisitionPage, requireAcquisitionController, validateAcquisitionControl, validateAcquisitionLease, type AcquisitionLease, type AcquisitionPageManifest, type AcquisitionPlanControl } from "./acquisition-control"
import { loadRetainedComputeResult, MAX_RETAINED_OBSERVATION_BYTES, prepareGovernedComputeSubmission, validateRetainedObservationEnvelope } from "./governed-compute"
import { retainPilotObservation, submitPilotCompute } from "./governed-write"
import { PilotObjectStore } from "./object-store"

export type AcquisitionRunView = {
  claimed?: boolean; reason?: string; control: AcquisitionPlanControl; bindingDigest: string; baseCheckpoint: Record<string, unknown> | null
  lease: AcquisitionLease | null
  run: { runId: string; revision: number; attempt: number; state: string; deadlineAt: string; previousPosition: string | null; baseSequence: number; baseDigest: string | null }
  pages: { index: number; stage: "CAPTURED" | "VERIFIED"; body: CapturedPage & { outputDigest?: string } }[]
}
type CapturedPage = { manifest: AcquisitionPageManifest; capture: { jobId: string; source: { observationId: string; observationDigest: string }; request: { observationId: string; observationDigest: string } } }

/** Narrow broker over the existing retention and compute application services.
 * The controller supplies page text, never a job/result/storage success claim. */
export async function acquisitionBroker(config: PilotConfig, principal: PilotPrincipal, raw: Record<string, unknown>, env: NodeJS.ProcessEnv = process.env) {
  const operation = raw.operation
  if (typeof operation !== "string") throw new FoundationError("acquisition-operation", "An explicit acquisition operation is required.")
  const store = new PostgresComputeStore(config.databaseUrl), objects = new PilotObjectStore(config.objectStore)
  try {
    if (operation === "configure") {
      if (!principal.roles.includes("pilot:acquisition-manage")) forbidden()
      acquisitionExact(raw, ["operation", "expectedRevision", "control"])
      const control = validateAcquisitionControl(raw.control)
      if (!Number.isSafeInteger(raw.expectedRevision) || (raw.expectedRevision as number) < 0) throw new FoundationError("acquisition-revision", "An explicit nonnegative prior revision is required.")
      if (raw.expectedRevision === 0 && control.plan.enabled) throw new FoundationError("acquisition-enable", "New plans start disabled; enable a retained revision through a separate explicit action.", 409)
      requireLocalAdapter(control, env)
      for (const evidence of control.sourceEvidence) await retained(config, objects, principal.tenantId, evidence)
      const controlDigest = acquisitionControlDigest(control), bindingDigest = acquisitionPlanBindingDigest(control.plan)
      const declaration = await retainPilotObservation(config, principal, { observation: {
        id: `acq-plan-${controlDigest.slice(7)}`, tenantId: principal.tenantId, contract: "pilot.acquisition-plan-declaration.v1",
        control, controlDigest, bindingDigest, standing: "UNADMITTED", authoritative: false,
      } })
      return await store.acquisitionControl(principal.tenantId, principal.subject, principal.serviceId, "configure", {
        planId: control.plan.planId, expectedRevision: raw.expectedRevision, control, controlDigest, bindingDigest,
        declaration: { observationId: declaration.observationId, observationDigest: declaration.observationDigest },
      })
    }
    if (!principal.roles.includes("pilot:acquisition-run")) forbidden()
    const planId = acquisitionId(raw.planId), serviceId = requireAcquisitionController(principal, planId)
    if (operation === "claim") {
      acquisitionExact(raw, ["operation", "planId"])
      // The controller cannot enable this adapter through a request field.
      if (env.PILOT_LOCAL_REHEARSAL !== "true" || env.PILOT_ACQUISITION_SYNTHETIC !== "true") throw new FoundationError("acquisition-adapter-disabled", "The synthetic acquisition portfolio is disabled.", 409)
      return await store.acquisitionControl(principal.tenantId, principal.subject, serviceId, "claim", { planId, runId: `acq-run-${randomUUID()}`, leaseToken: randomBytes(32).toString("hex") })
    }
    const lease = validateAcquisitionLease(raw.lease)
    const input = { planId, lease }
    const current = await store.acquisitionControl<AcquisitionRunView>(principal.tenantId, principal.subject, serviceId, "inspect", input)
    const control = validateAcquisitionControl(current.control); requireLocalAdapter(control, env)
    if (operation === "heartbeat" || operation === "inspect") {
      acquisitionExact(raw, ["operation", "planId", "lease"])
      return operation === "inspect" ? current : await store.acquisitionControl(principal.tenantId, principal.subject, serviceId, "heartbeat", input)
    }
    if (operation === "page") {
      acquisitionExact(raw, ["operation", "planId", "lease", "page"])
      const { prepared, manifest } = prepareAcquisitionPage(principal.tenantId, control, raw.page)
      // Gate capture under the active lease; the final page capability rechecks
      // the fence after these immutable writes. Lease loss can leave orphaned
      // immutable evidence, never install a stale page or checkpoint.
      const source = await retainPilotObservation(config, principal, { observation: prepared.sourceObservation })
      const request = await retainPilotObservation(config, principal, { observation: prepared.requestObservation })
      const capture = { source: { observationId: source.observationId, observationDigest: source.observationDigest }, request: { observationId: request.observationId, observationDigest: request.observationDigest } }
      const enqueued = await submitPilotCompute(config, principal, {
        contractId: prepared.spec.id, contractVersion: prepared.spec.version, idempotencyKey: prepared.idempotencyKey,
        payload: prepared.payload, sourceEvidence: [capture.source], requestEvidence: capture.request,
      })
      return await store.acquisitionControl(principal.tenantId, principal.subject, serviceId, "page", { ...input, manifest, capture: { ...capture, jobId: enqueued.job.id } })
    }
    if (operation === "confirm") {
      acquisitionExact(raw, ["operation", "planId", "lease", "index"])
      const index = pageIndex(raw.index), page = current.pages.find(page => page.index === index && page.stage === "CAPTURED")
      if (!page) throw new FoundationError("acquisition-page-not-found", "The leased run has no captured page at this index.", 404)
      const support = await verifyPage(config, principal, objects, store, control, page.body)
      if (!support) return { pending: true, jobId: page.body.capture.jobId }
      return await store.acquisitionControl(principal.tenantId, principal.subject, serviceId, "confirm", { ...input, index, outputDigest: support.outputDigest })
    }
    if (operation === "complete") {
      acquisitionExact(raw, ["operation", "planId", "lease"])
      const pages = current.pages.filter(page => page.stage === "VERIFIED").sort((a, b) => a.index - b.index)
      if (pages.length === 0 || pages.some((page, index) => page.index !== index) || pages.at(-1)!.body.manifest.nextPageToken !== null || current.pages.length !== pages.length * 2) throw new FoundationError("acquisition-incomplete", "All pages must be consecutively captured and verified through a declared final page.", 409)
      const support = []
      for (const page of pages) {
        const verified = await verifyPage(config, principal, objects, store, control, page.body)
        if (!verified || verified.outputDigest !== page.body.outputDigest) throw new FoundationError("acquisition-result-binding", "A final extraction result is missing or changed.", 409)
        support.push({ index: page.index, manifestDigest: page.body.manifest.manifestDigest, jobId: page.body.capture.jobId, outputDigest: verified.outputDigest })
      }
      const installation = {
        contract: "pilot.acquisition-installation-support.v1", tenantId: principal.tenantId, planId, revision: lease.revision,
        runId: lease.runId, bindingDigest: current.bindingDigest, baseSequence: current.run.baseSequence, baseDigest: current.run.baseDigest,
        pageSupport: support, storageSupport: "LOCAL_AUTHENTICATED_REREAD", bucketPolicyEnforcementVerified: false,
        sourceAuthenticityEstablished: false, scientificCompletenessEstablished: false, listingCompletenessSupport: "ADAPTER_DECLARED_ONLY", standing: "UNADMITTED", authoritative: false,
      }
      const reference = await retainPilotObservation(config, principal, { observation: { id: `acq-install-${acquisitionDigest(installation).slice(7)}`, ...installation } })
      return await store.acquisitionControl(principal.tenantId, principal.subject, serviceId, "complete", { ...input, installationEvidence: { observationId: reference.observationId, observationDigest: reference.observationDigest } })
    }
    if (operation === "fail") {
      acquisitionExact(raw, ["operation", "planId", "lease", "errorCode", "retryable", "delayMs"])
      return await store.acquisitionControl(principal.tenantId, principal.subject, serviceId, "fail", { ...input, errorCode: raw.errorCode, retryable: raw.retryable, delayMs: raw.delayMs })
    }
    throw new FoundationError("acquisition-operation", "Unknown acquisition operation.")
  } finally { await store.close() }
}
function pageIndex(value: unknown): number { if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0 || value > 15) throw new FoundationError("acquisition-index", "The page index exceeds its bound."); return value }
function forbidden(): never { throw new FoundationError("forbidden", "The verified identity lacks the required acquisition role.", 403) }
function requireLocalAdapter(control: AcquisitionPlanControl, env: NodeJS.ProcessEnv): void {
  if (control.plan.source.adapterId !== ACQUISITION_ADAPTER || env.PILOT_LOCAL_REHEARSAL !== "true" || env.PILOT_ACQUISITION_SYNTHETIC !== "true") throw new FoundationError("acquisition-adapter-disabled", "This synthetic portfolio requires explicit local rehearsal configuration.", 409)
}
async function retained(_config: PilotConfig, objects: PilotObjectStore, tenantId: string, evidence: unknown) {
  const ref = acquisitionReference(evidence)
  return validateRetainedObservationEnvelope(await objects.getJson(tenantId, ref.objectKey, undefined, MAX_RETAINED_OBSERVATION_BYTES), tenantId, ref)
}
async function verifyPage(config: PilotConfig, principal: PilotPrincipal, objects: PilotObjectStore, store: PostgresComputeStore, control: AcquisitionPlanControl, page: CapturedPage) {
  const source = await retained(config, objects, principal.tenantId, page.capture.source)
  const request = await retained(config, objects, principal.tenantId, page.capture.request)
  const { prepared, manifest } = prepareAcquisitionPage(principal.tenantId, control, {
    index: page.manifest.index, requestToken: page.manifest.requestToken, nextPageToken: page.manifest.nextPageToken,
    listingId: page.manifest.listingId, documentJson: source.observation.rawDocumentJson, itemCount: page.manifest.itemCount,
    nextPosition: page.manifest.nextPosition, positionRelation: page.manifest.positionRelation,
  })
  if (canonical(manifest) !== canonical(page.manifest) || canonical(source.observation) !== canonical(prepared.sourceObservation) || canonical(request.observation) !== canonical(prepared.requestObservation)) throw new FoundationError("acquisition-source-binding", "The encrypted retained source/request differs from its declared page.", 409)
  const submission = prepareGovernedComputeSubmission({ tenantId: principal.tenantId, contractId: prepared.spec.id, contractVersion: prepared.spec.version, idempotencyKey: prepared.idempotencyKey, payload: prepared.payload, sourceEvidence: [page.capture.source], requestEvidence: page.capture.request })
  const job = await store.tenantJob(principal.tenantId, page.capture.jobId)
  if (job.contractId !== prepared.spec.id || job.contractVersion !== prepared.spec.version || job.inputDigest !== submission.inputDigest || job.idempotencyKey !== prepared.idempotencyKey) throw new FoundationError("acquisition-job-binding", "The exact extraction submission does not match the captured page.", 409)
  if (["dead-letter", "cancelled"].includes(job.state)) throw new FoundationError("acquisition-extraction-failed", "The extraction did not establish a validated result.", 409)
  if (job.state !== "succeeded") return null
  const result = await loadRetainedComputeResult(job, key => objects.getJson(principal.tenantId, key))
  const value = result.value as { rawUtf8Digest?: unknown; records?: unknown[] }
  if (value.rawUtf8Digest !== manifest.rawUtf8Digest || !Array.isArray(value.records) || value.records.length !== manifest.itemCount) throw new FoundationError("acquisition-result-binding", "The retained extraction does not support the exact page bytes and item count.", 409)
  return { outputDigest: job.outputDigest! }
}
