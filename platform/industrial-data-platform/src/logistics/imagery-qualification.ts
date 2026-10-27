import { evaluateUse, type Audience, type Operation, type UseResult } from "../architecture/rights"
import { canonical, FoundationError, hashCanonical } from "../foundation/canonical"
import { INVENTORY } from "../platform/inventory"
import { sourcePolicy, type SourcePolicy } from "../platform/source-policy"

export type ImageryModality = "optical" | "sar" | "thermal" | "lidar"
export type ImageryRange = { lower: number; upper: number }
export type ImageryInterval = { start: string; end: string }
export type ImageryBbox = readonly [number, number, number, number]
export type ImageryCandidate = {
  id: string
  sourceId: string | null
  discoveryUrl: string
  catalogue: { artifactDigest: string; label: string; sourceObservationIds: readonly string[] }
  modalities: readonly ImageryModality[] | null
  groundSampleDistanceM: ImageryRange | null
  bbox: ImageryBbox | null
  interval: ImageryInterval | null
  cloudFraction: ImageryRange | null
  partial: boolean
  sourceObservationIds: readonly string[]
  rights: {
    claimStatus: "UNRESOLVED" | "CLAIMED_PERMITTED" | "REFUSED"
    termsDigest: string | null
    permittedOperations: readonly Operation[]
    permittedAudiences: readonly Audience[]
    expiresAt: string | null
    sourceObservationIds: readonly string[]
  }
}
export type ImageryQualificationRequest = {
  contract: "imagery.qualification.request.v1"
  tenantId: string
  assessmentId: string
  asOf: string
  inputObservationIds: readonly string[]
  requirement: {
    modality: ImageryModality
    maximumGroundSampleDistanceM: number
    requestedBbox: ImageryBbox
    requestedInterval: ImageryInterval
    maximumCloudFraction: number | null
    use: { operation: Operation; audience: Audience }
    sourceObservationIds: readonly string[]
  }
  candidates: readonly ImageryCandidate[]
}
export type ImageryCheck = { dimension: string; status: "PASS" | "HOLD" | "FAIL"; reason: string }
export type ImageryQualificationReceipt = {
  contract: "imagery.qualification.receipt.v1"
  tenantId: string
  assessmentId: string
  asOf: string
  inputDigest: string
  candidates: {
    id: string
    discoveryUrl: string
    catalogueArtifactDigest: string
    disposition: "CANDIDATE_FOR_REVIEW" | "HOLD" | "INCOMPATIBLE"
    checks: ImageryCheck[]
    existingUseDecision: UseResult
    existingSourcePolicy: SourcePolicy | null
    grantsPermission: false
    actualSpatialCoverageEstablished: false
    continuousTemporalCoverageEstablished: false
    sourceObservationIds: string[]
  }[]
  sourceObservationIds: string[]
  standing: "UNADMITTED"
  authoritative: false
  sourceLinkage: "DECLARED_REFERENCES"
  measurementSupportEstablished: false
  executionAuthorized: false
  limitations: string[]
  contentDigest: string
}

const MODALITIES = ["optical", "sar", "thermal", "lidar"] as const
const OPERATIONS: readonly Operation[] = ["INGEST", "DERIVE", "RETRIEVE", "REDISTRIBUTE", "ADMIT", "MODEL_TRAINING", "TRADING"]
const AUDIENCES: readonly Audience[] = ["INTERNAL", "CUSTOMER"]
const DIGEST = /^sha256:[a-f0-9]{64}$/

/** Candidate filtering only: existing source policy still owns every use decision. */
export function assessImageryQualification(request: ImageryQualificationRequest): ImageryQualificationReceipt {
  validate(request)
  const requirement = request.requirement
  const candidates = request.candidates.map((candidate): ImageryQualificationReceipt["candidates"][number] => {
    const checks: ImageryCheck[] = []
    const add = (dimension: string, status: ImageryCheck["status"], reason: string) => { checks.push({ dimension, status, reason }) }
    add("modality", candidate.modalities === null ? "HOLD" : candidate.modalities.includes(requirement.modality) ? "PASS" : "FAIL", candidate.modalities === null ? "modality-unobserved" : candidate.modalities.includes(requirement.modality) ? "declared-modality-match" : "required-modality-not-declared")
    const resolution = candidate.groundSampleDistanceM
    add("resolution", resolution === null ? "HOLD" : resolution.upper <= requirement.maximumGroundSampleDistanceM ? "PASS" : resolution.lower > requirement.maximumGroundSampleDistanceM ? "FAIL" : "HOLD", resolution === null ? "ground-resolution-unobserved" : "declared-ground-resolution-envelope")
    const box = candidate.bbox, wanted = requirement.requestedBbox
    add("spatial-envelope", box === null ? "HOLD" : !intersects(box, wanted) ? "FAIL" : contains(box, wanted) ? "PASS" : "HOLD", box === null ? "bounding-box-unobserved" : "bounding-box-only-not-scene-coverage")
    const interval = candidate.interval, wantedTime = requirement.requestedInterval
    add("temporal-envelope", interval === null ? "HOLD" : instant(interval.end) < instant(wantedTime.start) || instant(interval.start) > instant(wantedTime.end) ? "FAIL" : instant(interval.start) <= instant(wantedTime.start) && instant(interval.end) >= instant(wantedTime.end) ? "PASS" : "HOLD", interval === null ? "temporal-envelope-unobserved" : "temporal-envelope-only-not-revisit-or-continuity")
    if (requirement.maximumCloudFraction !== null) {
      const cloud = candidate.cloudFraction
      add("cloud", cloud === null ? "HOLD" : cloud.upper <= requirement.maximumCloudFraction ? "PASS" : cloud.lower > requirement.maximumCloudFraction ? "FAIL" : "HOLD", cloud === null ? "cloud-support-unobserved" : "declared-cloud-fraction-envelope")
    }
    if (candidate.partial) add("partiality", "HOLD", "candidate-support-partial")
    const rights = candidate.rights
    add("rights-claim", rights.claimStatus === "REFUSED" ? "FAIL" : rights.claimStatus === "UNRESOLVED" || rights.termsDigest === null || rights.sourceObservationIds.length === 0 ? "HOLD" : "PASS", "terms-claim-does-not-grant-permission")
    if (rights.claimStatus === "CLAIMED_PERMITTED") {
      add("rights-scope", rights.permittedOperations.includes(requirement.use.operation) && rights.permittedAudiences.includes(requirement.use.audience) ? "PASS" : "HOLD", "declared-use-scope")
      if (rights.expiresAt !== null) add("rights-expiry", instant(request.asOf) < instant(rights.expiresAt) ? "PASS" : "HOLD", "rights-claim-expiry")
    }
    const existingUseDecision = evaluateUse(candidate.sourceId ?? `untracked-imagery:${candidate.id}`, requirement.use.operation, requirement.use.audience)
    const tracked = candidate.sourceId === null ? undefined : INVENTORY.find((source) => source.id === candidate.sourceId)
    const existingSourcePolicy = tracked ? sourcePolicy(tracked) : null
    if (existingUseDecision.decision !== "ALLOWED") add("existing-use-policy", "HOLD", "existing-policy-does-not-authorize-requested-use")
    return {
      id: candidate.id, discoveryUrl: candidate.discoveryUrl, catalogueArtifactDigest: candidate.catalogue.artifactDigest,
      disposition: checks.some((check) => check.status === "FAIL") ? "INCOMPATIBLE" : checks.some((check) => check.status === "HOLD") ? "HOLD" : "CANDIDATE_FOR_REVIEW",
      checks, existingUseDecision, existingSourcePolicy, grantsPermission: false,
      actualSpatialCoverageEstablished: false, continuousTemporalCoverageEstablished: false,
      sourceObservationIds: union([...requirement.sourceObservationIds, ...candidateSources(candidate)]),
    }
  })
  const body: Omit<ImageryQualificationReceipt, "contentDigest"> = {
    contract: "imagery.qualification.receipt.v1", tenantId: request.tenantId, assessmentId: request.assessmentId,
    asOf: request.asOf, inputDigest: `sha256:${hashCanonical(request)}`, candidates,
    sourceObservationIds: union(request.inputObservationIds), standing: "UNADMITTED", authoritative: false,
    sourceLinkage: "DECLARED_REFERENCES", measurementSupportEstablished: false, executionAuthorized: false,
    limitations: [
      "Catalogue entries are discovery pointers, not imagery, scene inventories, verified product metadata, data licences or service connections.",
      "The catalogue's MIT text covers its own material; it does not establish any listed dataset's commercial, training, display or redistribution rights.",
      "Matching spatial and temporal envelopes establishes only candidate metadata compatibility; pixels, geometry holes, masks, acquisition gaps and actual route coverage were not verified.",
      "Nominal resolution is not measured accuracy, native effective resolution or sensor qualification. Cloud fraction and partiality are declared support claims.",
      "Existing sourcePolicy and evaluateUse remain authoritative for this bounded qualification profile. CANDIDATE_FOR_REVIEW is never source admission, production qualification or a permission grant.",
      "A supplied tracked-source ID, terms digest or permitted scope is a retained claim, not independently verified identity or legal clearance.",
      "No link was fetched, dataset installed, image ingested, model trained, route approved, customer delivery opened or physical action executed.",
    ],
  }
  return { ...body, contentDigest: `sha256:${hashCanonical(body)}` }
}

export type ImageryDiscoveryEntry = { id: string; label: string; discoveryUrl: string; section: string | null; sourceLines: number[]; sourceObservationIds: string[] }

/** Reads the donor's top-level Markdown list convention without following links or inferring dataset facts. */
export function discoverImageryCatalogueEntries(markdown: string, catalogueObservationId: string): ImageryDiscoveryEntry[] {
  if (typeof markdown !== "string" || Buffer.byteLength(markdown) > 128 * 1024) fail("Catalogue Markdown exceeds its bounded text contract.")
  id(catalogueObservationId)
  const lines = markdown.split(/\r?\n/)
  if (lines.length > 4096) fail("Catalogue exceeds the line bound.")
  let section: string | null = null
  const entries = new Map<string, ImageryDiscoveryEntry>()
  for (const [index, line] of lines.entries()) {
    const heading = /^##\s+(.+?)\s*$/.exec(line)
    if (heading) { text(heading[1]); section = heading[1]; continue }
    const link = /^\s*-\s+\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/.exec(line)
    if (!link) continue
    const label = link[1].replace(/^\*\*|\*\*$/g, "")
    text(label); url(link[2])
    const key = hashCanonical({ label, discoveryUrl: link[2] })
    const prior = entries.get(key)
    if (prior) { prior.sourceLines.push(index + 1); continue }
    if (entries.size >= 256) fail("Catalogue exceeds the discovery-entry bound.")
    entries.set(key, { id: `imagery-discovery:${key}`, label, discoveryUrl: link[2], section, sourceLines: [index + 1], sourceObservationIds: [catalogueObservationId] })
  }
  return [...entries.values()]
}

function validate(request: ImageryQualificationRequest): void {
  json(request)
  exact(request, ["contract", "tenantId", "assessmentId", "asOf", "inputObservationIds", "requirement", "candidates"])
  if (request.contract !== "imagery.qualification.request.v1") fail("Unsupported imagery qualification contract.")
  if (typeof request.tenantId !== "string" || !/^[a-z0-9][a-z0-9_-]{1,62}$/i.test(request.tenantId)) fail("Invalid tenant identity.")
  id(request.assessmentId); instant(request.asOf); ids(request.inputObservationIds)
  const r = request.requirement
  exact(r, ["modality", "maximumGroundSampleDistanceM", "requestedBbox", "requestedInterval", "maximumCloudFraction", "use", "sourceObservationIds"])
  if (!MODALITIES.includes(r.modality)) fail("Unsupported required modality.")
  finite(r.maximumGroundSampleDistanceM, 1e5); if (r.maximumGroundSampleDistanceM <= 0) fail("Required resolution must be positive.")
  bbox(r.requestedBbox); interval(r.requestedInterval); if (r.maximumCloudFraction !== null) finite(r.maximumCloudFraction, 1)
  exact(r.use, ["operation", "audience"]); if (!OPERATIONS.includes(r.use.operation) || !AUDIENCES.includes(r.use.audience)) fail("Unsupported requested use.")
  ids(r.sourceObservationIds); list(request.candidates, 1, 32)
  const candidateIds = new Set<string>(), sources = [...r.sourceObservationIds]
  for (const candidate of request.candidates) {
    exact(candidate, ["id", "sourceId", "discoveryUrl", "catalogue", "modalities", "groundSampleDistanceM", "bbox", "interval", "cloudFraction", "partial", "sourceObservationIds", "rights"])
    id(candidate.id); if (candidateIds.has(candidate.id)) fail("Duplicate imagery candidate identity."); candidateIds.add(candidate.id)
    if (candidate.sourceId !== null) id(candidate.sourceId)
    url(candidate.discoveryUrl); exact(candidate.catalogue, ["artifactDigest", "label", "sourceObservationIds"])
    digest(candidate.catalogue.artifactDigest); text(candidate.catalogue.label); ids(candidate.catalogue.sourceObservationIds)
    if (candidate.modalities !== null) { list(candidate.modalities, 1, 4); if (candidate.modalities.some((item) => !MODALITIES.includes(item)) || new Set(candidate.modalities).size !== candidate.modalities.length) fail("Invalid or duplicate candidate modalities.") }
    if (candidate.groundSampleDistanceM !== null) { range(candidate.groundSampleDistanceM, 1e5); if (candidate.groundSampleDistanceM.lower <= 0) fail("Candidate resolution must be positive.") }
    if (candidate.bbox !== null) bbox(candidate.bbox)
    if (candidate.interval !== null) interval(candidate.interval)
    if (candidate.cloudFraction !== null) range(candidate.cloudFraction, 1)
    if (typeof candidate.partial !== "boolean") fail("Candidate partiality must be boolean.")
    ids(candidate.sourceObservationIds)
    const rights = candidate.rights
    exact(rights, ["claimStatus", "termsDigest", "permittedOperations", "permittedAudiences", "expiresAt", "sourceObservationIds"])
    if (!["UNRESOLVED", "CLAIMED_PERMITTED", "REFUSED"].includes(rights.claimStatus)) fail("Invalid rights-claim standing.")
    if (rights.termsDigest !== null) digest(rights.termsDigest)
    list(rights.permittedOperations, 0, OPERATIONS.length); list(rights.permittedAudiences, 0, AUDIENCES.length)
    if (rights.permittedOperations.some((operation) => !OPERATIONS.includes(operation)) || new Set(rights.permittedOperations).size !== rights.permittedOperations.length || rights.permittedAudiences.some((audience) => !AUDIENCES.includes(audience)) || new Set(rights.permittedAudiences).size !== rights.permittedAudiences.length) fail("Invalid or duplicate rights-claim scope.")
    if (rights.expiresAt !== null) instant(rights.expiresAt)
    ids(rights.sourceObservationIds, true); sources.push(...candidateSources(candidate))
  }
  if (canonical(union(sources)) !== canonical([...request.inputObservationIds].sort())) fail("Input observations must exactly exhaust nested candidate and requirement source references.")
  if (Buffer.byteLength(canonical(request)) > 60 * 1024) fail("Imagery request exceeds 60 KiB.")
}

function candidateSources(candidate: ImageryCandidate): string[] { return [...candidate.sourceObservationIds, ...candidate.catalogue.sourceObservationIds, ...candidate.rights.sourceObservationIds] }
function union(values: readonly string[]): string[] { return [...new Set(values)].sort() }
function contains(a: ImageryBbox, b: ImageryBbox): boolean { return a[0] <= b[0] && a[1] <= b[1] && a[2] >= b[2] && a[3] >= b[3] }
function intersects(a: ImageryBbox, b: ImageryBbox): boolean { return a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1] }
function bbox(value: ImageryBbox): void { list(value, 4, 4); value.forEach((n) => { if (typeof n !== "number" || !Number.isFinite(n)) fail("Bounding coordinates must be finite.") }); if (value[0] < -180 || value[2] > 180 || value[1] < -90 || value[3] > 90 || value[0] >= value[2] || value[1] >= value[3]) fail("Only nonwrapping positive-area CRS84 bounding boxes are supported.") }
function interval(value: ImageryInterval): void { exact(value, ["start", "end"]); if (instant(value.start) > instant(value.end)) fail("Invalid temporal envelope.") }
function range(value: ImageryRange, max: number): void { exact(value, ["lower", "upper"]); finite(value.lower, max); finite(value.upper, max); if (value.lower > value.upper) fail("Invalid interval.") }
function finite(value: unknown, max: number): asserts value is number { if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > max) fail("Numerical claim is outside its bound.") }
function instant(value: unknown): number { if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) || !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) fail("Expected an explicit valid UTC instant."); return Date.parse(value) }
function digest(value: unknown): void { if (typeof value !== "string" || !DIGEST.test(value)) fail("Expected SHA-256 content identity.") }
function text(value: unknown): asserts value is string { if (typeof value !== "string" || value.length < 1 || value.length > 256 || /[\u0000-\u001f\u007f]/.test(value)) fail("Expected bounded text.") }
function id(value: unknown): asserts value is string { if (typeof value !== "string" || !/^[a-z0-9][a-z0-9_.:-]{0,127}$/i.test(value)) fail("Expected bounded identity.") }
function ids(value: readonly string[], empty = false): void { list(value, empty ? 0 : 1, 256); value.forEach(id); if (new Set(value).size !== value.length) fail("Duplicate source identity.") }
function url(value: unknown): void { if (typeof value !== "string" || value.length > 2048) fail("Invalid discovery URL."); let parsed: URL; try { parsed = new URL(value) } catch { fail("Invalid discovery URL.") }; if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) fail("Only credential-free HTTP(S) discovery pointers are supported.") }
function exact(value: unknown, keys: readonly string[]): void { if (!value || typeof value !== "object" || Array.isArray(value) || ![Object.prototype, null].includes(Object.getPrototypeOf(value)) || Object.keys(value).length !== keys.length || keys.some((key) => !Object.hasOwn(value, key))) fail("Unexpected or missing contract fields.") }
function list(value: unknown, min: number, max: number): asserts value is unknown[] { if (!Array.isArray(value) || value.length < min || value.length > max || Object.keys(value).length !== value.length || Object.keys(value).some((key, index) => key !== String(index))) fail("Expected bounded dense array.") }
function json(value: unknown): void {
  const seen = new Set<object>(); let nodes = 0
  const visit = (current: unknown, depth: number) => {
    if (++nodes > 16_384 || depth > 24) fail("JSON complexity exceeded.")
    if (current === null || typeof current === "string" || typeof current === "boolean") return
    if (typeof current === "number") { if (!Number.isFinite(current)) fail("Nonfinite JSON value."); return }
    if (typeof current !== "object" || seen.has(current)) fail("Expected acyclic JSON data.")
    seen.add(current)
    if (!Array.isArray(current) && ![Object.prototype, null].includes(Object.getPrototypeOf(current))) fail("Expected plain JSON records.")
    const descriptors = Object.getOwnPropertyDescriptors(current)
    if (Object.getOwnPropertySymbols(current).length || Object.values(descriptors).some((descriptor, index) => (!Object.hasOwn(descriptor, "value") || (!descriptor.enumerable && !(Array.isArray(current) && Object.keys(descriptors)[index] === "length"))))) fail("JSON cannot contain accessors or hidden properties.")
    if (Array.isArray(current) && (Object.keys(current).length !== current.length || Object.keys(current).some((key, index) => key !== String(index)))) fail("Expected dense JSON array.")
    for (const [key, descriptor] of Object.entries(descriptors)) if (key !== "length" || !Array.isArray(current)) visit(descriptor.value, depth + 1)
    seen.delete(current)
  }
  visit(value, 0)
}
function fail(message: string): never { throw new FoundationError("imagery-qualification", message) }
